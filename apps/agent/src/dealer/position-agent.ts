/**
 * Position agent: decides how much of each stock the vault should carry, and has the desk trade to it.
 *
 * The vault holds stock tokens between trades, and the risk it can't price away is the gap: the
 * stock moving while the exchange is shut. Every POSITION_INTERVAL_MIN this agent reads each stock's
 * holdings, price, hours to the next open or close, the AI analyst's risk view and the day's P&L, and
 * asks the model for a stance per stock: flat (none), light (half), normal or heavy (1.5x the usual
 * inventory target). The risk loop then restocks or redeems through the issuer toward that target, an
 * on-chain Hedera transaction, while the issuer window is open; a decision made overnight executes at
 * the next open.
 *
 * Guardrails (code, not prompt):
 *   - a stock the analyst rates high or has paused can't be held above light;
 *   - heavy only while the exchange is open and the analyst sees no risk;
 *   - once half the daily loss limit is used, no stance may add exposure;
 *   - a move above POSITION_AUTO_USD waits for human approval; agent moves stop at POSITION_DAILY_USD a day;
 *   - malformed answers and unknown symbols are dropped (the stance stays as it was);
 *   - every stance change, approval and execution is published to the HCS decision topic.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../config.js";
import { publish } from "../hedera/hcs.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { analystSummary, callModel, providers } from "./analyst.js";
import { dailyRiskLimits, recordPnlCost } from "./pnl.js";
import { DAILY_VOL, type MarketState } from "./quote.js";
import { lastGrade, lessonFor } from "./report-card.js";
import type { MarkedBook } from "./desk.js";

export type Stance = "flat" | "light" | "normal" | "heavy";
export const STANCE_MULT: Record<Stance, number> = { flat: 0, light: 0.5, normal: 1, heavy: 1.5 };
const ORDER: Stance[] = ["flat", "light", "normal", "heavy"];

export interface StanceDecision { symbol: Symbol; stance: Stance; previous: Stance; reason: string; at: string; model: string; hcsTxId?: string | null }
export interface Approval {
  id: string; symbol: Symbol; side: "mint" | "redeem"; tokens: number; usd: number; reason: string;
  createdAt: string; status: "pending" | "approved" | "rejected" | "used" | "expired"; decidedAt?: string;
}
export interface Execution { at: string; symbol: Symbol; side: "mint" | "redeem"; tokens: number; usd: number; txId: string; hashscan: string; reason: string; approvalId?: string }
export interface PositionRun { at: string; ok: boolean; model: string; latencyMs: number; error?: string; changes: number }

interface State {
  stances: Partial<Record<Symbol, StanceDecision>>;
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
      return { stances: d.stances ?? {}, approvals: d.approvals ?? [], executions: d.executions ?? [], runs: d.runs ?? [] };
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

export const stanceOf = (symbol: Symbol): Stance => state.stances[symbol]?.stance ?? "normal";
export const targetMultiplier = (symbol: Symbol) => STANCE_MULT[stanceOf(symbol)];

/* ---------------- decide ---------------- */

const SYSTEM = `You manage the stock inventory of a dealer that quotes tokenized US stocks around the clock.
Between trades the dealer's vault holds some of each stock. Its usual holding per stock is "normal".
The risk it cannot price away is the GAP: holding stock while the exchange is closed, when earnings or news
can move the price before anyone can trade. You choose, per stock, how much to carry:
- flat: hold none. For earnings before the next open, a material negative or uncertain headline, or a paused stock.
- light: hold half. For elevated risk, a large recent move, or a long closure ahead (weekend, holiday).
- normal: the usual inventory. When nothing beyond ordinary volatility is known.
- heavy: 1.5x. Only while the exchange is open, with no event risk, when buyers have been taking the stock.
Trading toward your choice happens through the issuer only while the exchange is open; a choice made while it
is closed executes at the next open, so decide for the period ahead.
lastOpen, when present, is how your choice for the previous closure played out once the stock opened. Learn
from it, but one open is one sample: don't overreact to it.
Answer ONLY JSON: {"decisions":[{"symbol":"AAPL","stance":"normal","reason":"one sentence naming the evidence"}]}
One entry per symbol. Do not invent news; use only what is given.`;

export interface StanceContext {
  symbol: Symbol;
  exchangeOpen: boolean;
  analystRisk: "none" | "low" | "elevated" | "high";
  analystPaused: boolean;
  lossUsedShare: number;
  current: Stance;
}

/** The rules the model can't override. Returns the stance to apply, or null to keep the current one. */
export function guardStance(proposed: unknown, ctx: StanceContext): Stance | null {
  if (typeof proposed !== "string" || !(ORDER as string[]).includes(proposed)) return null;
  let s = proposed as Stance;
  if ((ctx.analystRisk === "high" || ctx.analystPaused) && ORDER.indexOf(s) > ORDER.indexOf("light")) s = "light";
  if (s === "heavy" && (!ctx.exchangeOpen || ctx.analystRisk !== "none")) s = "normal";
  if (ctx.lossUsedShare >= 0.5 && ORDER.indexOf(s) > ORDER.indexOf(ctx.current)) s = ctx.current;
  return s;
}

async function announce(kind: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await publish("position", { action: kind, ...body }).catch(() => ({ offline: true, txId: null }) as const);
  if (res.offline || !res.txId) return null;
  recordPnlCost(res.txId, "hedera", 0.00025);
  return res.txId;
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
    const views = new Map(analystSummary(now).views.map((v) => [v.symbol, v]));
    const limits = dailyRiskLimits(ctx.bookValueUsd);
    const lossUsedShare = limits.dailyLossLimitUsd > 0 ? Math.max(0, -limits.dailyPnlUsd) / limits.dailyLossLimitUsd : 0;
    const normalUsd = ctx.bookValueUsd / (2 * SYMBOLS.length);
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
        holdingUsd: Math.round(value),
        normalHoldingUsd: Math.round(normalUsd),
        currentStance: stanceOf(symbol),
        analyst: v && "live" in v && v.live ? { risk: v.risk, paused: v.pause, reason: v.reason } : { risk: "none", paused: false, reason: "no live view" },
        lastOpen: (() => { const g = lastGrade(symbol); return g ? lessonFor(g) : null; })(),
      };
    });
    const user = `Now: ${now.toISOString()}.\nDaily loss limit used: ${Math.round(lossUsedShare * 100)}%.\nStocks:\n${JSON.stringify(rows)}`;
    const { json, model } = await callModel(user, SYSTEM);
    run.model = model;
    const list = (json as { decisions?: { symbol?: unknown; stance?: unknown; reason?: unknown }[] })?.decisions ?? [];
    for (const d of list) {
      const symbol = SYMBOLS.find((s) => s === d.symbol);
      if (!symbol) continue;
      const v = views.get(symbol);
      const current = stanceOf(symbol);
      const stance = guardStance(d.stance, {
        symbol, current, lossUsedShare,
        exchangeOpen: ctx.markets[symbol]?.cashOpen ?? false,
        analystRisk: v && "live" in v && v.live ? v.risk : "none",
        analystPaused: !!(v && "live" in v && v.live && v.pause),
      });
      if (!stance || stance === current) continue;
      const reason = String(d.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "no reason given";
      const decision: StanceDecision = { symbol, stance, previous: current, reason, at: now.toISOString(), model };
      decision.hcsTxId = await announce("position", { at: decision.at, symbol, stance, previous: current, reason: reason.slice(0, 180), model: model.slice(0, 60) });
      state.stances[symbol] = decision;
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

/* ---------------- execute (called by the risk loop for each restock or redeem it wants to make) ---------------- */

const day = (iso: string) => iso.slice(0, 10);
export const usedTodayUsd = (now = new Date()) => state.executions.filter((e) => day(e.at) === day(now.toISOString())).reduce((s, e) => s + e.usd, 0);

/**
 * Whether the risk loop may send this issuer order now. Orders that follow the normal target pass
 * untouched. Agent-driven orders (any stance but normal) are capped by the daily limit, and above the
 * auto limit they need an approved request, which this creates if missing.
 */
export function clearOrder(order: { symbol: Symbol; side: "mint" | "redeem"; tokens: number }, fair: number, now = new Date()):
  { ok: true; approvalId?: string; tokens: number } | { ok: false; reason: string } {
  const stance = stanceOf(order.symbol);
  if (stance === "normal") return { ok: true, tokens: order.tokens };
  const room = env.POSITION_DAILY_USD - usedTodayUsd(now);
  if (room <= 1) return { ok: false, reason: "position agent's daily limit reached" };
  let tokens = Math.min(order.tokens, room / fair);
  const usd = tokens * fair;
  if (usd <= env.POSITION_AUTO_USD) return { ok: true, tokens };
  expireApprovals(now);
  const approved = state.approvals.find((a) => a.status === "approved" && a.symbol === order.symbol && a.side === order.side);
  if (approved) {
    tokens = Math.min(tokens, approved.tokens * 1.05);
    return { ok: true, approvalId: approved.id, tokens };
  }
  const pending = state.approvals.find((a) => a.status === "pending" && a.symbol === order.symbol && a.side === order.side);
  if (!pending) {
    const a: Approval = {
      id: randomUUID(), symbol: order.symbol, side: order.side, tokens, usd: Math.round(usd * 100) / 100,
      reason: state.stances[order.symbol]?.reason ?? "position change", createdAt: now.toISOString(), status: "pending",
    };
    state.approvals = [a, ...state.approvals].slice(0, 50);
    save();
    void announce("approval-requested", { at: a.createdAt, symbol: a.symbol, side: a.side, usd: a.usd, reason: a.reason.slice(0, 160) });
  }
  return { ok: false, reason: `waiting for approval: ${order.side} $${usd.toFixed(0)} of ${order.symbol}` };
}

export function recordExecution(e: Omit<Execution, "reason"> & { approvalId?: string }) {
  const reason = state.stances[e.symbol]?.reason ?? "position change";
  state.executions = [{ ...e, reason }, ...state.executions].slice(0, 100);
  if (e.approvalId) {
    const a = state.approvals.find((x) => x.id === e.approvalId);
    if (a) { a.status = "used"; a.decidedAt ??= e.at; }
  }
  save();
}

function expireApprovals(now: Date) {
  let changed = false;
  for (const a of state.approvals) {
    if ((a.status === "pending" || a.status === "approved") && now.getTime() - Date.parse(a.createdAt) > 24 * 3_600_000) { a.status = "expired"; changed = true; }
    // A pending move the stance no longer wants is withdrawn.
    if (a.status === "pending" && stanceOf(a.symbol) === "normal") { a.status = "expired"; changed = true; }
  }
  if (changed) save();
}

export async function decideApproval(id: string, approve: boolean, now = new Date()) {
  expireApprovals(now);
  const a = state.approvals.find((x) => x.id === id);
  if (!a) throw new Error("no such approval");
  if (a.status !== "pending") throw new Error(`this request is already ${a.status}`);
  a.status = approve ? "approved" : "rejected";
  a.decidedAt = now.toISOString();
  save();
  await announce(approve ? "approval-granted" : "approval-rejected", { at: a.decidedAt, symbol: a.symbol, side: a.side, usd: a.usd });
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
    stances: SYMBOLS.map((s) => state.stances[s] ?? { symbol: s, stance: "normal" as Stance, previous: "normal" as Stance, reason: "no decision yet", at: null, model: null }),
    approvals: state.approvals.slice(0, 20),
    executions: state.executions.slice(0, 20),
    lastRun: state.runs[0] ?? null,
    /** When it ran, for the activity timeline. */
    timeline: state.runs.slice(0, 120).map((r) => ({ at: r.at, ok: r.ok, changes: r.changes })),
  };
}
