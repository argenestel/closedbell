import { createHash, randomUUID } from "node:crypto";
import { balancesOf } from "../chain/balances.js";
import { deskKey, env, networkConfig } from "../config.js";
import { corporateState } from "../desk/corporate.js";
import { unitAnomaly } from "../desk/policy.js";
import { parseKey } from "../hedera/client.js";
import { sessionReport } from "../market/clocks.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { analystEventRisk, analystPause } from "./analyst.js";
import { dailyRiskLimits } from "./pnl.js";
import { targetMultiplier } from "./position-agent.js";
import { DEFAULT_CONFIG, quote, type MarketState, type Quote, type TakerSide } from "./quote.js";

export interface Book {
  source: "simulated" | "onchain";
  cashUsd: number;
  tokens: Record<string, number>;
  dailyPnlUsd: number;
  dailyLossLimitUsd: number;
}

export interface MarkedBook {
  book: Book;
  bookValueUsd: number;
  prices: Record<string, number>;
  markets: Record<string, MarketState>;
}

export async function marketState(symbol: Symbol, now = new Date()): Promise<MarketState> {
  const r = await sessionReport(symbol, true, now);
  const corp = corporateState(symbol, now);
  const anomaly = unitAnomaly({
    symbol,
    now: now.toISOString(),
    cashOpen: r.cashOpen,
    referenceFresh: r.referenceFresh,
    referencePrice: r.reference.price,
    referenceAgeSec: r.reference.ageSec,
    referenceSource: r.reference.source,
    previousClose: r.reference.previousClose,
    sharesPerToken: corp.sharesPerToken,
    depth: [],
    nextCashOpen: null,
    pendingCorporateAction: corp.pending,
  });
  return {
    symbol,
    now,
    referencePrice: r.reference.price,
    referenceTime: new Date(r.reference.publishTime * 1000),
    sharesPerToken: corp.sharesPerToken,
    cashOpen: r.cashOpen,
    venueOpen: r.venue.open,
    nextOpen: r.nextCashChange?.opens ? new Date(r.nextCashChange.at) : null,
    unitAnomaly: anomaly,
    eventRisk: analystEventRisk(symbol, now),
  };
}

let simulated: Pick<Book, "cashUsd" | "tokens"> | undefined;

function simulatedHoldings(prices: Record<string, number>) {
  if (!simulated) {
    const total = Number(process.env.DEALER_SIM_BOOK_USD ?? 1000);
    if (!Number.isFinite(total) || total <= 0) throw new Error("Invalid simulated book size");
    const tokens = Object.fromEntries(SYMBOLS.map(s => [s, total / (2 * SYMBOLS.length) / prices[s]]));
    simulated = { cashUsd: total / 2, tokens };
  }
  return { cashUsd: simulated.cashUsd, tokens: { ...simulated.tokens } };
}

/** Value all holdings from one balance read and one session report per underlying. */
export async function markedBook({ fresh = false, now = new Date() }: { fresh?: boolean; now?: Date } = {}): Promise<MarkedBook> {
  const cfg = networkConfig();
  if (cfg && cfg.network !== env.HEDERA_NETWORK) throw new Error(`Dealer config is for ${cfg.network} but HEDERA_NETWORK is ${env.HEDERA_NETWORK}`);
  const [balances, states] = await Promise.all([
    cfg ? balancesOf(cfg.vault, { fresh }) : null,
    Promise.all(SYMBOLS.map(symbol => marketState(symbol, now))),
  ]);
  const markets = Object.fromEntries(states.map(m => [m.symbol, m]));
  const prices = Object.fromEntries(states.map(m => {
    const fair = m.referencePrice * m.sharesPerToken;
    if (!Number.isFinite(fair) || fair <= 0 || !Number.isFinite(m.referenceTime.getTime())) {
      throw new Error(`Invalid reference for ${m.symbol}`);
    }
    return [m.symbol, fair];
  }));
  const holdings = balances ? { cashUsd: balances.usd, tokens: balances.stocks } : simulatedHoldings(prices);
  let bookValueUsd = holdings.cashUsd;
  for (const [symbol, amount] of Object.entries(holdings.tokens)) {
    if (!(symbol in prices)) throw new Error(`Missing fair value for ${symbol}`);
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`Invalid ${symbol} balance`);
    bookValueUsd += amount * prices[symbol];
  }
  if (!Number.isFinite(bookValueUsd) || !(holdings.cashUsd >= 0)) throw new Error("Invalid vault value");
  const limits = balances ? dailyRiskLimits(bookValueUsd) : { dailyPnlUsd: 0, dailyLossLimitUsd: bookValueUsd * 0.02 };
  const book: Book = { source: balances ? "onchain" : "simulated", ...holdings, ...limits };
  return { book, bookValueUsd, markets, prices };
}

export async function currentBook(): Promise<Book> {
  return (await markedBook()).book;
}

/** Both the RFQ and the risk/status views apply the rails to the same marked inventory. */
/** What the vault aims to hold of a stock: half the book spread across the stocks, times the position agent's stance. */
export const targetUsdFor = (bookValueUsd: number, symbol: Symbol) => (bookValueUsd / (2 * SYMBOLS.length)) * targetMultiplier(symbol);

function bookQuote(ctx: MarkedBook, symbol: Symbol, side: TakerSide, sizeUsd: number): Quote {
  const { book, bookValueUsd } = ctx;
  const paused = analystPause(symbol, ctx.markets[symbol].now);
  if (paused) return { ok: false, symbol, mode: "paused", reasons: [paused] };
  const tokens = book.tokens[symbol] ?? 0;
  // The concentration rail applies only when the vault takes on more of this stock.
  const config = side === "buy" ? { ...DEFAULT_CONFIG, maxInventoryShare: 1 } : DEFAULT_CONFIG;
  const q = quote(ctx.markets[symbol], {
    tokens, cashUsd: book.cashUsd, bookValueUsd,
    dailyPnlUsd: book.dailyPnlUsd, dailyLossLimitUsd: book.dailyLossLimitUsd,
    // Lean toward the position agent's target: while the issuer is closed, quotes are the only way to get there.
    targetUsd: targetUsdFor(bookValueUsd, symbol),
  }, { side, sizeUsd }, config);
  if (!q.ok) return q;
  // Check the actual quantity at the quoted price as well as quote()'s fair-value sizing check.
  if (side === "buy" && q.tokens > tokens) {
    return { ok: false, symbol, mode: "refused", reasons: ["insufficient stock for the quoted quantity"] };
  }
  if (side === "sell" && (tokens + q.tokens) * ctx.prices[symbol] > bookValueUsd * DEFAULT_CONFIG.maxInventoryShare) {
    return { ok: false, symbol, mode: "refused", reasons: [`buying this would put more than 40% of the book in ${symbol}`] };
  }
  return q;
}

export interface SymbolRiskState {
  symbol: Symbol;
  mode: "quoting" | "widened" | "paused";
  reason: string;
  blockedSides: TakerSide[];
}

export function symbolRiskState(ctx: MarkedBook, symbol: Symbol): SymbolRiskState {
  // Use the smallest cent-denominated RFQ so the state describes side availability,
  // independently of size or inventory consumed by the indicative $100 clip.
  const bid = bookQuote(ctx, symbol, "sell", 0.01);
  const ask = bookQuote(ctx, symbol, "buy", 0.01);
  const blockedSides: TakerSide[] = [];
  if (!bid.ok) blockedSides.push("sell");
  if (!ask.ok) blockedSides.push("buy");
  const allowed = bid.ok ? bid : ask.ok ? ask : null;
  if (!allowed) {
    const reasons = [...new Set([...bid.reasons, ...ask.reasons])];
    return { symbol, mode: "paused", reason: reasons.join(" / "), blockedSides };
  }

  const reasons = [];
  if (!bid.ok) reasons.push(...bid.reasons);
  if (!ask.ok) reasons.push(...ask.reasons);
  const widened = allowed.components.eventBps > 0 || allowed.components.stalenessBps > 0;
  if (widened) reasons.push(...allowed.reasons.filter(r => !r.includes("prices lean")));
  return { symbol, mode: widened ? "widened" : "quoting", reason: reasons.join(" / ") || "regular session", blockedSides };
}

export type SignedQuote = Quote & { quoteId?: string; signature?: string | null; bookSource: Book["source"] };
const issued = new Map<string, { q: Extract<Quote, { ok: true }>; at: number }>();

export async function liveQuote(symbol: Symbol, side: TakerSide, sizeUsd: number): Promise<SignedQuote> {
  const ctx = await markedBook();
  const q = bookQuote(ctx, symbol, side, sizeUsd);
  const bookSource = ctx.book.source;
  if (!q.ok) return { ...q, bookSource };

  const quoteId = randomUUID();
  let signature: string | null = null;
  const key = deskKey();
  if (key) {
    const digest = createHash("sha256").update(JSON.stringify({ quoteId, ...q })).digest();
    signature = Buffer.from(parseKey(key).sign(digest)).toString("hex");
  }
  issued.set(quoteId, { q, at: Date.now() });
  for (const [id, v] of issued) if (Date.now() - v.at > 10 * 60_000) issued.delete(id);
  return { ...q, quoteId, signature, bookSource };
}

export function issuedQuote(id: string) {
  return issued.get(id)?.q ?? null;
}

/** Indicative prices use one balance/price set and do not issue executable quote IDs. */
export async function deskStatus() {
  const ctx = await markedBook();
  const { book, bookValueUsd } = ctx;
  const symbols = SYMBOLS.map(symbol => {
    // The largest order each side can fill right now, so a nearly empty side still shows a price.
    const maxBuyUsd = Math.floor((book.tokens[symbol] ?? 0) * ctx.prices[symbol] * 100) / 100;
    const maxSellUsd = Math.floor(book.cashUsd * 100) / 100;
    const bid = bookQuote(ctx, symbol, "sell", Math.max(1, Math.min(100, maxSellUsd)));
    const ask = bookQuote(ctx, symbol, "buy", Math.max(1, Math.min(100, maxBuyUsd)));
    const state = symbolRiskState(ctx, symbol);
    const indicative = ask.ok ? ask : bid.ok ? bid : ask;
    return {
      symbol, mode: indicative.mode, riskMode: state.mode, blockedSides: state.blockedSides, reason: state.reason,
      bid: bid.ok ? bid.price : null, ask: ask.ok ? ask.price : null,
      fairValue: ctx.prices[symbol],
      halfSpreadBps: indicative.ok ? indicative.components.halfSpreadBps : null,
      reasons: [...new Set([...ask.reasons, ...bid.reasons])],
      inventoryTokens: book.tokens[symbol] ?? 0,
      inventoryValueUsd: (book.tokens[symbol] ?? 0) * ctx.prices[symbol],
      targetUsd: targetUsdFor(bookValueUsd, symbol),
      maxBuyUsd, maxSellUsd,
    };
  });
  return { bookSource: book.source, bookValueUsd, cashUsd: book.cashUsd, dailyPnlUsd: book.dailyPnlUsd, dailyLossLimitUsd: book.dailyLossLimitUsd, symbols };
}
