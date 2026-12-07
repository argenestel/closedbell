/**
 * The four clocks a stock token lives on. They do not share a calendar:
 *  1. token transfer  — Hedera HTS, always on
 *  2. DEX execution   — SaucerSwap, on whenever the pool has liquidity
 *  3. cash reference  — the US listing venue session (from Pyth's published schedule)
 *  4. issuer mint/redeem — issuer window; for test tokens it follows the hours the desk can see prices
 * Execution being possible says nothing about information being fresh.
 */
import { env } from "../config.js";
import { getFeedMeta, getReference, type Reference, type Symbol } from "./reference.js";
import { isHalfDay, isOpen, nextTransition, weekWindows, withHours } from "./schedule.js";

export type ClockState = "open" | "closed" | "degraded";

export interface Clock {
  name: "token-transfer" | "dex-execution" | "cash-reference" | "issuer-mint-redeem";
  state: ClockState;
  detail: string;
  nextChange?: string;
}

export interface SessionReport {
  symbol: Symbol;
  at: string;
  clocks: Clock[];
  reference: Reference;
  cashOpen: boolean;
  referenceFresh: boolean;
  halfDay: boolean;
  nextCashChange: { at: string; opens: boolean } | null;
  /** The exchange itself: trading now, its next change and this week's sessions (cashOpen above is when the desk can see prices). */
  venue: { open: boolean; hours: string; nextChange: { at: string; opens: boolean } | null };
  /** This week's exchange sessions. */
  week: { weekStart: string; weekEnd: string; windows: { start: string; end: string }[] };
  timezone: string;
}

export async function sessionReport(symbol: Symbol, dexLiquid = true, now = new Date()): Promise<SessionReport> {
  const [meta, reference] = await Promise.all([getFeedMeta(symbol), getReference(symbol)]);
  const prices = withHours(meta.schedule, env.PRICE_HOURS);
  const venueHours = withHours(meta.schedule, env.VENUE_HOURS);
  const cashOpen = isOpen(prices, now);
  const next = nextTransition(prices, now);
  const venueOpen = isOpen(venueHours, now);
  const venueNext = nextTransition(venueHours, now);
  const referenceFresh = cashOpen && reference.ageSec <= env.MAX_REFERENCE_AGE_SEC;
  const nextIso = next ? next.at.toISOString() : undefined;

  const clocks: Clock[] = [
    { name: "token-transfer", state: "open", detail: "HTS transfers settle 24/7 on Hedera" },
    {
      name: "dex-execution",
      state: dexLiquid ? "open" : "degraded",
      detail: dexLiquid ? "SaucerSwap pool has liquidity" : "pool liquidity unavailable",
    },
    {
      name: "cash-reference",
      state: cashOpen ? (referenceFresh ? "open" : "degraded") : "closed",
      detail: cashOpen
        ? `${meta.pythSymbol} live; reference age ${reference.ageSec}s (${reference.source})`
        : `${venueOpen ? `${symbol} is trading overnight, outside the desk's price feed` : `${symbol} closed`}; last price the desk saw is ${formatAge(reference.ageSec)} old`,
      nextChange: nextIso,
    },
    {
      name: "issuer-mint-redeem",
      state: cashOpen ? "open" : "closed",
      detail: "test issuer window follows the hours the desk can see prices",
      nextChange: nextIso,
    },
  ];

  return {
    symbol,
    at: now.toISOString(),
    clocks,
    reference,
    cashOpen,
    referenceFresh,
    halfDay: isHalfDay(meta.schedule, now),
    nextCashChange: next ? { at: next.at.toISOString(), opens: next.opens } : null,
    venue: { open: venueOpen, hours: env.VENUE_HOURS, nextChange: venueNext ? { at: venueNext.at.toISOString(), opens: venueNext.opens } : null },
    week: weekWindows(venueHours, now),
    timezone: meta.schedule.tz,
  };
}

function formatAge(sec: number): string {
  if (sec < 120) return `${sec}s`;
  if (sec < 7200) return `${Math.round(sec / 60)}m`;
  if (sec < 172800) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}
