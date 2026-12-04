/**
 * One-shot, idempotent Hedera TESTNET setup for ClosedBell.
 *
 *   issuer (root .env PRIVATE_KEY account) ── mints ──> cbUSD, 8 stock tokens
 *   vault (new)   ── the dealer's book; treasury + supply key of cbLP vault shares; HCS topic owner
 *   takers (new)  ── two agent accounts that trade against the desk in end-to-end tests
 *
 * Public ids go to config/testnet.json (committed). Private keys go only to apps/agent/.env.
 * Refuses to run against mainnet.
 */
import {
  AccountCreateTransaction,
  AccountId,
  Hbar,
  PrivateKey,
  TokenCreateTransaction,
  TokenMintTransaction,
  TokenSupplyType,
  TokenType,
  TopicCreateTransaction,
  TransferTransaction,
} from "@hashgraph/sdk";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env, issuerKey, NETWORK_CONFIG_PATH, type NetworkConfig } from "../src/config.js";
import { parseKey } from "../src/hedera/client.js";
import { Client } from "@hashgraph/sdk";

if (env.HEDERA_NETWORK !== "testnet") throw new Error("setup-testnet only runs on testnet");

const ISSUER = process.env.ISSUER_ACCOUNT_ID ?? "0.0.8385085";
const rawIssuerKey = issuerKey();
if (!rawIssuerKey) throw new Error("no issuer key: set PRIVATE_KEY in the repo-root .env");
const issuerPk = parseKey(rawIssuerKey);
const issuer = Client.forTestnet().setOperator(AccountId.fromString(ISSUER), issuerPk);
issuer.setDefaultMaxTransactionFee(new Hbar(50));

const STOCKS = ["AAPL", "NVDA", "TSLA", "SPY", "QQQ", "MSFT", "GOOGL", "AMZN"] as const;
const NAMES: Record<string, string> = {
  AAPL: "Apple", NVDA: "NVIDIA", TSLA: "Tesla", SPY: "S&P 500 ETF", QQQ: "Nasdaq-100 ETF",
  MSFT: "Microsoft", GOOGL: "Alphabet", AMZN: "Amazon",
};
const SEED_BOOK_USD = 10_000; // vault starts with $5k cbUSD + $5k of stock tokens at live prices
const TAKER_USD = 2_000;

const envPath = resolve(import.meta.dirname, "../.env");
function upsertEnv(key: string, value: string) {
  let text = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const re = new RegExp(`^${key}=.*$`, "m");
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
  writeFileSync(envPath, text);
  chmodSync(envPath, 0o600);
}
const envValue = (key: string) => (existsSync(envPath) ? readFileSync(envPath, "utf8").match(new RegExp(`^${key}=(.+)$`, "m"))?.[1]?.trim() : undefined);

type Cfg = Omit<Partial<NetworkConfig>, "tokens"> & { tokens: Partial<NetworkConfig["tokens"]> };
const cfg: Cfg = existsSync(NETWORK_CONFIG_PATH) ? JSON.parse(readFileSync(NETWORK_CONFIG_PATH, "utf8")) : { tokens: {} };
cfg.network = "testnet";
cfg.issuer = ISSUER;
cfg.tokens ??= {};
cfg.takers ??= {};
const save = () => {
  mkdirSync(dirname(NETWORK_CONFIG_PATH), { recursive: true });
  writeFileSync(NETWORK_CONFIG_PATH, JSON.stringify({ ...cfg, createdAt: cfg.createdAt ?? new Date().toISOString() }, null, 2) + "\n");
};

async function createAccount(label: string, envPrefix: string, hbar: number): Promise<{ id: string; key: PrivateKey }> {
  const existingId = envValue(`${envPrefix}_ACCOUNT_ID`);
  const existingKey = envValue(`${envPrefix}_PRIVATE_KEY`);
  if (existingId && existingKey) return { id: existingId, key: parseKey(existingKey) };
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(hbar))
    .setMaxAutomaticTokenAssociations(-1)
    .setAccountMemo(`ClosedBell ${label}`)
    .execute(issuer);
  const id = (await tx.getReceipt(issuer)).accountId!.toString();
  upsertEnv(`${envPrefix}_ACCOUNT_ID`, id);
  upsertEnv(`${envPrefix}_PRIVATE_KEY`, key.toStringRaw());
  console.log(`created ${label}: ${id} (${hbar} HBAR)`);
  return { id, key };
}

async function createToken(opts: { name: string; symbol: string; decimals: number; initial: number; memo: string }): Promise<string> {
  const tx = await new TokenCreateTransaction()
    .setTokenName(opts.name)
    .setTokenSymbol(opts.symbol)
    .setTokenType(TokenType.FungibleCommon)
    .setDecimals(opts.decimals)
    .setInitialSupply(Math.round(opts.initial * 10 ** opts.decimals))
    .setSupplyType(TokenSupplyType.Infinite)
    .setTreasuryAccountId(ISSUER)
    .setAdminKey(issuerPk.publicKey)
    .setSupplyKey(issuerPk.publicKey)
    .setTokenMemo(opts.memo)
    .execute(issuer);
  const id = (await tx.getReceipt(issuer)).tokenId!.toString();
  console.log(`created ${opts.symbol}: ${id}`);
  return id;
}

async function yahooPrice(symbol: string): Promise<number> {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1d&range=1d`, { headers: { "User-Agent": "Mozilla/5.0" } });
  const j = (await r.json()) as { chart: { result: { meta: { regularMarketPrice: number } }[] } };
  return j.chart.result[0]!.meta.regularMarketPrice;
}

// 1. accounts
const vault = await createAccount("vault (dealer book)", "VAULT", 120);
cfg.vault = vault.id;
const alpha = await createAccount("taker agent alpha", "TAKER_ALPHA", 25);
const beta = await createAccount("taker agent beta", "TAKER_BETA", 25);
cfg.takers = { alpha: alpha.id, beta: beta.id };
save();

// 2. tokens (issuer treasury)
if (!cfg.tokens.usd) {
  cfg.tokens.usd = { id: await createToken({ name: "ClosedBell Test USD", symbol: "cbUSD", decimals: 6, initial: 10_000_000, memo: "ClosedBell testnet dollar. No value." }), symbol: "cbUSD", decimals: 6 };
  save();
}
cfg.tokens.stocks ??= {};
for (const s of STOCKS) {
  if (cfg.tokens.stocks[s]) continue;
  const id = await createToken({ name: `ClosedBell mock ${NAMES[s]}`, symbol: `m${s}`, decimals: 8, initial: 100_000, memo: `Testnet mock of ${s}. No backing, no redemption.` });
  cfg.tokens.stocks[s] = { id, symbol: `m${s}`, decimals: 8 };
  save();
}

// 3. LP share token: vault is treasury and supply key, so the vault mints/burns shares itself.
const vaultClient = Client.forTestnet().setOperator(AccountId.fromString(vault.id), vault.key);
if (!cfg.tokens.lp) {
  const tx = await new TokenCreateTransaction()
    .setTokenName("ClosedBell Vault Share")
    .setTokenSymbol("cbLP")
    .setTokenType(TokenType.FungibleCommon)
    .setDecimals(6)
    .setInitialSupply(0)
    .setSupplyType(TokenSupplyType.Infinite)
    .setTreasuryAccountId(vault.id)
    .setAdminKey(vault.key.publicKey)
    .setSupplyKey(vault.key.publicKey)
    .setTokenMemo("Share of the ClosedBell testnet dealer vault")
    .setMaxTransactionFee(new Hbar(50))
    .execute(vaultClient);
  const id = (await tx.getReceipt(vaultClient)).tokenId!.toString();
  cfg.tokens.lp = { id, symbol: "cbLP", decimals: 6 };
  console.log(`created cbLP: ${id}`);
  save();
}

// 4. HCS topic owned by the vault
if (!cfg.hcsTopic) {
  const tx = await new TopicCreateTransaction().setTopicMemo("ClosedBell decision tape (testnet)").setSubmitKey(vault.key.publicKey).execute(vaultClient);
  cfg.hcsTopic = (await tx.getReceipt(vaultClient)).topicId!.toString();
  upsertEnv("HCS_TOPIC_ID", cfg.hcsTopic);
  console.log(`created HCS topic: ${cfg.hcsTopic}`);
  save();
}

// 5. seed the vault book and the takers (only once)
const seeded = envValue("SETUP_SEEDED") === "1";
if (!seeded) {
  const usd = cfg.tokens.usd!;
  const prices: Record<string, number> = {};
  for (const s of STOCKS) prices[s] = await yahooPrice(s);
  const perStock = SEED_BOOK_USD / 2 / STOCKS.length;
  const units = (n: number, d: number) => Math.round(n * 10 ** d);

  // vault: $5k cbUSD + $625 of each stock. Hedera caps a transfer at 10 token entries, so batch.
  const legs: [string, number][] = [[usd.id, units(SEED_BOOK_USD / 2, usd.decimals)]];
  for (const s of STOCKS) {
    const t = cfg.tokens.stocks![s]!;
    legs.push([t.id, units(perStock / prices[s]!, t.decimals)]);
  }
  for (let i = 0; i < legs.length; i += 4) {
    const tx = new TransferTransaction();
    for (const [tokenId, n] of legs.slice(i, i + 4)) tx.addTokenTransfer(tokenId, ISSUER, -n).addTokenTransfer(tokenId, vault.id, n);
    await (await tx.execute(issuer)).getReceipt(issuer);
  }
  console.log(`seeded vault with $${SEED_BOOK_USD} book`);

  // takers: $2k cbUSD each, plus a little AAPL/NVDA so they can also sell
  for (const t of [alpha.id, beta.id]) {
    const tx = new TransferTransaction()
      .addTokenTransfer(usd.id, ISSUER, -units(TAKER_USD, usd.decimals))
      .addTokenTransfer(usd.id, t, units(TAKER_USD, usd.decimals));
    for (const s of ["AAPL", "NVDA"]) {
      const tok = cfg.tokens.stocks![s]!;
      const n = units(300 / prices[s]!, tok.decimals);
      tx.addTokenTransfer(tok.id, ISSUER, -n).addTokenTransfer(tok.id, t, n);
    }
    await (await tx.execute(issuer)).getReceipt(issuer);
  }
  console.log(`funded takers with $${TAKER_USD} cbUSD + $300 mAAPL + $300 mNVDA each`);

  // initial LP shares: the issuer seeded the book, so it owns the first shares at 1 cbUSD each
  const lp = cfg.tokens.lp!;
  await (await new TokenMintTransaction().setTokenId(lp.id).setAmount(units(SEED_BOOK_USD, lp.decimals)).execute(vaultClient)).getReceipt(vaultClient);
  await (await new TransferTransaction().addTokenTransfer(lp.id, vault.id, -units(SEED_BOOK_USD, lp.decimals)).addTokenTransfer(lp.id, ISSUER, units(SEED_BOOK_USD, lp.decimals)).execute(vaultClient)).getReceipt(vaultClient);
  console.log(`minted ${SEED_BOOK_USD} cbLP to the issuer as seed LP`);
  upsertEnv("SETUP_SEEDED", "1");
}

upsertEnv("ISSUER_ACCOUNT_ID", ISSUER);
save();
console.log(`\nwrote ${NETWORK_CONFIG_PATH}`);
console.log(JSON.stringify(cfg, null, 2));
process.exit(0);
