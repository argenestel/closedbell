/**
 * OffStock quote engine — pure and deterministic.
 *
 * A quote is a firm, expiring two-sided price for a stock token. The half-spread is the sum of:
 *   base       — the desk's minimum edge
 *   staleness  — how much the stock could have moved since the last real print, scaled by the
 *                stock's volatility and the time the exchange has been closed
 *   event      — extra width in the minutes before the open (gap risk) and around flagged events
 *   size       — price impact for large quotes relative to the desk's inventory
 * and the mid is skewed by inventory imbalance so the desk sells what it has too much of.
 *
 * Every component is returned so the decision is auditable on the tape.
 */

export type TakerSide = "buy" | "sell"; // the counterparty buys from or sells to the desk

export interface QuoteConfig {
  baseBps: number; // minimum half-spread
  stalenessZ: number; // how many standard deviations of possible drift to charge
  maxHalfSpreadBps: number; // above this the desk stops quoting instead
  preOpenFreezeMin: number; // minutes before the open where the desk pauses
  preOpenWidenMin: number; // minutes before the open where width ramps up
  maxQuoteUsd: number;
  maxInventoryShare: number; // max share of the book in one symbol (0..1)
  skewBpsAtFull: number; // mid shift when inventory is fully one-sided
  sizeImpactBps: number; // bps per 100% of available inventory consumed
  ttlOpenSec: number;
  ttlClosedSec: number;
  /** Per-call volatility override; the gap backtest uses it to replay the pre-calibration engine. */
  dailyVol?: number;
  /** Closed-hours drift weight per calendar day; the gap backtest uses it to replay the old model. */
  closedDayWeight?: number;
  /** Fixed closed-market variance floor in trading days; see driftDays(). */
  closedFloorDays?: number;
}

export const DEFAULT_CONFIG: QuoteConfig = {
  baseBps: 15,
  stalenessZ: 1.05,
  maxHalfSpreadBps: 600, // raised from 400 after calibration: a wide honest quote beats no quote (TSLA weekends)
  preOpenFreezeMin: 5,
  preOpenWidenMin: 60,
  maxQuoteUsd: 2_000,
  maxInventoryShare: 0.4,
  skewBpsAtFull: 40,
  sizeImpactBps: 30,
  ttlOpenSec: 15,
  ttlClosedSec: 30,
  closedDayWeight: 0.25,
  closedFloorDays: 0.5,
};

/**
 * Daily volatility (1 s.d. of a close-to-close log return).
 *
 * The eight names below were measured over two years of daily bars in scripts/backtest-gaps.ts
 * (2 Dec 2024 – 1 Dec 2026) and rounded to three decimals. The remaining names keep the older
 * assumptions. Re-run `pnpm backtest:gaps` and refresh these when the measured vol drifts.
 */
export const DAILY_VOL: Record<string, number> = {
  SPY: 0.011,
  QQQ: 0.015,
  AAPL: 0.018,
  MSFT: 0.019,
  GOOGL: 0.021,
  AMZN: 0.022,
  META: 0.022,
  NVDA: 0.032,
  AMD: 0.032,
  TSLA: 0.036,
  PLTR: 0.04,
  MSTR: 0.05,
  GLD: 0.009,
};
const DEFAULT_VOL = 0.025;

export interface MarketState {
  symbol: string;
  now: Date;
  referencePrice: number; // last real price of one share
  referenceTime: Date; // when that price printed
  sharesPerToken: number;
  cashOpen: boolean; // the desk can see live prices (its price feed's hours)
  /** The exchange is trading, e.g. Nasdaq's overnight session, even if the desk's feed can't see it. */
  venueOpen?: boolean;
  nextOpen: Date | null;
  unitAnomaly: boolean; // split-like move not yet reconciled
  eventRisk?: { label: string; extraBps: number }; // e.g. earnings tonight
}

export interface InventoryState {
  /**
   * The vault's position in this stock, in tokens. The vault creates tokens when someone buys and takes them
   * back when they sell, so this is minus what holders own: 0 or negative.
   */
  tokens: number;
  cashUsd: number; // stablecoin the desk can pay out
  bookValueUsd: number; // vault value: cash less what it owes holders at fair value
  dailyPnlUsd: number;
  dailyLossLimitUsd: number;
  /** The most holders may own of this stock, in dollars at fair value; defaults to the per-stock share of the book. */
  capUsd?: number;
}

export interface QuoteRequest {
  side: TakerSide;
  sizeUsd: number;
}

export interface QuoteComponents {
  baseBps: number;
  stalenessBps: number;
  eventBps: number;
  sizeBps: number;
  skewBps: number; // signed shift of the mid (negative = desk leans to selling tokens)
  halfSpreadBps: number;
}

export type Quote =
  | {
      ok: true;
      symbol: string;
      mode: "open" | "closed";
      side: TakerSide;
      fairValue: number; // per token
      mid: number; // skewed mid
      bid: number; // desk buys tokens at
      ask: number; // desk sells tokens at
      price: number; // the price for this taker side
      tokens: number;
      notionalUsd: number;
      expiresAt: string;
      components: QuoteComponents;
      referenceAgeSec: number;
      reasons: string[];
      /**
       * What a taker needs to judge the trade: how far the price typically moves before the next real print
       * (1 s.d., the same drift model the spread is built from) and the half-spread the desk charges once
       * the exchange is open and the price is fresh again (edge plus size, no staleness or event width).
       */
      outlook: { moveSdPct: number; openHalfSpreadBps: number };
    }
  | { ok: false; symbol: string; mode: "paused" | "refused"; reasons: string[] };

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/**
 * Variance-weighted days of drift since the last print.
 *
 * A live session accumulates variance at trading speed. Closed hours count at a quarter of that,
 * because overnight news is real but slower. On top of that every closure gets a fixed half-day
 * floor: measured close→open gaps show weekend gap s.d. is only ~1.3x the overnight s.d., not the
 * sqrt(3.8) ~= 1.9x that pure calendar-time scaling implies. The first overnight print carries most
 * of the news, and an extra closed day adds comparatively little. With the old 0.05-day floor,
 * 27-33% of weekend gaps exceeded the engine's half-spread; the 0.5 floor plus the measured
 * vols and stalenessZ = 1.05 bring every symbol below ~10% on two years of data.
 */
export function driftDays(m: MarketState, cfg: QuoteConfig = DEFAULT_CONFIG): number {
  const hours = Math.max(0, (m.now.getTime() - m.referenceTime.getTime()) / 3_600_000);
  if (m.cashOpen) return hours / 6.5; // live session: drift accumulates at trading speed
  const dayWeight = cfg.closedDayWeight ?? 0.25;
  const floor = cfg.closedFloorDays ?? 0.5;
  return (hours * dayWeight) / 24 + floor;
}

export function quote(m: MarketState, inv: InventoryState, req: QuoteRequest, cfg: QuoteConfig = DEFAULT_CONFIG): Quote {
  const reasons: string[] = [];
  const symbol = m.symbol;

  if (!(m.referencePrice > 0) || !(m.sharesPerToken > 0)) return { ok: false, symbol, mode: "refused", reasons: ["no usable reference price"] };
  if (m.unitAnomaly) return { ok: false, symbol, mode: "paused", reasons: ["price moved like a split or dividend; quoting resumes once the units are confirmed"] };
  if (inv.dailyPnlUsd <= -Math.abs(inv.dailyLossLimitUsd)) return { ok: false, symbol, mode: "paused", reasons: ["daily loss limit reached; quoting resumes next session"] };
  if (!(req.sizeUsd > 0)) return { ok: false, symbol, mode: "refused", reasons: ["size must be positive"] };
  if (req.sizeUsd > cfg.maxQuoteUsd) return { ok: false, symbol, mode: "refused", reasons: [`size above the $${cfg.maxQuoteUsd} quote limit`] };

  const minsToOpen = !m.cashOpen && m.nextOpen ? (m.nextOpen.getTime() - m.now.getTime()) / 60_000 : Infinity;
  if (minsToOpen <= cfg.preOpenFreezeMin) {
    return { ok: false, symbol, mode: "paused", reasons: [`paused ${cfg.preOpenFreezeMin} minutes before the open, when the gap is about to be revealed`] };
  }

  const fair = m.referencePrice * m.sharesPerToken;
  const vol = cfg.dailyVol ?? DAILY_VOL[symbol] ?? DEFAULT_VOL;

  // Staleness: charge a fraction of the plausible drift since the last print.
  const drift = vol * Math.sqrt(driftDays(m, cfg));
  const stalenessBps = m.cashOpen && (m.now.getTime() - m.referenceTime.getTime()) < 120_000 ? 0 : cfg.stalenessZ * drift * 10_000;
  if (!m.cashOpen) reasons.push(m.venueOpen ? "the stock is trading overnight, where the desk can't see the price: spread includes possible drift since the last price it saw" : "exchange closed: spread includes possible drift since the last print");
  else if (stalenessBps > 0) reasons.push("reference price is not fresh: spread widened");

  // Event width: ramps up linearly through the pre-open window, plus any flagged event.
  let eventBps = 0;
  if (minsToOpen < cfg.preOpenWidenMin) {
    const ramp = 1 - (minsToOpen - cfg.preOpenFreezeMin) / (cfg.preOpenWidenMin - cfg.preOpenFreezeMin);
    eventBps += ramp * vol * 0.5 * 10_000;
    reasons.push("open approaching: widening for gap risk");
  }
  if (m.eventRisk) {
    eventBps += m.eventRisk.extraBps;
    reasons.push(`event risk: ${m.eventRisk.label}`);
  }

  // Exposure: buyers get newly created tokens, so the limit is how much of this stock holders may own in all.
  const held = Math.max(0, -inv.tokens) * fair;
  const cap = Math.max(0, inv.capUsd ?? inv.bookValueUsd * cfg.maxInventoryShare);
  const room = Math.max(0, cap - held);
  if (req.side === "buy" && req.sizeUsd > room) {
    return { ok: false, symbol, mode: "refused", reasons: [room >= 1
      ? `the desk can sell up to $${(Math.floor(room * 100) / 100).toFixed(2)} more of this stock right now; try a smaller order`
      : "the desk has sold as much of this stock as it will for now; buying reopens as holders sell or the limit rises"] };
  }
  if (req.side === "sell" && req.sizeUsd > inv.cashUsd) {
    return { ok: false, symbol, mode: "refused", reasons: [`the desk can pay up to $${(Math.floor(inv.cashUsd * 100) / 100).toFixed(2)} right now; try a smaller order`] };
  }

  // Size impact: proportional to the share of the remaining room (buys) or the cash (sells) the order uses.
  const available = req.side === "buy" ? room : inv.cashUsd;
  const sizeBps = available > 0 ? cfg.sizeImpactBps * Math.min(1, req.sizeUsd / available) : cfg.sizeImpactBps;

  // Skew: the more of its limit holders already own, the more the mid leans up, so buying costs a little more
  // and selling back pays a little more. That pulls the vault's exposure back toward zero.
  const used = cap > 0 ? Math.min(1, held / cap) : held > 0 ? 1 : 0;
  const skewBps = used * cfg.skewBpsAtFull;
  if (used > 0.5) reasons.push("holders already own much of the desk's limit: prices lean toward selling back");

  const halfSpreadBps = cfg.baseBps + stalenessBps + eventBps + sizeBps;
  if (halfSpreadBps > cfg.maxHalfSpreadBps) {
    return { ok: false, symbol, mode: "paused", reasons: [`risk too high to quote (half-spread would be ${round(halfSpreadBps / 100, 2)}%)`] };
  }

  const mid = fair * (1 + skewBps / 10_000);
  const bid = mid * (1 - halfSpreadBps / 10_000);
  const ask = mid * (1 + halfSpreadBps / 10_000);
  const price = req.side === "buy" ? ask : bid;
  const ttl = m.cashOpen ? cfg.ttlOpenSec : cfg.ttlClosedSec;

  return {
    ok: true,
    symbol,
    mode: m.cashOpen ? "open" : "closed",
    side: req.side,
    fairValue: round(fair),
    mid: round(mid),
    bid: round(bid),
    ask: round(ask),
    price: round(price),
    tokens: round(req.sizeUsd / price, 8),
    notionalUsd: round(req.sizeUsd, 2),
    expiresAt: new Date(m.now.getTime() + ttl * 1000).toISOString(),
    components: {
      baseBps: round(cfg.baseBps, 1),
      stalenessBps: round(stalenessBps, 1),
      eventBps: round(eventBps, 1),
      sizeBps: round(sizeBps, 1),
      skewBps: round(skewBps, 1),
      halfSpreadBps: round(halfSpreadBps, 1),
    },
    referenceAgeSec: Math.round((m.now.getTime() - m.referenceTime.getTime()) / 1000),
    reasons,
    outlook: { moveSdPct: round(drift * 100, 3), openHalfSpreadBps: round(cfg.baseBps + sizeBps, 1) },
  };
}
