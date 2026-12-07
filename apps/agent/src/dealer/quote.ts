/**
 * ClosedBell quote engine — pure and deterministic.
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
  tokens: number; // stock tokens the desk holds for this symbol
  cashUsd: number; // stablecoin the desk can pay out
  bookValueUsd: number; // total desk value across all symbols + cash
  dailyPnlUsd: number;
  dailyLossLimitUsd: number;
  /** Token value the desk aims to hold in this symbol; defaults to half the per-symbol budget. */
  targetUsd?: number;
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

  // Inventory: can the desk actually deliver this, and how lopsided is it?
  const tokensWanted = req.sizeUsd / fair;
  if (req.side === "buy" && tokensWanted > inv.tokens) {
    return { ok: false, symbol, mode: "refused", reasons: [`only $${(Math.floor(inv.tokens * fair * 100) / 100).toFixed(2)} of this stock is available until the desk restocks at the next open; try a smaller order`] };
  }
  if (req.side === "sell" && req.sizeUsd > inv.cashUsd) {
    return { ok: false, symbol, mode: "refused", reasons: [`the desk can pay up to $${(Math.floor(inv.cashUsd * 100) / 100).toFixed(2)} right now; try a smaller order`] };
  }
  const tokenValue = inv.tokens * fair;
  const positionAfter = req.side === "sell" ? tokenValue + req.sizeUsd : tokenValue - req.sizeUsd;
  if (inv.bookValueUsd > 0 && positionAfter / inv.bookValueUsd > cfg.maxInventoryShare) {
    return { ok: false, symbol, mode: "refused", reasons: [`buying this would put more than ${cfg.maxInventoryShare * 100}% of the book in ${symbol}`] };
  }

  // Size impact: proportional to the share of the relevant inventory consumed.
  const available = req.side === "buy" ? tokenValue : inv.cashUsd;
  const sizeBps = available > 0 ? cfg.sizeImpactBps * (req.sizeUsd / available) : cfg.sizeImpactBps;

  // Skew: target holding half the symbol budget in tokens. Long tokens → shift mid down to sell them.
  const target = inv.targetUsd ?? (inv.bookValueUsd * cfg.maxInventoryShare) / 2;
  // A zero target (the position agent wants none) counts any holding as fully long.
  const imbalance = target > 0 ? Math.max(-1, Math.min(1, (tokenValue - target) / target)) : tokenValue > 0 ? 1 : 0;
  const skewBps = -imbalance * cfg.skewBpsAtFull;
  if (Math.abs(imbalance) > 0.5) reasons.push(imbalance > 0 ? "holding extra tokens: prices lean toward selling" : "short on tokens: prices lean toward buying");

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
