/**
 * Live dealer: turns the session engine + inventory into quotes, and keeps issued quotes so a fill
 * can only happen at a price the desk actually signed.
 *
 * Inventory comes from a provider. Until the desk holds real or testnet tokens, a clearly-labelled
 * simulated book is used (DEALER_SIM_BOOK_USD, default $1,000 split half cash, half across symbols).
 */
import { PrivateKey } from "@hashgraph/sdk";
import { createHash, randomUUID } from "node:crypto";
import { env } from "../config.js";
import { sessionReport } from "../market/clocks.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { corporateState } from "../desk/corporate.js";
import { unitAnomaly } from "../desk/policy.js";
import { quote, type InventoryState, type MarketState, type Quote, type TakerSide } from "./quote.js";

export interface Book {
  source: "simulated" | "testnet" | "mainnet";
  cashUsd: number;
  tokens: Record<string, number>;
  dailyPnlUsd: number;
  dailyLossLimitUsd: number;
}

const SIM_BOOK_USD = Number(process.env.DEALER_SIM_BOOK_USD ?? 1000);
let simBook: Book | null = null;

/** Simulated book seeded at current prices: half cash, half split across the quoted symbols. */
async function simulatedBook(): Promise<Book> {
  if (simBook) return simBook;
  const tokens: Record<string, number> = {};
  const perSymbol = SIM_BOOK_USD / 2 / SYMBOLS.length;
  for (const s of SYMBOLS) {
    const r = await sessionReport(s);
    tokens[s] = perSymbol / r.reference.price;
  }
  simBook = { source: "simulated", cashUsd: SIM_BOOK_USD / 2, tokens, dailyPnlUsd: 0, dailyLossLimitUsd: SIM_BOOK_USD * 0.02 };
  return simBook;
}

export async function currentBook(): Promise<Book> {
  // TODO: read testnet/mainnet HTS balances of the desk account once inventory is funded.
  return simulatedBook();
}

async function marketState(symbol: Symbol, now = new Date()): Promise<{ m: MarketState; ref: Awaited<ReturnType<typeof sessionReport>>["reference"] }> {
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
    ref: r.reference,
    m: {
      symbol,
      now,
      referencePrice: r.reference.price,
      referenceTime: new Date(r.reference.publishTime * 1000),
      sharesPerToken: corp.sharesPerToken,
      cashOpen: r.cashOpen,
      nextOpen: r.nextCashChange?.opens ? new Date(r.nextCashChange.at) : null,
      unitAnomaly: anomaly,
    },
  };
}

function bookValue(book: Book, prices: Record<string, number>): number {
  return book.cashUsd + Object.entries(book.tokens).reduce((a, [s, n]) => a + n * (prices[s] ?? 0), 0);
}

export type SignedQuote = Quote & { quoteId?: string; signature?: string | null; bookSource: Book["source"] };

const issued = new Map<string, { q: Extract<Quote, { ok: true }>; at: number }>();

export async function liveQuote(symbol: Symbol, side: TakerSide, sizeUsd: number): Promise<SignedQuote> {
  const book = await currentBook();
  const { m } = await marketState(symbol);
  const prices: Record<string, number> = { [symbol]: m.referencePrice * m.sharesPerToken };
  for (const s of SYMBOLS) if (!prices[s]) prices[s] = (await sessionReport(s)).reference.price;

  const inv: InventoryState = {
    tokens: book.tokens[symbol] ?? 0,
    cashUsd: book.cashUsd,
    bookValueUsd: bookValue(book, prices),
    dailyPnlUsd: book.dailyPnlUsd,
    dailyLossLimitUsd: book.dailyLossLimitUsd,
    targetUsd: bookValue(book, prices) / 2 / SYMBOLS.length, // half the book in tokens, split evenly
  };
  const q = quote(m, inv, { side, sizeUsd });
  if (!q.ok) return { ...q, bookSource: book.source };

  const quoteId = randomUUID();
  issued.set(quoteId, { q, at: Date.now() });
  for (const [id, v] of issued) if (Date.now() - v.at > 10 * 60_000) issued.delete(id);

  let signature: string | null = null;
  if (env.DESK_PRIVATE_KEY) {
    const digest = createHash("sha256").update(JSON.stringify({ quoteId, ...q })).digest();
    signature = Buffer.from(PrivateKey.fromStringECDSA(env.DESK_PRIVATE_KEY).sign(digest)).toString("hex");
  }
  return { ...q, quoteId, signature, bookSource: book.source };
}

export function issuedQuote(id: string) {
  return issued.get(id)?.q ?? null;
}

/** Desk status: per-symbol two-sided indicative quotes for a standard $100 clip. */
export async function deskStatus() {
  const book = await currentBook();
  const rows = await Promise.all(
    SYMBOLS.map(async (s) => {
      const [b, a] = await Promise.all([liveQuote(s, "sell", 100), liveQuote(s, "buy", 100)]);
      return {
        symbol: s,
        mode: a.ok ? a.mode : a.mode,
        bid: b.ok ? b.price : null,
        ask: a.ok ? a.price : null,
        fairValue: a.ok ? a.fairValue : b.ok ? b.fairValue : null,
        halfSpreadBps: a.ok ? a.components.halfSpreadBps : null,
        reasons: a.ok ? a.reasons : a.reasons,
        inventoryTokens: book.tokens[s] ?? 0,
      };
    }),
  );
  return { bookSource: book.source, cashUsd: book.cashUsd, dailyPnlUsd: book.dailyPnlUsd, dailyLossLimitUsd: book.dailyLossLimitUsd, symbols: rows };
}
