/**
 * Deterministic candidate generation + baseline choice.
 * The policy enumerates every action the desk could take, prices each one, and marks which
 * pass the rails. An LLM (if configured) may pick among allowed candidates and explain; the
 * policy's own pick is the fallback and the benchmark.
 */
import { activeCapBps, checkMandate, pctText, validateCandidate } from "./rails.js";
import type { Candidate, ContingentPlan, Decision, Mandate, MarketView } from "./types.js";

const EVIDENCE = {
  livePrice: { what: "live Pyth reference price (paid feed)", costHbar: 0.05 },
  corporateAction: { what: "issuer corporate-action notice + multiplier", costHbar: 0.2 },
} as const;

/** A >35% move vs previous close with no reconciled action is treated as a unit problem, not a market move. */
export function unitAnomaly(v: MarketView): boolean {
  if (v.pendingCorporateAction) return true;
  if (!v.previousClose) return false;
  return Math.abs(v.referencePrice / v.previousClose - 1) > 0.35;
}

export function fairValuePerToken(v: MarketView): number {
  return v.sharesPerToken * v.referencePrice;
}

export function premiumBps(m: Mandate, fair: number, px: number): number {
  const raw = m.side === "buy" ? px / fair - 1 : fair / px - 1;
  return Math.round(raw * 10_000);
}

function openPlan(m: Mandate, v: MarketView, remaining: number): ContingentPlan {
  const cut = (f: number) => Math.round(f * remaining * 100) / 100;
  return {
    trigger: v.nextCashOpen ? "stock market opens and a live price is available" : "a live stock price is available",
    slices: [
      { fraction: cut(0.4), condition: `at the first live price, if it is within ${pctText(m.maxPremiumBps)} of fair value` },
      { fraction: cut(0.4), condition: "15 minutes later, if the price is still inside the limit" },
      { fraction: cut(0.2), condition: "30 minutes later, if the price is still inside the limit" },
    ],
    abortIf: `opening price wipes out the discount (more than ${pctText(m.maxPremiumBps)} over fair value) or the order expires`,
    refundUnfilled: true,
  };
}

export function candidates(m: Mandate, v: MarketView, cashHbar: number): { list: Candidate[]; fair: number; rails: string[] } {
  const rails = checkMandate(m, v, cashHbar);
  const fair = fairValuePerToken(v);
  const list: Candidate[] = [];
  const cap = activeCapBps(m, v);

  list.push({
    kind: "refuse",
    fraction: 0,
    premiumBps: null,
    allowed: true,
    reason: rails.ok ? "decline the order and return the money" : rails.failures.join("; "),
  });
  if (!rails.ok) return { list, fair, rails: rails.checked };

  const full = v.depth.at(-1)!;
  const fullPrem = premiumBps(m, fair, full.avgPriceUsd);
  list.push({ kind: "execute", fraction: 1, premiumBps: fullPrem, allowed: false, reason: `fill the whole order at ${pctText(Math.abs(fullPrem))} ${fullPrem >= 0 ? "over" : "under"} fair value` });

  const fitting = v.depth.filter((d) => d.fraction < 1 && cap !== null && premiumBps(m, fair, d.avgPriceUsd) <= cap);
  const best = fitting.at(-1);
  if (best) {
    const prem = premiumBps(m, fair, best.avgPriceUsd);
    list.push({
      kind: "partial",
      fraction: best.fraction,
      premiumBps: prem,
      allowed: false,
      reason: `fill ${Math.round(best.fraction * 100)}% now at ${pctText(prem)} over fair value; bigger sizes go past the price limit`,
      plan: openPlan(m, v, 1 - best.fraction),
    });
  }

  list.push({
    kind: "defer",
    fraction: 0,
    premiumBps: null,
    allowed: true,
    reason: v.cashOpen ? "wait for a price inside the limit" : "the stock market is closed, so the token price can't be checked against the real stock",
    plan: openPlan(m, v, 1),
  });

  // Value-of-information gate: only offer evidence that could change the action.
  if (unitAnomaly(v)) {
    list.push({
      kind: "buy_evidence",
      fraction: 0,
      premiumBps: null,
      allowed: false,
      reason: "the stock price moved more than 35% since the last close; check for a split or dividend before trading",
      evidence: { ...EVIDENCE.corporateAction, couldFlipTo: "partial" },
    });
  } else if (v.cashOpen && !v.referenceFresh) {
    list.push({
      kind: "buy_evidence",
      fraction: 0,
      premiumBps: null,
      allowed: false,
      reason: `the market is open but the stock price is ${v.referenceAgeSec}s old; a live price could allow a fill`,
      evidence: { ...EVIDENCE.livePrice, couldFlipTo: "execute" },
    });
  }

  for (const c of list) {
    if (c.kind === "refuse" || c.kind === "defer") continue;
    const err = validateCandidate(c, m, v);
    if (c.kind === "buy_evidence") c.allowed = err === null;
    else c.allowed = err === null && !unitAnomaly(v);
    if (err) c.reason += `. Not allowed: ${err}`;
    else if (c.kind !== "buy_evidence" && unitAnomaly(v)) c.reason += ". Not allowed: a split or dividend has to be confirmed first";
  }
  return { list, fair, rails: rails.checked };
}

/** Baseline policy pick (also the fallback when no LLM is configured). */
export function policyChoice(list: Candidate[], m: Mandate, v: MarketView): Candidate {
  const by = (k: Candidate["kind"]) => list.find((c) => c.kind === k && c.allowed);
  const expiresBeforeOpen = m.expiresAt && v.nextCashOpen && Date.parse(m.expiresAt) < Date.parse(v.nextCashOpen);
  return (
    by("buy_evidence") ??
    by("execute") ??
    by("partial") ??
    (expiresBeforeOpen ? undefined : by("defer")) ??
    list.find((c) => c.kind === "refuse")!
  );
}

export function decideByPolicy(m: Mandate, v: MarketView, cashHbar: number): Decision {
  const { list, fair, rails } = candidates(m, v, cashHbar);
  const chosen = policyChoice(list, m, v);
  return {
    mandateId: m.id,
    chosen,
    considered: list,
    fairValuePerToken: fair,
    rationale: chosen.reason,
    decidedBy: "policy",
    railsChecked: rails,
    at: v.now,
    replay: v.replay,
  };
}
