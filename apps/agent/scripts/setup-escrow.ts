/**
 * Creates the account that holds money for orders filling at the open. Its key is the vault's key, so the
 * desk can settle or refund, but its balance is never part of the vault's value. Unlimited automatic token
 * associations let it hold cbUSD and any stock token without a separate setup step.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { AccountCreateTransaction, Hbar } from "@hashgraph/sdk";
import { deskKey, env, NETWORK_CONFIG_PATH, networkConfig } from "../src/config.js";
import { deskClient, parseKey } from "../src/hedera/client.js";

const cfg = networkConfig();
if (!cfg) throw new Error("network config missing");
if (cfg.escrow) {
  console.log(`Escrow account already set: ${cfg.escrow}`);
  process.exit(0);
}
const client = deskClient();
const key = deskKey();
if (!client || !key) throw new Error("desk account not configured");

const tx = await new AccountCreateTransaction()
  .setKeyWithoutAlias(parseKey(key).publicKey)
  .setMaxAutomaticTokenAssociations(-1)
  .setInitialBalance(new Hbar(0))
  .setAccountMemo("ClosedBell orders held for the open")
  .execute(client);
const escrow = (await tx.getReceipt(client)).accountId!.toString();

const raw = JSON.parse(readFileSync(NETWORK_CONFIG_PATH, "utf8"));
raw.escrow = escrow;
writeFileSync(NETWORK_CONFIG_PATH, `${JSON.stringify(raw, null, 2)}\n`);
console.log(`Created escrow account ${escrow} on ${env.HEDERA_NETWORK}: https://hashscan.io/${env.HEDERA_NETWORK}/account/${escrow}`);
process.exit(0);
