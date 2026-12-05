/**
 * Testnet account trading: lets the web app trade on testnet without a browser wallet. Uses the
 * taker-alpha test account (key in .env) to quote, prepare, sign and submit, exactly like an
 * external agent. Never available on mainnet: there every trade is signed in the taker's wallet.
 */
import { Transaction } from "@hashgraph/sdk";
import { env } from "./config.js";
import { liveQuote } from "./dealer/desk.js";
import { prepareFill, submitFill } from "./dealer/fill.js";
import { parseKey } from "./hedera/client.js";
import type { Symbol } from "./market/reference.js";

export async function testAccountTrade(symbol: Symbol, side: "buy" | "sell", sizeUsd: number) {
  if (env.HEDERA_NETWORK !== "testnet") return { ok: false as const, reason: "trading from the test account is testnet-only" };
  const account = process.env.TAKER_ALPHA_ACCOUNT_ID;
  const rawKey = process.env.TAKER_ALPHA_PRIVATE_KEY;
  if (!account || !rawKey) return { ok: false as const, reason: "no test account is configured" };

  const quote = await liveQuote(symbol, side, sizeUsd);
  if (!quote.ok || !quote.quoteId) return { ok: false as const, reason: quote.reasons.join("; ") || "no quote", quote };

  const prep = await prepareFill(quote.quoteId, account);
  if (!prep.ok) return { ok: false as const, reason: prep.reason, quote };

  const tx = Transaction.fromBytes(Buffer.from(prep.txBase64, "base64"));
  const signed = await tx.sign(parseKey(rawKey));
  const res = await submitFill(quote.quoteId, Buffer.from(signed.toBytes()).toString("base64"));
  return res.ok ? { ...res, quote } : { ok: false as const, reason: res.reason, quote };
}
