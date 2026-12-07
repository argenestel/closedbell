/**
 * Creates the desk's test traders on testnet: Hedera accounts the team runs, which trade against the desk
 * through the public SDK (src/bots/traders.ts) so the app has steady flow between outside users.
 * Each gets HBAR for fees and cbUSD from the issuer. Keys go to apps/agent/.env.traders (mode 600, never printed,
 * and the only secret the traders container gets); the account
 * ids go to config/testnet.json under "bots", which the app uses to label their trades as test traders.
 *   npx tsx scripts/setup-bots.ts [count=4] [usd=10000]
 * Re-running tops each existing bot back up to `usd` cbUSD and creates any missing ones.
 */
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey, TransferTransaction } from "@hashgraph/sdk";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { balancesOf } from "../src/chain/balances.js";
import { env, issuerKey, NETWORK_CONFIG_PATH, networkConfig } from "../src/config.js";
import { parseKey } from "../src/hedera/client.js";

if (env.HEDERA_NETWORK !== "testnet") throw new Error("test traders only run on testnet");
const cfg = networkConfig();
if (!cfg) throw new Error("run setup:testnet first");
const rawIssuerKey = issuerKey();
if (!rawIssuerKey) throw new Error("no issuer key: set PRIVATE_KEY in the repo-root .env");
const issuer = Client.forTestnet().setOperator(AccountId.fromString(cfg.issuer), parseKey(rawIssuerKey));
issuer.setDefaultMaxTransactionFee(new Hbar(20));

const COUNT = Number(process.argv[2] ?? 4);
const USD = Number(process.argv[3] ?? 10_000);
const HBAR = 40;

const envPath = resolve(import.meta.dirname, "../.env.traders");
const readEnv = () => (existsSync(envPath) ? readFileSync(envPath, "utf8") : "");
function upsertEnv(key: string, value: string) {
  let text = readEnv();
  const re = new RegExp(`^${key}=.*$`, "m");
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
  writeFileSync(envPath, text);
  chmodSync(envPath, 0o600);
}

// TRADER_BOTS=0.0.1:hexkey,0.0.2:hexkey
const existing = (readEnv().match(/^TRADER_BOTS=(.*)$/m)?.[1] ?? "").split(",").filter(Boolean).map((p) => { const [id, key] = p.split(":"); return { id: id!, key: key! }; });
const bots = [...existing];
while (bots.length < COUNT) {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(HBAR))
    .setMaxAutomaticTokenAssociations(-1)
    .setAccountMemo(`ClosedBell test trader ${bots.length + 1}`)
    .execute(issuer);
  const id = (await tx.getReceipt(issuer)).accountId!.toString();
  bots.push({ id, key: key.toStringRaw() });
  upsertEnv("TRADER_BOTS", bots.map((b) => `${b.id}:${b.key}`).join(","));
  console.log(`created test trader ${bots.length}: ${id}`);
}

const usd = cfg.tokens.usd;
for (const b of bots) {
  const have = (await balancesOf(b.id, { fresh: true }).catch(() => null))?.usd ?? 0;
  const top = Math.floor(USD - have);
  if (top < 1) { console.log(`${b.id}: $${have.toFixed(2)} cbUSD, no top-up needed`); continue; }
  const units = top * 10 ** usd.decimals;
  const tx = await new TransferTransaction()
    .addTokenTransfer(usd.id, cfg.issuer, -units)
    .addTokenTransfer(usd.id, b.id, units)
    .setTransactionMemo("closedbell:test-trader-funding")
    .execute(issuer);
  await tx.getReceipt(issuer);
  console.log(`${b.id}: +$${top} cbUSD`);
}

const raw = JSON.parse(readFileSync(NETWORK_CONFIG_PATH, "utf8"));
raw.bots = bots.map((b) => b.id);
writeFileSync(NETWORK_CONFIG_PATH, JSON.stringify(raw, null, 2) + "\n");
console.log(`config: ${bots.length} test traders listed under "bots"`);
issuer.close();
