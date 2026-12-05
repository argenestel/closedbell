/**
 * Issuer multiplier registry for the mock stock tokens. Mirrors the Robinhood-style model where
 * raw token balances never change and a shares-per-token multiplier absorbs splits/dividends.
 * An action becomes "pending" from its effective date until it is reconciled (evidence bought).
 */
import type { CorporateAction } from "./types.js";

interface Entry {
  sharesPerToken: number;
  actions: (CorporateAction & { reconciled: boolean })[];
}

const registry = new Map<string, Entry>([
  ["AAPL", { sharesPerToken: 1, actions: [] }],
  ["NVDA", { sharesPerToken: 1, actions: [] }],
  ["TSLA", { sharesPerToken: 1, actions: [] }],
  ["SPY", { sharesPerToken: 1, actions: [] }],
]);

export function corporateState(symbol: string, now = new Date()) {
  const e = registry.get(symbol) ?? { sharesPerToken: 1, actions: [] };
  const pending = e.actions.find((a) => !a.reconciled && Date.parse(a.effective) <= now.getTime()) ?? null;
  return { sharesPerToken: e.sharesPerToken, pending };
}

/** Stage an action (used by replays and tests). */
export function announce(symbol: string, action: CorporateAction) {
  const e = registry.get(symbol);
  if (!e) throw new Error(`unknown symbol ${symbol}`);
  e.actions.push({ ...action, reconciled: false });
}

/** Called after the desk buys corporate-action evidence: applies the multiplier once. */
export function reconcile(symbol: string): CorporateAction | null {
  const e = registry.get(symbol);
  const a = e?.actions.find((x) => !x.reconciled);
  if (!e || !a) return null;
  if (a.kind === "split" && a.ratio) e.sharesPerToken *= a.ratio;
  a.reconciled = true;
  return a;
}
