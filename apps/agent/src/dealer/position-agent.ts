/**
 * Position agent: decides how much of each stock the desk will sell, as a share of the vault.
 *
 * The vault creates a stock token for every buy and takes it back on every sell, so it never runs out; what it
 * carries is exposure: if holders own $5,000 of NVDA and NVDA rises 2%, the vault owes $100 more. Every
 * POSITION_INTERVAL_MIN the agent reads the whole picture: the vault's size and cash, what holders own of each
 * stock, price, hours to the next open, typical daily move and the AI analyst's risk view, the last 24 hours of
 * trading in each stock (outside customers and the team's bots counted apart), and the vault's P&L split into
 * spread earned, gains and losses on what holders own, and costs. It answers with a limit per stock: the most
 * holders may own, as a share of the vault. Buys that would pass it are refused, and quotes lean toward
 * selling back as holders near it.
 *
 * Guardrails (code, not prompt):
 *   - at least MIN_PCT per stock, so a stock is never shut to buyers by a limit alone;
 *   - at most MAX_PCT of the vault in one stock and TOTAL_MAX_PCT across all of them;
 *   - a stock the analyst rates high or has paused is capped at RISKY_MAX_PCT;
 *   - more than EVEN_PCT only while the exchange is open and the analyst sees little or no risk;
 *   - once half the daily loss limit is used, no target may go up;
 *   - cutting a target applies at once; raising one by more than POSITION_AUTO_USD waits for a person's
 *     approval, and raises stop at POSITION_DAILY_USD a day;
 *   - malformed answers and unknown symbols are dropped (the target stays as it was);
 *   - every decision, approval and execution is published to the HCS decision topic.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { env, networkConfig } from "../config.js";
import { publish } from "../base/notes.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { analystSummary, callModel, providers } from "./analyst.js";
import { dailyRiskLimits, fillsSince, pnlSummary, recordPnlCost } from "./pnl.js";
import { DAILY_VOL, type MarketState } from "./quote.js";
import { lastGrade, lessonFor } from "./report-card.js";
import type { MarkedBook } from "./desk.js";

/** A plain-words label for a target, for the app and the report card. */
export type Stance = "flat" | "light" | "normal" | "heavy";
/** Half the vault split evenly across the stocks: where a stock starts before the agent's first call, and the report card's yardstick. */
export const EVEN_PCT = 100 / (2 * SYMBOLS.length);
export const MAX_PCT = 12.5;
export const TOTAL_MAX_PCT = 60;
export const RISKY_MAX_PCT = 3;
/** The lowest limit the agent can set: enough for a run of typical trades. A paused stock is closed by the pause. */
export const MIN_PCT = 2;
const LEGACY_MULT: Record<Stance, number> = { flat: 0, light: 0.5, normal: 1, heavy: 1.5 };

export const stanceFor = (pct: number): Stance => (pct <= 0 ? "flat" : pct < EVEN_PCT * 0.75 ? "light" : pct <= EVEN_PCT * 1.25 ? "normal" : "heavy");

export interface TargetDecision {
  symbol: Symbol; pct: number; previousPct: number; stance: Stance; previous: Stance;
  /** How much this raised the target in dollars when it was applied (0 for a cut). */
  addedUsd: number;
  reason: string; at: string; model: string; hcsTxId?: string | null;
}
export interface Approval {
  id: string; symbol: Symbol; side: "mint" | "redeem"; tokens: number; usd: number; reason: string;
  fromPct?: number; toPct?: number; model?: string;
  createdAt: string; status: "pending" | "approved" | "rejected" | "used" | "expired"; decidedAt?: string;
}
export interface Execution { at: string; symbol: Symbol; side: "mint" | "redeem"; tokens: number; usd: number; txId: string; txUrl: string; reason: string; approvalId?: string }
export interface PositionRun { at: string; ok: boolean; model: string; latencyMs: number; error?: string; changes: number }

interface State {
  stances: Partial<Record<Symbol, TargetDecision>>;
  approvals: Approval[];
  executions: Execution[];
  runs: PositionRun[];
}

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/position-agent.json");
let state: State = load();
function load(): State {
  try {
    if (existsSync(DATA)) {
      const d = JSON.parse(readFileSync(DATA, "utf8")) as Partial<State>;
      const stances: State["stances"] = {};
      for (const [k, v] of Object.entries(d.stances ?? {})) {
        if (!v) continue;
        // Decisions saved as a stance (flat/light/normal/heavy) before targets became a share of the vault.
        const pct = typeof v.pct === "number" ? v.pct : EVEN_PCT * (LEGACY_MULT[v.stance] ?? 1);
        const previousPct = typeof v.previousPct === "number" ? v.previousPct : EVEN_PCT * (LEGACY_MULT[v.previous] ?? 1);
        stances[k as Symbol] = { ...v, pct, previousPct, addedUsd: v.addedUsd ?? 0 };
      }
      // Requests to cut a holding no longer wait for anyone: cuts apply at once.
      const approvals = (d.approvals ?? []).map((a) => (a.status === "pending" && a.toPct === undefined ? { ...a, status: "expired" as const } : a));
      return { stances, approvals, executions: d.executions ?? [], runs: d.runs ?? [] };
    }
  } catch {}
  return { stances: {}, approvals: [], executions: [], runs: [] };
}
function save() {
  mkdirSync(dirname(DATA), { recursive: true });
  const tmp = `${DATA}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 1));
  renameSync(tmp, DATA);
}

export const pctOf = (symbol: Symbol): number => Math.max(MIN_PCT, state.stances[symbol]?.pct ?? EVEN_PCT);
export const stanceOf = (symbol: Symbol): Stance => stanceFor(pctOf(symbol));
/** The most holders may own of a stock, in dollars. */
export const targetUsdOf = (bookValueUsd: number, symbol: Symbol) => (bookValueUsd * pctOf(symbol)) / 100;

/* ---------------- decide ---------------- */

const SYSTEM = `You set the limits of a dealer that quotes tokenized US stocks around the clock. Its vault creates a
stock token for every buyer and takes it back from every seller, so it never runs out of stock; instead it
carries exposure: whatever holders own, the vault owes at the stock's price, so when a held stock RISES the
vault loses and when it falls the vault gains. The worst risk is the GAP: holders owning a lot while the
exchange is closed, when earnings or news can move the price before anyone can trade.
You choose, per stock, the most holders may own, as a percentage of the vault. A buy that would pass it is
refused, so too low a limit turns customers away, and the dealer earns the spread only on trades it does.
Weigh, per stock: how much trading it gets and which way (flow from the team's own bots is real trading but
it is the team's money, so weigh outside customers more), how much holders already own against the current
limit, the analyst's risk view, the typical daily move, hours until the next open, and how the vault's P&L
splits between spread earned and gains or losses on what holders own. If those losses run far ahead of the
spread, lower the limit on the stocks causing them.
Hard limits enforced in code: ${MIN_PCT}% to ${MAX_PCT}% per stock, ${TOTAL_MAX_PCT}% across all stocks, at most ${RISKY_MAX_PCT}% for a
stock the analyst rates high or paused, more than ${EVEN_PCT}% only while the exchange is open and risk is none
or low. Lowering applies at once (holders keep what they own; new buys wait until they're under it). Raising
by more than $${env.POSITION_AUTO_USD} waits for a person to approve. Don't churn: change a limit only when the evidence moved.
lastOpen, when present, is how your choice for the previous closure played out once the stock opened against an
even split. Learn from it, but one open is one sample.
Answer ONLY JSON: {"decisions":[{"symbol":"AAPL","pct":4,"reason":"one sentence naming the evidence"}]}
One entry per symbol. Do not invent news; use only what is given.`;

export interface TargetContext {
  symbol: Symbol;
  exchangeOpen: boolean;
  analystRisk: "none" | "low" | "elevated" | "high";
  analystPaused: boolean;
  lossUsedShare: number;
  currentPct: number;
}

/** The rules the model can't override. Returns the share of the vault to apply, or null to keep the current one. */
export function guardTarget(proposed: unknown, ctx: TargetContext): number | null {
  const n = typeof proposed === "string" && proposed.trim() !== "" ? Number(proposed) : proposed;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  let pct = Math.round(Math.min(MAX_PCT, Math.max(MIN_PCT, n)) * 4) / 4;
  if (ctx.analystRisk === "high" || ctx.analystPaused) pct = Math.min(pct, RISKY_MAX_PCT);
  if (!ctx.exchangeOpen || ctx.analystRisk === "elevated" || ctx.analystRisk === "high") pct = Math.min(pct, EVEN_PCT);
  if (ctx.lossUsedShare >= 0.5 && pct > ctx.currentPct) pct = ctx.currentPct;
  return pct;
}

/** Trading in each stock over the last 24 hours, outside customers and the team's bots apart. */
export function flowBySymbol(fills: { symbol: string; side: "buy" | "sell"; notionalUsd: number; spreadUsd: number; taker: string }[], bots: string[]) {
  const out: Record<string, { customerBuysUsd: number; customerSellsUsd: number; botBuysUsd: number; botSellsUsd: number; trades: number; spreadEarnedUsd: number }> = {};
  for (const f of fills) {
    const o = (out[f.symbol] ??= { customerBuysUsd: 0, customerSellsUsd: 0, botBuysUsd: 0, botSellsUsd: 0, trades: 0, spreadEarnedUsd: 0 });
    const who = bots.includes(f.taker) ? "bot" : "customer";
    o[`${who}${f.side === "buy" ? "Buys" : "Sells"}Usd`] += f.notionalUsd;
    o.trades++;
    o.spreadEarnedUsd += f.spreadUsd;
  }
  for (const o of Object.values(out)) for (const k of Object.keys(o) as (keyof typeof o)[]) o[k] = Math.round(o[k] * 100) / 100;
  return out;
}

async function announce(kind: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await publish("position", { action: kind, ...body }).catch(() => ({ offline: true, txId: null }) as const);
  if (res.offline || !res.txId) return null;
  return res.txId;
}

const day = (iso: string) => iso.slice(0, 10);
/** Dollars the agent's targets went up today: the daily limit counts raises, not cuts or restocks after trades. */
export const usedTodayUsd = (now = new Date()) =>
  Object.values(state.stances).filter((d) => d && day(d.at) === day(now.toISOString())).reduce((s, d) => s + (d?.addedUsd ?? 0), 0);

async function apply(symbol: Symbol, pct: number, reason: string, model: string, at: string, addedUsd: number) {
  const previousPct = pctOf(symbol);
  const d: TargetDecision = { symbol, pct, previousPct, stance: stanceFor(pct), previous: stanceFor(previousPct), addedUsd, reason, at, model };
  d.hcsTxId = await announce("target", { at, symbol, pct, previousPct, reason: reason.slice(0, 180), model: model.slice(0, 60) });
  state.stances[symbol] = d;
}

let running: Promise<PositionRun> | undefined;
export function runPositionAgent(ctx: MarkedBook, now = new Date()): Promise<PositionRun> {
  running ??= decide(ctx, now).finally(() => { running = undefined; });
  return running;
}

async function decide(ctx: MarkedBook, now: Date): Promise<PositionRun> {
  const t0 = Date.now();
  const run: PositionRun = { at: now.toISOString(), ok: false, model: env.LLM_MODEL, latencyMs: 0, changes: 0 };
  try {
    expireApprovals(now);
    const views = new Map(analystSummary(now).views.map((v) => [v.symbol, v]));
    const limits = dailyRiskLimits(ctx.bookValueUsd);
    const lossUsedShare = limits.dailyLossLimitUsd > 0 ? Math.max(0, -limits.dailyPnlUsd) / limits.dailyLossLimitUsd : 0;
    const bots = networkConfig()?.bots ?? [];
    const flow = flowBySymbol(fillsSince(new Date(now.getTime() - 24 * 3_600_000).toISOString()), bots);
    const pnl = pnlSummary();
    const rows = SYMBOLS.map((symbol) => {
      const m: MarketState | undefined = ctx.markets[symbol];
      const v = views.get(symbol);
      const value = (ctx.book.tokens[symbol] ?? 0) * (ctx.prices[symbol] ?? 0);
      return {
        symbol,
        price: ctx.prices[symbol] ?? null,
        exchangeOpen: m?.cashOpen ?? false,
        hoursToNextOpen: m?.nextOpen ? Math.round(((m.nextOpen.getTime() - now.getTime()) / 3_600_000) * 10) / 10 : null,
        typicalDailyMovePct: Math.round((DAILY_VOL[symbol] ?? 0.025) * 1000) / 10,
        holdersOwnUsd: Math.round(Math.max(0, -value)),
        currentLimitPct: pctOf(symbol),
        last24h: flow[symbol] ?? { trades: 0 },
        analyst: v && "live" in v && v.live ? { risk: v.risk, paused: v.pause, reason: v.reason } : { risk: "none", paused: false, reason: "no live view" },
        lastOpen: (() => { const g = lastGrade(symbol); return g ? lessonFor(g) : null; })(),
      };
    });
    const vault = {
      valueUsd: Math.round(ctx.bookValueUsd), cashUsd: Math.round(ctx.book.cashUsd),
      pnlSince: pnl.since, spreadEarnedUsd: Math.round(pnl.spreadEarnedUsd * 100) / 100,
      holdersExposureGainLossUsd: Math.round(pnl.inventoryPnlUsd * 100) / 100, costsUsd: Math.round(pnl.costsUsd * 100) / 100,
      todayPnlUsd: Math.round(limits.dailyPnlUsd * 100) / 100, dailyLossLimitUsedPct: Math.round(lossUsedShare * 100),
      raisesLeftTodayUsd: Math.max(0, Math.round(env.POSITION_DAILY_USD - usedTodayUsd(now))),
    };
    const user = `Now: ${now.toISOString()}.\nVault: ${JSON.stringify(vault)}\nStocks:\n${JSON.stringify(rows)}`;
    const { json, model } = await callModel(user, SYSTEM);
    run.model = model;
    const list = (json as { decisions?: { symbol?: unknown; pct?: unknown; reason?: unknown }[] })?.decisions ?? [];
    // Cuts first, so the room they free counts toward raises in the same run.
    const proposals = list.flatMap((d) => {
      const symbol = SYMBOLS.find((s) => s === d.symbol);
      if (!symbol) return [];
      const v = views.get(symbol);
      const currentPct = pctOf(symbol);
      const pct = guardTarget(d.pct, {
        symbol, currentPct, lossUsedShare,
        exchangeOpen: ctx.markets[symbol]?.cashOpen ?? false,
        analystRisk: v && "live" in v && v.live ? v.risk : "none",
        analystPaused: !!(v && "live" in v && v.live && v.pause),
      });
      if (pct === null || Math.abs(pct - currentPct) < 0.25) return [];
      const reason = String(d.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "no reason given";
      return [{ symbol, pct, currentPct, reason }];
    }).sort((a, b) => (a.pct - a.currentPct) - (b.pct - b.currentPct));
    for (const p of proposals) {
      const totalOthers = SYMBOLS.filter((s) => s !== p.symbol).reduce((s, x) => s + pctOf(x), 0);
      let pct = Math.min(p.pct, Math.max(p.currentPct, TOTAL_MAX_PCT - totalOthers));
      const addedUsd = Math.max(0, ((pct - p.currentPct) / 100) * ctx.bookValueUsd);
      if (addedUsd > 0) {
        const room = env.POSITION_DAILY_USD - usedTodayUsd(now);
        if (room < 1) continue;
        if (addedUsd > room) pct = p.currentPct + (room / ctx.bookValueUsd) * 100;
      }
      const added = Math.max(0, ((pct - p.currentPct) / 100) * ctx.bookValueUsd);
      if (Math.abs(pct - p.currentPct) < 0.25) continue;
      if (added > env.POSITION_AUTO_USD) {
        // One open request per stock: a newer call replaces an older one still waiting.
        for (const a of state.approvals) if (a.status === "pending" && a.symbol === p.symbol) a.status = "expired";
        const fair = ctx.prices[p.symbol] ?? 0;
        const a: Approval = {
          id: randomUUID(), symbol: p.symbol, side: "mint", tokens: fair > 0 ? added / fair : 0, usd: Math.round(added * 100) / 100,
          fromPct: p.currentPct, toPct: pct, model, reason: p.reason, createdAt: now.toISOString(), status: "pending",
        };
        state.approvals = [a, ...state.approvals].slice(0, 50);
        void announce("approval-requested", { at: a.createdAt, symbol: a.symbol, fromPct: a.fromPct, toPct: a.toPct, usd: a.usd, reason: a.reason.slice(0, 160) });
        continue;
      }
      await apply(p.symbol, pct, p.reason, model, now.toISOString(), added);
      run.changes++;
    }
    run.ok = true;
  } catch (err) {
    run.error = err instanceof Error ? err.message : String(err);
  }
  run.latencyMs = Date.now() - t0;
  state.runs = [run, ...state.runs].slice(0, 120); // a day and a bit at every 15 min
  save();
  return run;
}

/* ---------------- executions (the risk loop's issuer trades toward the targets) ---------------- */

export function recordExecution(e: Omit<Execution, "reason">) {
  const reason = state.stances[e.symbol]?.reason ?? "restock after trades";
  state.executions = [{ ...e, reason }, ...state.executions].slice(0, 100);
  save();
}

function expireApprovals(now: Date) {
  let changed = false;
  for (const a of state.approvals) {
    if (a.status === "pending" && now.getTime() - Date.parse(a.createdAt) > 24 * 3_600_000) { a.status = "expired"; changed = true; }
  }
  if (changed) save();
}

export async function decideApproval(id: string, approve: boolean, now = new Date()) {
  expireApprovals(now);
  const a = state.approvals.find((x) => x.id === id);
  if (!a) throw new Error("no such approval");
  if (a.status !== "pending") throw new Error(`this request is already ${a.status}`);
  a.status = approve ? "used" : "rejected";
  a.decidedAt = now.toISOString();
  if (approve && a.toPct !== undefined) await apply(a.symbol, a.toPct, a.reason, `${a.model ?? "agent"}, approved`, a.decidedAt, a.usd);
  save();
  await announce(approve ? "approval-granted" : "approval-rejected", { at: a.decidedAt, symbol: a.symbol, toPct: a.toPct, usd: a.usd });
  return a;
}

/* ---------------- loop and read side ---------------- */

let stopLoop: (() => void) | undefined;
export function startPositionAgent(book: () => Promise<MarkedBook>): () => void {
  if (stopLoop || !providers().length) return stopLoop ?? (() => {});
  let stopped = false;
  let timer: NodeJS.Timeout;
  const run = async () => {
    try { await runPositionAgent(await book()); } catch {}
    if (!stopped) timer = setTimeout(run, env.POSITION_INTERVAL_MIN * 60_000).unref();
  };
  const last = state.runs[0];
  const since = last ? Date.now() - Date.parse(last.at) : Infinity;
  const firstIn = last?.ok && since < env.POSITION_INTERVAL_MIN * 60_000 ? env.POSITION_INTERVAL_MIN * 60_000 - since : 60_000;
  timer = setTimeout(run, firstIn).unref();
  stopLoop = () => { stopped = true; clearTimeout(timer); stopLoop = undefined; };
  return stopLoop;
}

export function positionSummary(now = new Date()) {
  expireApprovals(now);
  return {
    configured: providers().length > 0,
    intervalMin: env.POSITION_INTERVAL_MIN,
    autoLimitUsd: env.POSITION_AUTO_USD,
    dailyLimitUsd: env.POSITION_DAILY_USD,
    usedTodayUsd: Math.round(usedTodayUsd(now) * 100) / 100,
    maxPct: MAX_PCT, totalMaxPct: TOTAL_MAX_PCT,
    stances: SYMBOLS.map((s) => state.stances[s] ?? { symbol: s, pct: EVEN_PCT, previousPct: EVEN_PCT, stance: stanceFor(EVEN_PCT), previous: stanceFor(EVEN_PCT), reason: "no decision yet", at: null, model: null }),
    approvals: state.approvals.slice(0, 20),
    executions: state.executions.slice(0, 20),
    lastRun: state.runs[0] ?? null,
    /** When it ran, for the activity timeline. */
    timeline: state.runs.slice(0, 120).map((r) => ({ at: r.at, ok: r.ok, changes: r.changes })),
  };
}
