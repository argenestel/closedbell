import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deskAccountId, env, executionBlocked, networkConfig } from "../config.js";
import { publish } from "../hedera/hcs.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { markedBook, symbolRiskState, type MarkedBook, type SymbolRiskState } from "./desk.js";
import { issuerSwap, ISSUER_FEE_BPS } from "./issuer.js";
import { clearOrder, recordExecution, targetMultiplier } from "./position-agent.js";
import {
  dailyRiskLimits, pnlSummary, recordPnlCost, refreshPnlCosts, releaseRiskTick,
  riskCheckpoint, snapshotPnl, subscribePnl, tryAcquireRiskTick, updateRiskCheckpoint,
} from "./pnl.js";

export interface StateChange extends SymbolRiskState { kind: "state"; at: string }
export interface Rebalance extends Awaited<ReturnType<typeof issuerSwap>> {
  kind: "rebalance";
  at: string;
  symbol: Symbol;
  side: "mint" | "redeem";
}
export interface RiskError { kind: "error"; at: string; reason: string; symbol?: Symbol }
export type RiskEvent = (StateChange | Rebalance | RiskError) & { hcsTxId?: string };
// Recent events survive restarts (the full history is on the HCS topic).
const EVENTS_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/risk-events.json");
const events: RiskEvent[] = (() => {
  if (process.env.NODE_TEST_CONTEXT) return [];
  try { return existsSync(EVENTS_FILE) ? (JSON.parse(readFileSync(EVENTS_FILE, "utf8")) as RiskEvent[]).slice(-100) : []; } catch { return []; }
})();

function remember(event: RiskEvent) {
  events.push(event);
  if (events.length > 100) events.shift();
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    mkdirSync(dirname(EVENTS_FILE), { recursive: true });
    writeFileSync(EVENTS_FILE, JSON.stringify(events));
  } catch {}
}

export function riskEvents(): RiskEvent[] {
  return events.slice().reverse();
}

// Node's fetch throws a bare "fetch failed"; the cause names the code and host that actually failed.
const errorReason = (err: unknown) => {
  if (!(err instanceof Error)) return "Risk operation failed";
  const cause = err.cause as { code?: string; hostname?: string; message?: string } | undefined;
  const detail = [cause?.code ?? cause?.message, cause?.hostname].filter(Boolean).join(" ");
  return detail && !err.message.includes(detail) ? `${err.message} (${detail})` : err.message;
};

async function announce(event: StateChange | Rebalance) {
  // The envelope must fit in one HCS message including multibyte UTF-8 characters.
  const payload = event.kind === "state"
    ? { action: event.kind, at: event.at, symbol: event.symbol, mode: event.mode, reason: event.reason.slice(0, 180), blockedSides: event.blockedSides }
    : { action: event.kind, at: event.at, symbol: event.symbol, side: event.side, tokens: event.tokens, cashUsd: event.cashUsd, txId: event.txId };
  const result = await publish("risk", payload).catch(() => { throw new Error("Risk HCS submission failed"); });
  if (result.offline || !result.txId) throw new Error("Risk HCS signing account or topic is unavailable");
  recordPnlCost(result.txId, "hedera", 0.00025); // estimate; replaced by the mirror-node fee on the next tick
  return result.txId;
}

/**
 * Drift is relative to the target stock allocation, independent of the other symbols' prices. Inside a ±35%
 * band the desk leaves the holding alone to save issuer fees, except when the target is zero: a "flat" call
 * means hold none, so anything left above $20 is redeemed.
 */
export function rebalanceOrder(ctx: MarkedBook, symbol: Symbol, cashUsd = ctx.book.cashUsd, multiplier = targetMultiplier(symbol)) {
  const m = ctx.markets[symbol];
  if (ctx.book.source !== "onchain" || !m.cashOpen || m.unitAnomaly) return null;
  // The position agent scales the usual target: flat 0, light 0.5, normal 1, heavy 1.5.
  const base = ctx.bookValueUsd / (2 * SYMBOLS.length);
  const targetUsd = base * multiplier;
  const fair = ctx.prices[symbol];
  const expectedTokens = ctx.book.tokens[symbol] ?? 0;
  const differenceUsd = targetUsd - expectedTokens * fair;
  const band = targetUsd === 0 ? Math.min(base * 0.35, 20) : base * 0.35;
  if (!(base > 0 && fair > 0) || Math.abs(differenceUsd) <= band) return null;
  const side = differenceUsd > 0 ? "mint" as const : "redeem" as const;
  const notional = side === "mint"
    ? Math.min(differenceUsd, cashUsd / (1 + ISSUER_FEE_BPS / 10_000))
    : -differenceUsd;
  const tokens = notional / fair;
  return tokens > 0 ? { symbol, side, tokens, expectedTokens } : null;
}

const pendingAnnouncements = new Map<string, Rebalance>();
async function publishRebalance(event: Rebalance) {
  const hcsTxId = await announce(event);
  Object.assign(event, { hcsTxId });
  pendingAnnouncements.delete(event.txId);
}

export interface RiskTickOptions {
  /** Clock used for session state and rebalance decisions (tests). Issuer swaps always recheck the real clock. */
  now?: Date;
}

async function tick({ now }: RiskTickOptions = {}) {
  const cfg = networkConfig();
  const blocked = executionBlocked(cfg);
  if (blocked || !cfg) throw new Error(`Risk loop can't run: ${blocked}`);
  if (deskAccountId() !== cfg.vault || env.HCS_TOPIC_ID !== cfg.hcsTopic || !cfg.hcsTopic) {
    throw new Error("Risk publication requires the configured vault and topic");
  }
  const owner = `${process.pid}:${randomUUID()}`;
  if (!tryAcquireRiskTick(owner)) throw new Error("Another process is running a risk tick");
  try {
    const costs = await refreshPnlCosts(cfg.vault);
    const ctx = await markedBook({ fresh: true, now });
    const at = (now ?? new Date()).toISOString();
    snapshotPnl(ctx.bookValueUsd);
    Object.assign(ctx.book, dailyRiskLimits(ctx.bookValueUsd));
    const symbols = SYMBOLS.map(symbol => symbolRiskState(ctx, symbol));
    for (const state of symbols) {
      const stateKey = JSON.stringify(state);
      if (riskCheckpoint(state.symbol).stateKey === stateKey) continue;
      const event: StateChange = { kind: "state", at, ...state };
      const hcsTxId = await announce(event);
      remember({ ...event, hcsTxId });
      updateRiskCheckpoint(state.symbol, { stateKey });
    }

    for (const event of pendingAnnouncements.values()) await publishRebalance(event);
    const rebalances: Rebalance[] = [];
    const errors: RiskError[] = [];
    if (costs.reason) errors.push({ kind: "error", at, reason: `costs: ${costs.reason}` });
    let cashUsd = ctx.book.cashUsd;
    // Free up cash before sizing purchases. Each atomic swap rechecks the live issuer window.
    for (const side of ["redeem", "mint"] as const) {
      for (const symbol of SYMBOLS) {
        const wanted = rebalanceOrder(ctx, symbol, cashUsd);
        if (!wanted || wanted.side !== side) continue;
        const cleared = clearOrder(wanted, ctx.prices[symbol]!);
        if (!cleared.ok) continue;
        const order = { ...wanted, tokens: cleared.tokens };
        try {
          const result = await issuerSwap(order);
          if (targetMultiplier(symbol) !== 1) recordExecution({ at: new Date().toISOString(), symbol, side, tokens: result.tokens, usd: result.cashUsd, txId: result.txId, hashscan: result.hashscan, approvalId: cleared.approvalId });
          if (result.feeUsd > 0) recordPnlCost(result.txId, "issuer-fee", result.feeUsd);
          cashUsd += side === "mint" ? -result.cashUsd : result.cashUsd;
          const event: Rebalance = { kind: "rebalance", at: new Date().toISOString(), symbol, side, ...result };
          rebalances.push(event);
          remember(event);
          pendingAnnouncements.set(event.txId, event);
          await publishRebalance(event);
        } catch (err) {
          const error: RiskError = { kind: "error", at: new Date().toISOString(), symbol, reason: errorReason(err) };
          remember(error);
          errors.push(error);
          // Cash may have moved despite an unknown receipt. Refresh the book before another swap.
          return finish({ at, book: ctx.book, bookValueUsd: ctx.bookValueUsd, symbols, rebalances, errors, pnl: pnlSummary() });
        }
      }
    }
    return finish({ at, book: ctx.book, bookValueUsd: ctx.bookValueUsd, symbols, rebalances, errors, pnl: pnlSummary() });
  } finally {
    releaseRiskTick(owner);
  }
}

export interface RiskTickResult {
  at: string;
  book: MarkedBook["book"];
  bookValueUsd: number;
  symbols: SymbolRiskState[];
  rebalances: Rebalance[];
  errors: RiskError[];
  pnl: ReturnType<typeof pnlSummary>;
}

let lastTick: RiskTickResult | undefined;
function finish(result: RiskTickResult) {
  lastTick = result;
  return result;
}

/** The most recent completed tick in this process (per-symbol state for /api/dealer or /api/risk). */
export function lastRiskTick(): RiskTickResult | null {
  return lastTick ?? null;
}

let activeTick: Promise<RiskTickResult> | undefined;
export function runRiskTick(options: RiskTickOptions = {}): Promise<RiskTickResult> {
  activeTick ??= tick(options).finally(() => { activeTick = undefined; });
  return activeTick;
}

let stopLoop: (() => void) | undefined;
export function startRiskLoop({ intervalMs = 30_000 } = {}): () => void {
  if (stopLoop) return stopLoop;
  subscribePnl();
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || intervalMs > 2 ** 31 - 1) {
    throw new Error("Risk interval must be a positive timer duration in milliseconds");
  }
  let stopped = false;
  async function run() {
    try {
      await runRiskTick();
    } catch (err) {
      remember({ kind: "error", at: new Date().toISOString(), reason: errorReason(err) });
    } finally {
      if (!stopped) timer = setTimeout(run, intervalMs).unref();
    }
  }
  let timer = setTimeout(run, 0).unref();
  stopLoop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    stopLoop = undefined;
  };
  return stopLoop;
}
