/**
 * Demo agent: lets the web app trade on testnet without a browser wallet. Uses the taker-alpha
 * test account (key in .env) to quote → prepare → sign → submit, exactly like an external agent.
 * Testnet only; clearly labelled in the UI.
 */
import { Transaction } from "@hashgraph/sdk";
import { env } from "./config.js";
import { liveQuote } from "./dealer/desk.js";
import { prepareFill, submitFill } from "./dealer/fill.js";
import { parseKey } from "./hedera/client.js";
import type { Symbol } from "./market/reference.js";

export async function demoTrade(symbol: Symbol, side: "buy" | "sell", sizeUsd: number) {
  if (env.HEDERA_NETWORK !== "testnet") return { ok: false as const, reason: "demo trading is testnet-only" };
  const account = process.env.TAKER_ALPHA_ACCOUNT_ID;
  const rawKey = process.env.TAKER_ALPHA_PRIVATE_KEY;
  if (!account || !rawKey) return { ok: false as const, reason: "demo agent is not configured" };

  const quote = await liveQuote(symbol, side, sizeUsd);
  if (!quote.ok || !quote.quoteId) return { ok: false as const, reason: quote.reasons.join("; ") || "no quote", quote };

  const prep = await prepareFill(quote.quoteId, account);
  if (!prep.ok) return { ok: false as const, reason: prep.reason, quote };

  const tx = Transaction.fromBytes(Buffer.from(prep.txBase64, "base64"));
  const signed = await tx.sign(parseKey(rawKey));
  const res = await submitFill(quote.quoteId, Buffer.from(signed.toBytes()).toString("base64"));
  return res.ok ? { ...res, quote } : { ok: false as const, reason: res.reason, quote };
}
