/**
 * Close → next-open gap backtest for the closed-market quote engine.
 *
 * Fetches two years of daily bars from Yahoo for the eight most-traded names, then for every
 * overnight and weekend/holiday closure asks the quote engine what half-spread it would have
 * charged and whether the realized gap beat it. It prints the same table for the current engine
 * and for the proposed calibration so the before/after hit rates are directly comparable.
 *
 * Timing convention: referenceTime is the previous session's 16:00 America/New_York close and
 * `now` is ten minutes before the next open. `nextOpen` is deliberately set two hours after `now`
 * (not to the real open) so the pre-open ramp (preOpenWidenMin = 60) is excluded and the table
 * isolates the pure closed-market staleness charge. The live desk also ramps width through the
 * last hour and pauses in the final five minutes, so the hit rate it actually experiences is lower;
 * docs/calibration.md describes that behaviour.
 *
 * Closures are classified by calendar-day distance between the two sessions in ET: one day is
 * overnight, two or more is weekend/holiday. Early-close days are approximated at 16:00 ET, which
 * is what the task specifies and affects only a handful of bars.
 *
 *   cd apps/agent && pnpm backtest:gaps
 */
import {
  DAILY_VOL,
  DEFAULT_CONFIG,
  quote,
  type InventoryState,
  type MarketState,
  type QuoteConfig,
} from "../src/dealer/quote.js";

const SYMBOLS = ["AAPL", "NVDA", "TSLA", "SPY", "QQQ", "MSFT", "GOOGL", "AMZN"] as const;
type Symbol = (typeof SYMBOLS)[number];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Pre-calibration constants, kept here so the script can replay the old engine after the edit. */
const LEGACY_VOL: Record<string, number> = {
  SPY: 0.01,
  QQQ: 0.013,
  AAPL: 0.016,
  MSFT: 0.015,
  GOOGL: 0.018,
  AMZN: 0.019,
  NVDA: 0.03,
  TSLA: 0.038,
};
const LEGACY_CFG: QuoteConfig = {
  ...DEFAULT_CONFIG,
  stalenessZ: 0.6,
  closedDayWeight: 0.25,
  closedFloorDays: 0.05,
};

/**
 * The engine refuses to quote above maxHalfSpreadBps. For the backtest we lift the cap so every
 * gap gets a comparable half-spread; `would pause` reports how often the real cap would trigger.
 */
const UNCAPPED: QuoteConfig = { ...DEFAULT_CONFIG, maxHalfSpreadBps: Number.POSITIVE_INFINITY };

const INV: InventoryState = {
  tokens: 100_000,
  cashUsd: 1_000_000_000,
  bookValueUsd: 1_000_000_000,
  dailyPnlUsd: 0,
  dailyLossLimitUsd: 1_000_000_000,
};
const REQ = { side: "buy" as const, sizeUsd: 1 };

const attempts = 5;
const minutesBeforeOpen = 10; // quote as of T-10m, still inside the desk's quoting window
const etDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

interface Bar {
  ts: number; // seconds, Yahoo's daily bar timestamp = 09:30 America/New_York
  open: number;
  close: number;
}

interface GapSample {
  gapBps: number;
  halfSpreadBps: number;
  wouldPause: boolean;
}

interface SymbolData {
  realizedVol: number;
  overnight: GapSample[];
  weekend: GapSample[];
}

interface YahooChart {
  chart: {
    result?: Array<{
      timestamp?: number[];
      indicators?: { quote?: Array<{ open?: Array<number | null>; close?: Array<number | null> }> };
    }>;
  };
}

async function fetchDaily(symbol: Symbol): Promise<YahooChart> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=2y&interval=1d`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return (await res.json()) as YahooChart;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 1_000 * 2 ** (attempt - 1)));
  }
  throw new Error(`fetch ${symbol} failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function barsFrom(payload: YahooChart): Bar[] {
  const result = payload.chart.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0];
  const opens = quote?.open ?? [];
  const closes = quote?.close ?? [];
  const bars: Bar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const open = opens[i];
    const close = closes[i];
    if (typeof open !== "number" || typeof close !== "number" || !(open > 0) || !(close > 0)) continue;
    bars.push({ ts: timestamps[i], open, close });
  }
  return bars;
}

function etDayNumber(tsSec: number): number {
  const [y, m, d] = etDay.format(new Date(tsSec * 1000)).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function sd(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function halfSpreadAt(bar: Bar, prev: Bar, symbol: Symbol, cfg: QuoteConfig) {
  const prevCloseTs = prev.ts + 6.5 * 3_600; // 16:00 ET
  const nowTs = bar.ts - minutesBeforeOpen * 60; // T-10m before the real open
  const state: MarketState = {
    symbol,
    now: new Date(nowTs * 1000),
    referencePrice: prev.close,
    referenceTime: new Date(prevCloseTs * 1000),
    sharesPerToken: 1,
    cashOpen: false,
    // Two hours away so minutesToOpen stays outside preOpenWidenMin and no ramp is charged.
    nextOpen: new Date((nowTs + 120 * 60) * 1000),
    unitAnomaly: false,
  };
  const q = quote(state, INV, REQ, cfg);
  if (!q.ok) throw new Error(`${symbol} quote unexpectedly ${q.mode}: ${q.reasons.join("; ")}`);
  return q.components.halfSpreadBps;
}

function buildData(bars: Bar[], symbol: Symbol, cfg: QuoteConfig): SymbolData {
  const returns: number[] = [];
  for (let i = 1; i < bars.length; i++) returns.push(Math.log(bars[i].close / bars[i - 1].close));

  const overnight: GapSample[] = [];
  const weekend: GapSample[] = [];
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i];
    const prev = bars[i - 1];
    const gapBps = ((bar.open - prev.close) / prev.close) * 10_000;
    const halfSpreadBps = halfSpreadAt(bar, prev, symbol, cfg);
    const sample: GapSample = {
      gapBps,
      halfSpreadBps,
      wouldPause: halfSpreadBps > DEFAULT_CONFIG.maxHalfSpreadBps,
    };
    const closureDays = etDayNumber(bar.ts) - etDayNumber(prev.ts);
    if (closureDays >= 2) weekend.push(sample);
    else overnight.push(sample);
  }
  return { realizedVol: sd(returns), overnight, weekend };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pct2 = (x: number) => `${(x * 100).toFixed(2)}%`;
const bps = (x: number) => x.toFixed(0);
const hitRate = (samples: GapSample[]) =>
  samples.length ? samples.filter((s) => Math.abs(s.gapBps) > s.halfSpreadBps).length / samples.length : 0;
const pauseRate = (samples: GapSample[]) =>
  samples.length ? samples.filter((s) => s.wouldPause).length / samples.length : 0;

function printTable(title: string, data: Map<Symbol, SymbolData>) {
  console.log(`\n${title}`);
  console.log(
    "symbol  realized vol  overnight hit      weekend hit       median half-spread bps   would pause\n" +
      "        (2y daily)    (n)                (n)               overnight / weekend      on / wk",
  );
  let worst = 0;
  for (const symbol of SYMBOLS) {
    const d = data.get(symbol);
    if (!d) continue;
    const oHit = hitRate(d.overnight);
    const wHit = hitRate(d.weekend);
    worst = Math.max(worst, oHit, wHit);
    console.log(
      `${symbol.padEnd(6)}  ${pct2(d.realizedVol).padStart(10)}    ` +
        `${pct(oHit).padStart(10)} (${String(d.overnight.length).padStart(3)})   ` +
        `${pct(wHit).padStart(10)} (${String(d.weekend.length).padStart(3)})   ` +
        `${bps(median(d.overnight.map((s) => s.halfSpreadBps))).padStart(9)} / ${bps(
          median(d.weekend.map((s) => s.halfSpreadBps)),
        ).padEnd(9)}     ` +
        `${pct(pauseRate(d.overnight)).padStart(4)} / ${pct(pauseRate(d.weekend)).padStart(4)}`,
    );
  }
  console.log(`worst hit rate across symbols and closure types: ${pct(worst)}`);
}

async function main() {
  console.log(`fetching 2y daily bars for ${SYMBOLS.join(", ")} from query1.finance.yahoo.com`);
  const data = new Map<Symbol, SymbolData>();
  const before = new Map<Symbol, SymbolData>();

  for (const symbol of SYMBOLS) {
    const payload = await fetchDaily(symbol);
    const bars = barsFrom(payload);
    if (bars.length < 100) throw new Error(`${symbol}: only ${bars.length} usable bars`);
    const beforeCfg: QuoteConfig = {
      ...LEGACY_CFG,
      maxHalfSpreadBps: Number.POSITIVE_INFINITY,
      dailyVol: LEGACY_VOL[symbol] ?? DAILY_VOL[symbol],
    };
    data.set(symbol, buildData(bars, symbol, UNCAPPED));
    before.set(symbol, buildData(bars, symbol, beforeCfg));
    console.log(`  ${symbol}: ${bars.length} bars`);
  }

  // The proposed table uses the constants that are checked in, not the live Yahoo sample.
  console.log(
    `\ncalibration: stalenessZ = ${DEFAULT_CONFIG.stalenessZ}, closed drift = ` +
      `${DEFAULT_CONFIG.closedDayWeight} day/calendar day + ${DEFAULT_CONFIG.closedFloorDays} day floor`,
  );
  console.log(
    `half-spread capped at ${DEFAULT_CONFIG.maxHalfSpreadBps} bps for the 'would pause' column; ` +
      "hit rate uses the uncapped model",
  );
  printTable(`BEFORE (${LEGACY_CFG.stalenessZ} z, ${LEGACY_CFG.closedFloorDays}-day floor, old vols)`, before);
  printTable(
    `AFTER (${DEFAULT_CONFIG.stalenessZ} z, ${DEFAULT_CONFIG.closedFloorDays}-day floor, measured vols)`,
    data,
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`backtest failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  },
);
