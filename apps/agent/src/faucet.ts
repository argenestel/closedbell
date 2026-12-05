/**
 * Testnet faucet: sends test cbUSD from the issuer so new users and agents can trade.
 * One drip per account per 24h, persisted. Testnet only.
 */
import { AccountId, TransferTransaction } from "@hashgraph/sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env, networkConfig } from "./config.js";
import { invalidateBalances } from "./chain/balances.js";
import { issuerClient, MIRROR } from "./hedera/client.js";

const DRIP_USD = 1_000;
const WINDOW_MS = 24 * 3_600_000;
const file = resolve(import.meta.dirname, "../data/faucet.json");

function load(): Record<string, number> {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, number>) : {};
}
function save(d: Record<string, number>) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(d, null, 2));
}

/** Can this account receive cbUSD (already associated, or has a free auto-association slot)? */
async function canReceive(account: string, tokenId: string): Promise<{ ok: boolean; reason?: string }> {
  const base = MIRROR[env.HEDERA_NETWORK];
  const a = await fetch(`${base}/api/v1/accounts/${account}`);
  if (!a.ok) return { ok: false, reason: "account not found on testnet" };
  const info = (await a.json()) as { max_automatic_token_associations: number };
  if (info.max_automatic_token_associations === -1) return { ok: true };
  const t = await fetch(`${base}/api/v1/accounts/${account}/tokens?token.id=${tokenId}`);
  const rel = t.ok ? ((await t.json()) as { tokens: unknown[] }).tokens : [];
  if (rel.length > 0) return { ok: true };
  if (info.max_automatic_token_associations > 0) return { ok: true };
  return { ok: false, reason: "associate cbUSD with your account first (the app can do this from your wallet)" };
}

export async function drip(account: string): Promise<{ ok: true; usd: number; txId: string; hashscan: string } | { ok: false; reason: string }> {
  if (env.HEDERA_NETWORK !== "testnet") return { ok: false, reason: "the faucet only runs on testnet" };
  try {
    AccountId.fromString(account);
  } catch {
    return { ok: false, reason: "enter a Hedera account id like 0.0.12345" };
  }
  const cfg = networkConfig();
  const client = issuerClient();
  if (!cfg || !client) return { ok: false, reason: "faucet is not configured" };

  const log = load();
  const last = log[account] ?? 0;
  if (Date.now() - last < WINDOW_MS) {
    const hours = Math.ceil((WINDOW_MS - (Date.now() - last)) / 3_600_000);
    return { ok: false, reason: `already sent test funds to this account; try again in about ${hours}h` };
  }
  const can = await canReceive(account, cfg.tokens.usd.id);
  if (!can.ok) return { ok: false, reason: can.reason! };

  const units = DRIP_USD * 10 ** cfg.tokens.usd.decimals;
  const tx = await new TransferTransaction()
    .addTokenTransfer(cfg.tokens.usd.id, cfg.issuer, -units)
    .addTokenTransfer(cfg.tokens.usd.id, account, units)
    .setTransactionMemo("closedbell:faucet")
    .execute(client);
  const receipt = await tx.getReceipt(client);
  if (receipt.status.toString() !== "SUCCESS") return { ok: false, reason: `transfer failed: ${receipt.status.toString()}` };

  log[account] = Date.now();
  save(log);
  invalidateBalances(account);
  const txId = tx.transactionId.toString();
  return { ok: true, usd: DRIP_USD, txId, hashscan: `https://hashscan.io/${env.HEDERA_NETWORK}/transaction/${txId}` };
}
