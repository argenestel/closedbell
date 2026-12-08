/**
 * The desk grades itself at every open. While the exchange is closed it keeps a note of what it is carrying
 * into the open for each stock: the last real price, the half-spread it quotes, the uncertainty band it
 * posts on-chain, the position agent's stance, how much it actually holds against normal, and the analyst's
 * risk rating. When the first live price after the open arrives, the gap is known and each decision gets a
 * grade:
 *   spread   did the after-hours half-spread cover the gap?
 *   band     how many bands away did it open? (within 2 is what a lender relies on)
 *   holding  what holding more or less than normal made or saved, against holding normal
 *   analyst  a high rating before a big move is a call; a low rating before a big move is a miss
 * Each open's card goes to HCS, and the position agent reads the last one for every stock before deciding.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { publish } from "../base/notes.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { analystSummary } from "./analyst.js";
import { deskStatus, markedBook } from "./desk.js";
import { openReached } from "./open-orders.js";
import { stanceOf, type Stance } from "./position-agent.js";
import { DAILY_VOL, driftDays, type MarketState } from "./quote.js";

export type Risk = "none" | "low" | "elevated" | "high";

/** What the desk carried into the open for one stock. */
export interface Carry {
  symbol: Symbol;
  forOpen: string;
  closePrice: number;
  halfSpreadBps: number | null;
  /** One standard deviation of drift since the last print, without event risk. */
  bandBps: number;
  stance: Stance;
  heldTokens: number;
  normalTokens: number;
  analystRisk: Risk;
  at: string;
}

export type AnalystCall = "called it" | "cautious, quiet open" | "missed" | "right, quiet open";

export interface Grade {
  symbol: Symbol;
  closePrice: number;
  openPrice: number;
  gapPct: number;
  halfSpreadPct: number | null;
  spreadCovered: boolean | null;
  bandPct: number;
  bands: number;
  stance: Stance;
  heldTokens: number;
  normalTokens: number;
  /** (held − normal) × (open − close): positive means the holding choice made or saved money. */
  holdingEffectUsd: number;
  analystRisk: Risk;
  analystCall: AnalystCall;
}

export interface Card {
  open: string;
  gradedAt: string;
  grades: Grade[];
  summary: ReturnType<typeof summarize>;
  hcsTxId?: string | null;
}

const r = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d + 0; // + 0 turns -0 into 0

// ---- pure rules ----

export function grade(c: Carry, openPrice: number): Grade {
  const gap = openPrice / c.closePrice - 1;
  const gapBps = Math.abs(gap) * 10_000;
  const bands = c.bandBps > 0 ? gapBps / c.bandBps : 0;
  const worried = c.analystRisk === "elevated" || c.analystRisk === "high";
  const analystCall: AnalystCall = worried ? (bands >= 1 ? "called it" : "cautious, quiet open") : bands >= 1.5 ? "missed" : "right, quiet open";
  return {
    symbol: c.symbol,
    closePrice: c.closePrice,
    openPrice: r(openPrice, 4),
    gapPct: r(gap * 100, 3),
    halfSpreadPct: c.halfSpreadBps == null ? null : r(c.halfSpreadBps / 100, 3),
    spreadCovered: c.halfSpreadBps == null ? null : gapBps <= c.halfSpreadBps,
    bandPct: r(c.bandBps / 100, 3),
    bands: r(bands, 2),
    stance: c.stance,
    heldTokens: r(c.heldTokens, 6),
    normalTokens: r(c.normalTokens, 6),
    holdingEffectUsd: r((c.heldTokens - c.normalTokens) * (openPrice - c.closePrice), 2),
    analystRisk: c.analystRisk,
    analystCall,
  };
}

export function summarize(grades: Grade[]) {
  const quoted = grades.filter((g) => g.spreadCovered !== null);
  return {
    stocks: grades.length,
    spreadCovered: quoted.filter((g) => g.spreadCovered).length,
    spreadQuoted: quoted.length,
    withinTwoBands: grades.filter((g) => g.bands <= 2).length,
    holdingEffectUsd: r(grades.reduce((s, g) => s + g.holdingEffectUsd, 0), 2),
    analystCalled: grades.filter((g) => g.analystCall === "called it").length,
    analystMissed: grades.filter((g) => g.analystCall === "missed").length,
    biggestGap: grades.length ? grades.reduce((a, b) => (Math.abs(b.gapPct) > Math.abs(a.gapPct) ? b : a)).symbol : null,
  };
}

/** One line per stock for the position agent: how its last closure call played out. */
export function lessonFor(g: Grade): string {
  const held = g.normalTokens > 0 ? Math.round((g.heldTokens / g.normalTokens) * 100) : 0;
  const effect = g.holdingEffectUsd === 0 ? "no difference" : `${g.holdingEffectUsd > 0 ? "made or saved" : "cost"} $${Math.abs(g.holdingEffectUsd).toFixed(2)} against an even split`;
  return `stance ${g.stance}, held ${held}% of an even split, opened ${g.gapPct >= 0 ? "+" : ""}${g.gapPct.toFixed(2)}% (${g.bands.toFixed(1)} bands): ${effect}`;
}

// ---- state ----

interface State { carry: Partial<Record<Symbol, Carry>>; pending: Record<string, Grade[]>; cards: Card[] }
const FILE = resolve(import.meta.dirname, "../../data/report-card.json");
let state: State = load();

function load(): State {
  try { return { carry: {}, pending: {}, cards: [], ...(JSON.parse(readFileSync(FILE, "utf8")) as Partial<State>) }; } catch { return { carry: {}, pending: {}, cards: [] }; }
}
function save() {
  if (process.env.NODE_TEST_CONTEXT) return;
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(state));
}

export function lastGrade(symbol: Symbol): Grade | null {
  for (const c of state.cards) {
    const g = c.grades.find((x) => x.symbol === symbol);
    if (g) return g;
  }
  return null;
}

async function finish(open: string, now: Date) {
  const grades = state.pending[open] ?? [];
  delete state.pending[open];
  if (!grades.length) return;
  const card: Card = { open, gradedAt: now.toISOString(), grades, summary: summarize(grades) };
  const compact = grades.map((g) => [g.symbol, g.gapPct, g.spreadCovered === null ? null : g.spreadCovered ? 1 : 0, g.bands, g.stance, g.holdingEffectUsd, g.analystCall]);
  const res = await publish("report-card", { action: "report-card", open, summary: card.summary, grades: compact }).catch(() => null);
  card.hcsTxId = res?.txId ?? null;
  state.cards = [card, ...state.cards].slice(0, 30);
  save();
  console.log(`report card for ${open}: spread covered ${card.summary.spreadCovered}/${card.summary.spreadQuoted}, within two bands ${card.summary.withinTwoBands}/${card.summary.stocks}, holding effect $${card.summary.holdingEffectUsd}`);
}

export async function tickReportCard(now = new Date()): Promise<void> {
  const [ctx, status] = await Promise.all([markedBook({ now }), deskStatus()]);
  const views = new Map(analystSummary(now).views.map((v) => [v.symbol, v]));
  const normalUsd = ctx.bookValueUsd / (2 * SYMBOLS.length);
  for (const symbol of SYMBOLS) {
    const m: MarketState = ctx.markets[symbol];
    const price = ctx.prices[symbol]!;
    const prev = state.carry[symbol];
    if (!m.cashOpen && m.nextOpen) {
      const row = status.symbols.find((s) => s.symbol === symbol);
      const v = views.get(symbol);
      state.carry[symbol] = {
        symbol,
        forOpen: m.nextOpen.toISOString(),
        closePrice: r(price, 4),
        // The desk pauses just before the open; keep the last spread it actually quoted.
        halfSpreadBps: row?.halfSpreadBps ?? (prev?.forOpen === m.nextOpen.toISOString() ? prev.halfSpreadBps : null),
        bandBps: Math.round((DAILY_VOL[symbol] ?? 0.025) * Math.sqrt(driftDays(m)) * 10_000),
        stance: stanceOf(symbol),
        heldTokens: ctx.book.tokens[symbol] ?? 0,
        normalTokens: price > 0 ? normalUsd / price : 0,
        analystRisk: (v && "live" in v && v.live ? v.risk : "none") as Risk,
        at: now.toISOString(),
      };
      continue;
    }
    if (prev && openReached(m, prev.forOpen)) {
      (state.pending[prev.forOpen] ??= []).push(grade(prev, price));
      delete state.carry[symbol];
    }
  }
  for (const open of Object.keys(state.pending)) {
    const waitingFor = SYMBOLS.filter((s) => state.carry[s]?.forOpen === open);
    if (!waitingFor.length || now.getTime() - Date.parse(open) > 30 * 60_000) await finish(open, now);
  }
  save();
}

let timer: NodeJS.Timeout | null = null;
export function startReportCard() {
  if (timer) return;
  const run = () => void tickReportCard().catch((e) => console.warn("report card:", e instanceof Error ? e.message : e));
  setTimeout(run, 30_000).unref();
  timer = setInterval(run, 60_000);
  timer.unref();
}

export function reportCardView() {
  return {
    carrying: SYMBOLS.map((s) => state.carry[s]).filter(Boolean) as Carry[],
    cards: state.cards.slice(0, 10),
  };
}
