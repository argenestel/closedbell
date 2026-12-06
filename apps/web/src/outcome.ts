/**
 * The order card's arithmetic, kept free of React so it can be tested: what a trade made after hours is
 * worth at the open, its break-even opening price and the chance of beating it, and what an order for the
 * open costs if the stock opens unchanged.
 */
import type { DealerQuote } from "./api";

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, error under 1.5e-7). */
export function phi(x: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export function outcome(q: DealerQuote | null, side: "buy" | "sell") {
  if (!q?.ok || !q.fairValue || !q.tokens || q.bid == null || q.ask == null || !q.notionalUsd) return null;
  const F = q.fairValue, T = q.tokens, N = q.notionalUsd;
  const h = (q.outlook?.openHalfSpreadBps ?? 15) / 10_000;
  const sd = (q.outlook?.moveSdPct ?? 0) / 100;
  const hasSd = sd >= 0.0005;
  // Buying: sell back to the desk at the open at P·(1−h). Selling: compared with selling at the open instead.
  const pnlAt = (P: number) => (side === "buy" ? T * P * (1 - h) - N : N - T * P * (1 - h));
  const breakEven = side === "buy" ? q.ask / (1 - h) : q.bid / (1 - h);
  const z = hasSd ? Math.log(breakEven / F) / sd : null;
  const chance = z == null ? null : side === "buy" ? 1 - phi(z) : phi(z);
  const step = hasSd ? sd : 0.02;
  const span = Math.max(2.5 * step, Math.abs(Math.log(breakEven / F)) * 1.5);
  return { F, sd, hasSd, step, breakEven, chance, pnlAt, lo: F * Math.exp(-span), hi: F * Math.exp(span), openBps: h * 10_000, moveNeeded: breakEven / F - 1 };
}

/**
 * An order for the open, estimated as if the stock opens unchanged from `ref`. A buy spends `sizeUsd`; a sell
 * delivers `tokens` (or `sizeUsd` worth at `ref`). The real fill uses the first live price after the open.
 */
export function openEstimate(ref: number, side: "buy" | "sell", feeBps: number, size: { usd?: number; tokens?: number }) {
  const fee = feeBps / 10_000;
  const price = ref * (side === "buy" ? 1 + fee : 1 - fee);
  const tokens = size.tokens ?? (side === "buy" ? (size.usd ?? 0) / price : (size.usd ?? 0) / ref);
  const usd = side === "buy" ? size.usd ?? tokens * price : tokens * price;
  return { price, tokens, usd };
}
