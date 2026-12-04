/**
 * Deterministic rails. The LLM may only choose among candidates that pass these.
 * Nothing here can be relaxed by paying more.
 */
import { env } from "../config.js";
import type { Candidate, Mandate, MarketView } from "./types.js";

export interface RailResult {
  ok: boolean;
  failures: string[];
  checked: string[];
}

export function checkMandate(m: Mandate, v: MarketView, cashHbar: number): RailResult {
  const failures: string[] = [];
  const checked = ["asset-allowlist", "expiry", "cash-reserve", "unit-integrity"];
  if (m.symbol !== v.symbol) failures.push("asset-allowlist: mandate/market symbol mismatch");
  if (m.expiresAt && Date.parse(m.expiresAt) <= Date.parse(v.now)) failures.push("expiry: mandate expired");
  if (cashHbar < env.MIN_CASH_RESERVE_HBAR) failures.push(`cash-reserve: desk below ${env.MIN_CASH_RESERVE_HBAR} HBAR reserve`);
  if (!(v.sharesPerToken > 0)) failures.push("unit-integrity: unknown shares-per-token");
  return { ok: failures.length === 0, failures, checked };
}

/** Premium cap that applies right now: after-hours caps only apply when the mandate opted in. */
export function activeCapBps(m: Mandate, v: MarketView): number | null {
  // The desk-wide limit always binds; a mandate can only tighten it.
  if (v.cashOpen && v.referenceFresh) return Math.min(m.maxPremiumBps, env.MAX_PREMIUM_BPS);
  if (!v.cashOpen && m.afterHours?.allowed) return Math.min(m.afterHours.maxPremiumBps, env.MAX_PREMIUM_BPS);
  return null; // no execution permitted on this information
}

export function validateCandidate(c: Candidate, m: Mandate, v: MarketView): string | null {
  if (c.kind === "execute" || c.kind === "partial") {
    const cap = activeCapBps(m, v);
    if (cap === null) return "the stock price isn't live, so no fill is allowed";
    if (c.premiumBps === null || c.premiumBps > cap) return `${pctText(c.premiumBps)} over fair value is past the ${pctText(cap)} limit`;
    if (c.fraction <= 0 || c.fraction > 1) return "fill size is out of range";
    if (v.pendingCorporateAction) return "a split or dividend has to be confirmed first";
  }
  if (c.kind === "buy_evidence" && c.evidence && c.evidence.costHbar > m.evidenceBudgetHbar) {
    return "the data costs more than this order's data budget";
  }
  return null;
}

/** 125 -> "1.25%" */
export function pctText(bps: number | null): string {
  return bps === null ? "n/a" : `${(bps / 100).toFixed(2)}%`;
}
