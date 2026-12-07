/**
 * Cash-market reference prices for the underlying stocks.
 * - Pyth Hermes (preferred; needs PYTH_API_KEY since the Aug 2026 Pyth Core upgrade).
 * - Yahoo Finance chart endpoint (unofficial, no key) as a clearly-labelled fallback.
 * Pyth's feed metadata (incl. market-hours schedule) is still public and is always used.
 */
import { env } from "../config.js";
import { parseSchedule, type Schedule } from "./schedule.js";

export const SYMBOLS = ["AAPL", "NVDA", "TSLA", "SPY", "QQQ", "MSFT", "GOOGL", "AMZN"] as const;
export type Symbol = (typeof SYMBOLS)[number];

export interface FeedMeta {
  symbol: Symbol;
  pythId: string;
  pythSymbol: string;
  description: string;
  schedule: Schedule;
}

export interface Reference {
  symbol: Symbol;
  price: number;
  confidence: number | null;
  publishTime: number; // unix seconds
  ageSec: number;
  source: "pyth" | "yahoo-unofficial";
  previousClose: number | null;
}

const metaCache = new Map<Symbol, FeedMeta>();
const refCache = new Map<Symbol, { at: number; ref: Reference }>();
const REF_TTL_MS = 10_000;

export async function getFeedMeta(symbol: Symbol): Promise<FeedMeta> {
  const hit = metaCache.get(symbol);
  if (hit) return hit;
  const url = `${env.PYTH_HERMES_URL}/v2/price_feeds?query=${symbol}&asset_type=equity`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pyth metadata ${res.status}`);
  const feeds = (await res.json()) as { id: string; attributes: Record<string, string> }[];
  const f = feeds.find((x) => x.attributes.symbol === `Equity.US.${symbol}/USD`);
  if (!f) throw new Error(`no Pyth equity feed for ${symbol}`);
  const meta: FeedMeta = {
    symbol,
    pythId: f.id,
    pythSymbol: f.attributes.symbol!,
    description: f.attributes.description ?? symbol,
    schedule: parseSchedule(f.attributes.schedule!),
  };
  metaCache.set(symbol, meta);
  return meta;
}

async function fromPyth(symbol: Symbol): Promise<Reference> {
  const meta = await getFeedMeta(symbol);
  const res = await fetch(
    `${env.PYTH_HERMES_URL}/v2/updates/price/latest?ids[]=${meta.pythId}&parsed=true`,
    { headers: { Authorization: `Bearer ${env.PYTH_API_KEY}` } },
  );
  if (!res.ok) throw new Error(`pyth price ${res.status}`);
  const body = (await res.json()) as {
    parsed: { price: { price: string; conf: string; expo: number; publish_time: number } }[];
  };
  const p = body.parsed[0]!.price;
  const scale = 10 ** p.expo;
  return {
    symbol,
    price: Number(p.price) * scale,
    confidence: Number(p.conf) * scale,
    publishTime: p.publish_time,
    ageSec: Math.max(0, Math.floor(Date.now() / 1000) - p.publish_time),
    source: "pyth",
    // Pyth latest has no previous close; borrow it so the split/unit rail keeps working.
    previousClose: await fromYahoo(symbol).then((y) => y.previousClose).catch(() => null),
  };
}

async function fromYahoo(symbol: Symbol): Promise<Reference> {
  // includePrePost: the last trade of pre-market (from 4:00) and after-hours (to 20:00), not only the regular session.
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1m&range=1d&includePrePost=true`, {
    headers: { "User-Agent": "Mozilla/5.0 (ClosedBell desk)" },
  });
  if (!res.ok) throw new Error(`yahoo ${res.status}`);
  const body = (await res.json()) as {
    chart: {
      result: {
        meta: { regularMarketPrice: number; regularMarketTime: number; previousClose?: number; chartPreviousClose?: number };
        timestamp?: number[];
        indicators?: { quote?: { close?: (number | null)[] }[] };
      }[];
    };
  };
  const r = body.chart.result[0]!;
  const m = r.meta;
  const last = lastBar(r.timestamp ?? [], r.indicators?.quote?.[0]?.close ?? []);
  const [price, time] = last && last.t > m.regularMarketTime ? [last.p, last.t] : [m.regularMarketPrice, m.regularMarketTime];
  return {
    symbol,
    price,
    confidence: null,
    publishTime: time,
    ageSec: Math.max(0, Math.floor(Date.now() / 1000) - time),
    source: "yahoo-unofficial",
    previousClose: m.previousClose ?? m.chartPreviousClose ?? null,
  };
}

/** The latest 1-minute bar with a price. A bar is stamped at its start, so its close printed up to a minute later. */
export function lastBar(ts: number[], close: (number | null)[]): { t: number; p: number } | null {
  for (let i = ts.length - 1; i >= 0; i--) {
    const p = close[i];
    if (p != null && Number.isFinite(p) && p > 0) return { t: ts[i]! + 59, p };
  }
  return null;
}

/** Set when Pyth says the plan isn't entitled to equity feeds, so we stop retrying every call. */
let pythEquityEntitled = false;
export const referenceStatus = () => ({ pythConfigured: Boolean(env.PYTH_API_KEY), pythEquityEntitled });

/**
 * Pyth is used only if every symbol is entitled. Probed once, before any price is served, so a
 * process never marks some stocks on Pyth and others on Yahoo (their after-hours prices differ,
 * which made the book jump at startup).
 */
let pythProbe: Promise<boolean> | null = null;
function usePyth(): Promise<boolean> {
  if (!env.PYTH_API_KEY) return Promise.resolve(false);
  pythProbe ??= Promise.all(SYMBOLS.map((s) => fromPyth(s).then(() => true, () => false)))
    .then((ok) => ok.every(Boolean))
    .then((all) => {
      pythEquityEntitled = all;
      return all;
    });
  return pythProbe;
}

export async function getReference(symbol: Symbol): Promise<Reference> {
  const hit = refCache.get(symbol);
  if (hit && Date.now() - hit.at < REF_TTL_MS) {
    return { ...hit.ref, ageSec: Math.max(0, Math.floor(Date.now() / 1000) - hit.ref.publishTime) };
  }
  let ref: Reference;
  if ((await usePyth()) && pythEquityEntitled) {
    try {
      ref = await fromPyth(symbol);
    } catch (err) {
      if (err instanceof Error && err.message === "pyth price 403") pythEquityEntitled = false;
      ref = await fromYahoo(symbol);
    }
  } else {
    ref = await fromYahoo(symbol);
  }
  refCache.set(symbol, { at: Date.now(), ref });
  return ref;
}

export interface PricePoint { t: number; p: number }
const historyCache = new Map<Symbol, { at: number; points: PricePoint[] }>();

/** Prices (15-minute bars, pre-market through after-hours) for the last few sessions; gaps between them are closures. */
export async function priceHistory(symbol: Symbol): Promise<PricePoint[]> {
  const hit = historyCache.get(symbol);
  if (hit && Date.now() - hit.at < 60_000) return hit.points;
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=15m&range=5d&includePrePost=true`, {
    headers: { "User-Agent": "Mozilla/5.0 (ClosedBell desk)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`yahoo ${res.status}`);
  const body = (await res.json()) as { chart: { result: { timestamp?: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } };
  const r = body.chart.result[0]!;
  const close = r.indicators.quote[0]?.close ?? [];
  const points = (r.timestamp ?? []).map((t, i) => ({ t: t * 1000, p: close[i] ?? NaN })).filter((x) => Number.isFinite(x.p));
  historyCache.set(symbol, { at: Date.now(), points });
  return points;
}
