/**
 * Mints the mock stock tokens (mAAPL, mNVDA) on Hedera TESTNET as HTS fungible tokens with the
 * desk as treasury, and records their IDs in .env. These are clearly-named demo assets with no
 * backing or redemption. Refuses to run on mainnet.
 */
import { Hbar, TokenCreateTransaction, TokenSupplyType, TokenType } from "@hashgraph/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deskAccountId, env } from "../src/config.js";
import { deskClient } from "../src/hedera/client.js";

if (env.HEDERA_NETWORK !== "testnet") throw new Error("mock stock tokens are testnet-only");
const client = deskClient();
const treasury = deskAccountId();
if (!client || !treasury) throw new Error("desk account not funded/configured — run account:status first");

const envPath = resolve(import.meta.dirname, "../.env");
let text = readFileSync(envPath, "utf8");

const TOKENS = [
  { key: "MOCK_TOKEN_MAAPL", name: "ClosedBell mock Apple (demo, no backing)", symbol: "mAAPL" },
  { key: "MOCK_TOKEN_MNVDA", name: "ClosedBell mock NVIDIA (demo, no backing)", symbol: "mNVDA" },
];

for (const t of TOKENS) {
  if (new RegExp(`^${t.key}=.+$`, "m").test(text)) {
    console.log(`${t.symbol} already created: ${text.match(new RegExp(`^${t.key}=(.+)$`, "m"))![1]}`);
    continue;
  }
  const tx = await new TokenCreateTransaction()
    .setTokenName(t.name)
    .setTokenSymbol(t.symbol)
    .setTokenType(TokenType.FungibleCommon)
    .setDecimals(6)
    .setInitialSupply(1_000_000 * 1e6) // 1M tokens to the treasury
    .setSupplyType(TokenSupplyType.Infinite)
    .setTreasuryAccountId(treasury)
    .setTokenMemo("ClosedBell testnet demo asset — not a security, no redemption")
    .setMaxTransactionFee(new Hbar(30))
    .execute(client);
  const id = (await tx.getReceipt(client)).tokenId!.toString();
  text = new RegExp(`^${t.key}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${t.key}=.*$`, "m"), `${t.key}=${id}`) : `${text.trimEnd()}\n${t.key}=${id}\n`;
  console.log(`Created ${t.symbol}: ${id}  https://hashscan.io/testnet/token/${id}`);
}
writeFileSync(envPath, text);
process.exit(0);
