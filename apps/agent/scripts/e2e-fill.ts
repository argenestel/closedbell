// Run from apps/agent with: npx tsx scripts/e2e-fill.ts
// To resume, pass a previously printed --aapl-tx or --nvda-tx transaction ID.
import { Transaction } from "@hashgraph/sdk";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { balancesOf } from "../src/chain/balances.js";
import { env, networkConfig, type NetworkConfig } from "../src/config.js";
import { liveQuote } from "../src/dealer/desk.js";
import { prepareFill, submitFill } from "../src/dealer/fill.js";
import { canonicalTxId, deskClient, HASHSCAN, MIRROR, parseKey } from "../src/hedera/client.js";

const legs = [
  { symbol: "AAPL", side: "buy", usd: 25, resume: "aapl-tx" },
  { symbol: "NVDA", side: "sell", usd: 20, resume: "nvda-tx" },
] as const;
type Leg = (typeof legs)[number];

async function snapshot(alpha: string, vault: string) {
  const read = (id: string) => balancesOf(id, { fresh: true });
  const [taker, desk] = await Promise.all([read(alpha), read(vault)]);
  return [taker, desk] as const;
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function printBalances(label: string, accounts: Snapshot) {
  for (const [i, a] of accounts.entries()) {
    console.log(`${label} ${i === 0 ? "alpha" : "vault"} ${a.account}: ${a.usd} cbUSD, ${a.stocks.AAPL} mAAPL, ${a.stocks.NVDA} mNVDA, ${a.hbar} HBAR`);
  }
}

async function waitForBalances(before: Snapshot, cfg: NetworkConfig, leg: Leg, tokens: number, usd: number) {
  const stockScale = 10 ** cfg.tokens.stocks[leg.symbol]!.decimals;
  const cashScale = 10 ** cfg.tokens.usd.decimals;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const after = await snapshot(before[0].account, before[1].account);
    const matches = after.every((a, i) => {
      const direction = (leg.side === "buy" ? 1 : -1) * (i === 0 ? 1 : -1);
      const cashDelta = Math.round(a.usd * cashScale) - Math.round(before[i]!.usd * cashScale);
      const stockDelta = Math.round(a.stocks[leg.symbol]! * stockScale) - Math.round(before[i]!.stocks[leg.symbol]! * stockScale);
      return cashDelta === -direction * Math.round(usd * cashScale) && stockDelta === direction * Math.round(tokens * stockScale);
    });
    if (matches) return after;
    await delay(2_000);
  }
  // Settlement is already proven by the SUCCESS receipt; other activity on these accounts can mask the deltas.
  console.warn(`Warning: mirror balances did not show exactly the ${leg.symbol} deltas within 60s (concurrent activity?)`);
  return snapshot(before[0].account, before[1].account);
}

interface MirrorTransfer {
  transaction_id: string;
  result: string;
  name: string;
  memo_base64: string;
  token_transfers: { account: string; token_id: string; amount: number }[];
}

async function verifyResume(id: string, cfg: NetworkConfig, alpha: string, leg: Leg) {
  const canonical = canonicalTxId(id);
  if (!canonical || !canonical.startsWith(alpha + "-")) throw new Error(`Invalid alpha transaction ID for ${leg.symbol}`);
  const res = await fetch(`${MIRROR.testnet}/api/v1/transactions/${canonical}`);
  if (!res.ok) throw new Error(`Cannot confirm supplied ${leg.symbol} transaction (mirror ${res.status})`);
  const { transactions } = await res.json() as { transactions: MirrorTransfer[] };
  const tx = transactions.find(t => t.transaction_id === canonical && t.result === "SUCCESS" && t.name === "CRYPTOTRANSFER");
  const memo = Buffer.from(tx?.memo_base64 ?? "", "base64").toString();
  const stockId = cfg.tokens.stocks[leg.symbol]!.id;
  const direction = leg.side === "buy" ? 1 : -1;
  const usdUnits = Math.round(leg.usd * 10 ** cfg.tokens.usd.decimals);
  const amount = (token: string, account: string) => tx?.token_transfers.find(t => t.token_id === token && t.account === account)?.amount;
  const stockUnits = amount(stockId, alpha) ?? 0;
  if (!tx || !/^closedbell:[\da-f-]{36}$/i.test(memo) || tx.token_transfers.length !== 4 ||
      amount(cfg.tokens.usd.id, alpha) !== -direction * usdUnits || amount(cfg.tokens.usd.id, cfg.vault) !== direction * usdUnits ||
      direction * stockUnits <= 0 || amount(stockId, cfg.vault) !== -stockUnits) {
    throw new Error(`Supplied transaction does not match the ${leg.side} ${leg.symbol} leg`);
  }
  console.log(`Verified previous ${leg.side} ${leg.symbol} $${leg.usd}, ${memo}, ${HASHSCAN("transaction/" + canonical)}`);
}

async function run() {
  if (env.HEDERA_NETWORK !== "testnet") throw new Error("e2e-fill requires testnet");
  const cfg = networkConfig();
  const alpha = cfg?.takers?.alpha;
  if (cfg?.network !== "testnet" || !alpha) throw new Error("Testnet vault and alpha configuration required");
  const { values } = parseArgs({ options: { "aapl-tx": { type: "string" }, "nvda-tx": { type: "string" } } });
  const rawKey = process.env.TAKER_ALPHA_PRIVATE_KEY;
  if (!rawKey) throw new Error("Alpha signing key is missing");
  const key = parseKey(rawKey);
  const client = deskClient();
  if (!client || client.operatorAccountId?.toString() !== cfg.vault) throw new Error("Testnet vault operator must match the configured vault");
  try {
    // Check every supplied checkpoint before sending either leg.
    for (const leg of legs) {
      const previous = values[leg.resume];
      if (previous !== undefined) await verifyResume(previous, cfg, alpha, leg);
    }
    for (const leg of legs) {
      if (values[leg.resume] !== undefined) continue;
      const before = await snapshot(alpha, cfg.vault);
      printBalances("Before", before);
      const quote = await liveQuote(leg.symbol, leg.side, leg.usd);
      if (!quote.ok) throw new Error(`Quote refused: ${quote.reasons.join(", ")}`);
      if (!quote.quoteId) throw new Error("Quote ID missing");
      const bps = (quote.price / quote.fairValue - 1) * 10_000;
      console.log(`Quote ${quote.quoteId}: ${quote.side} ${quote.tokens} m${quote.symbol} for ${quote.notionalUsd} cbUSD, expires ${quote.expiresAt}`);
      console.log(`Price ${quote.price} vs fair ${quote.fairValue} cbUSD (${bps >= 0 ? "+" : ""}${bps.toFixed(2)} bps)`);
      const prepared = await prepareFill(quote.quoteId, alpha);
      if (!prepared.ok) throw new Error(`Prepare failed: ${prepared.reason}`);
      const tx = Transaction.fromBytes(Buffer.from(prepared.txBase64, "base64"));
      const signed = await tx.sign(key);
      console.log(`Transaction for resume: --${leg.resume} ${signed.transactionId}`);
      const settled = await submitFill(quote.quoteId, Buffer.from(signed.toBytes()).toString("base64"));
      if (!settled.ok) throw new Error(`Submit failed: ${settled.reason}`);
      console.log(`Settled ${leg.symbol}: ${settled.hashscan}`);
      const after = await waitForBalances(before, cfg, leg, settled.fill.tokens, settled.fill.notionalUsd);
      printBalances("After ", after);
    }
  } finally {
    client.close();
  }
}

try {
  await run();
} catch (error) {
  let reason = error instanceof Error ? error.message : "Unknown error";
  for (const [name, value] of Object.entries(process.env)) {
    if (value && /key|secret|password|token/i.test(name)) reason = reason.replaceAll(value, "[redacted]");
  }
  console.error("e2e-fill failed:", reason);
  process.exitCode = 1;
}
