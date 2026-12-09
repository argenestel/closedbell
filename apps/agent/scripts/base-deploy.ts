/**
 * Deploys OffStock to Base Sepolia from the deployer in contracts/.env.base and writes the public addresses to
 * config/base-sepolia.json. Safe to re-run: each step is saved as it lands and skipped next time.
 *
 *   cbUSD + eight test stock tokens (ERC-20 with permit)
 *   ClosedBellDesk: the vault, its cbLP share, fills, deposits and withdrawals, the issuer window, open orders, notes
 *   ClosedBellMarks: the price and uncertainty band per stock, for other contracts
 *
 * Then it lets the desk mint and burn (the testnet issuer window), lists the stocks and seeds the vault with a
 * deposit from the team account.
 */
import { config as loadEnv } from "dotenv";
import { FailoverProvider, endpointsFromEnv } from "../src/base/rpc.js";
import { ContractFactory, Contract, NonceManager, Wallet, ZeroHash, encodeBytes32String, id } from "ethers";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
loadEnv({ path: resolve(root, "contracts/.env.base"), quiet: true });
const OUT = resolve(import.meta.dirname, "../config/base-sepolia.json");
const SEED_USD = 25_000;

const STOCKS: Record<string, string> = {
  AAPL: "Apple", NVDA: "NVIDIA", TSLA: "Tesla", SPY: "S&P 500 ETF", QQQ: "Nasdaq-100 ETF",
  MSFT: "Microsoft", GOOGL: "Alphabet", AMZN: "Amazon",
};

function artifact(file: string, name: string) {
  const a = JSON.parse(readFileSync(resolve(root, `contracts/out/${file}/${name}.json`), "utf8"));
  return { abi: a.abi, bytecode: a.bytecode.object as string };
}

const provider = new FailoverProvider(endpointsFromEnv(process.env, "https://sepolia.base.org"), 84532, { staticNetwork: true });
const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!key) throw new Error("DEPLOYER_PRIVATE_KEY missing from contracts/.env.base");
const wallet = new Wallet(key, provider);
const signer = new NonceManager(wallet);
const me = wallet.address;

type Cfg = Record<string, any>;
const cfg: Cfg = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
function save() {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(cfg, null, 2) + "\n");
}

async function deploy(label: string, file: string, name: string, args: unknown[]): Promise<string> {
  const { abi, bytecode } = artifact(file, name);
  const c = await new ContractFactory(abi, bytecode, signer).deploy(...args);
  const tx = c.deploymentTransaction()!;
  await tx.wait();
  const address = await c.getAddress();
  console.log(`${label}: ${address} (${tx.hash})`);
  return address;
}

async function send(label: string, p: Promise<{ hash: string; wait: () => Promise<unknown> }>) {
  const tx = await p;
  await tx.wait();
  console.log(`${label}: ${tx.hash}`);
  return tx.hash;
}

async function main() {
  const net = await provider.getNetwork();
  if (net.chainId !== 84532n) throw new Error(`expected Base Sepolia (84532), got ${net.chainId}`);
  console.log(`deployer ${me}, balance ${(Number(await provider.getBalance(me)) / 1e18).toFixed(5)} ETH`);

  cfg.network = "base-sepolia";
  cfg.chainId = 84532;
  cfg.issuer = me;
  cfg.operator = me;
  cfg.tokens ??= { stocks: {} };
  cfg.tokens.stocks ??= {};
  cfg.createdAt ??= new Date().toISOString();

  if (!cfg.tokens.usd) {
    cfg.tokens.usd = { id: await deploy("cbUSD", "CBToken.sol", "CBToken", ["ClosedBell Dollar", "cbUSD", 6]), symbol: "cbUSD", decimals: 6 };
    save();
  }
  for (const [sym, name] of Object.entries(STOCKS)) {
    if (cfg.tokens.stocks[sym]) continue;
    const address = await deploy(`m${sym}`, "CBToken.sol", "CBToken", [`${name} test stock`, `m${sym}`, 8]);
    cfg.tokens.stocks[sym] = { id: address, symbol: `m${sym}`, decimals: 8 };
    save();
  }
  if (!cfg.vault) {
    cfg.vault = await deploy("ClosedBellDesk", "ClosedBellDesk.sol", "ClosedBellDesk", [cfg.tokens.usd.id, me]);
    cfg.tokens.lp = { id: cfg.vault, symbol: "cbLP", decimals: 6 };
    save();
  }
  if (!cfg.oracle) {
    const address = await deploy("ClosedBellMarks", "ClosedBellMarks.sol", "ClosedBellMarks", []);
    cfg.oracle = { contractId: address, evmAddress: address, deployedAt: new Date().toISOString() };
    save();
  }

  const tokenAbi = artifact("CBToken.sol", "CBToken").abi;
  const deskAbi = artifact("ClosedBellDesk.sol", "ClosedBellDesk").abi;
  const desk = new Contract(cfg.vault, deskAbi, signer);
  const all = [cfg.tokens.usd, ...Object.values(cfg.tokens.stocks)] as { id: string; symbol: string }[];
  for (const t of all) {
    const token = new Contract(t.id, tokenAbi, signer);
    if (!(await token.minters(cfg.vault))) await send(`${t.symbol}: desk may mint`, token.setMinter(cfg.vault, true));
    if (!(await token.minters(me))) await send(`${t.symbol}: faucet may mint`, token.setMinter(me, true));
  }
  for (const [sym, t] of Object.entries(cfg.tokens.stocks) as [string, { id: string }][]) {
    if (!(await desk.listed(t.id))) await send(`list ${sym}`, desk.listStock(t.id, true));
  }

  if (!cfg.seed) {
    const usd = new Contract(cfg.tokens.usd.id, tokenAbi, signer);
    const units = BigInt(SEED_USD) * 10n ** 6n;
    await send(`mint ${SEED_USD} cbUSD to the team account`, usd.mint(me, units));
    await send("approve the desk", usd.approve(cfg.vault, units));
    const none = { value: 0, deadline: 0, v: 0, r: ZeroHash, s: ZeroHash };
    const hash = await send(`seed deposit ${SEED_USD} cbUSD at $1.00 a share`, desk.deposit(id("closedbell:seed"), me, units, units, none));
    cfg.seed = { usd: SEED_USD, shares: SEED_USD, txHash: hash, at: new Date().toISOString() };
    save();
  }
  cfg.symbols = Object.keys(cfg.tokens.stocks).map((s) => ({ symbol: s, id: encodeBytes32String(s) }));
  save();
  console.log(`done; balance left ${(Number(await provider.getBalance(me)) / 1e18).toFixed(5)} ETH; config at ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
