/**
 * Dealer P&L ledger, persisted to apps/agent/data/pnl.json.
 *
 * Attribution between two mark-to-market snapshots (book value = cbUSD + Σ tokens × fair value):
 *   spread     — the desk's edge on each fill at fill time: (price − fair) × tokens for taker buys,
 *                (fair − price) × tokens for taker sells (= |price − fair| × tokens unless skew crosses fair)
 *   flows      — LP deposits (+usd) and withdrawals (−usd); moves the book but is never profit
 *   book costs — costs paid out of the book in cbUSD (issuer window fees)
 *   inventory  — Δbook − spread − flows + book costs: the residual from marking inventory to market
 * Off-book costs (Hedera fees paid in HBAR, data/inference spend) only reduce net P&L.
 * Service revenue (x402 payments for desk signals, paid in HBAR outside the book) only adds to it.
 *
 * Every mutation is a synchronous read-modify-write of the file, so concurrent processes see
 * each other's records; the risk tick is additionally serialized by an exclusive lock file.
 */
import { mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, closeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { env } from "../config.js";
import { canonicalTxId, mirrorFetch } from "../hedera/client.js";
import { bus, type FillEvent, type VaultEvent } from "./events.js";

export type CostKind = "hedera" | "issuer-fee" | "data" | "inference";
const BOOK_COSTS: ReadonlySet<CostKind> = new Set(["issuer-fee"]);

export interface FillRecord {
  txId: string;
  quoteId: string;
  symbol: string;
  side: "buy" | "sell";
  tokens: number;
  price: number;
  fairValue: number;
  notionalUsd: number;
  spreadUsd: number;
  taker: string;
  at: string;
}

export type RevenueKind = "x402";
/** Off-book income: what other agents paid for the desk's services, valued in USD when received. */
export interface RevenueRecord { id: string; kind: RevenueKind; usd: number; amount: string; asset: string; payer: string; resource: string; at: string }

export interface FlowRecord { txId: string; kind: "deposit" | "withdraw"; usd: number; at: string }
export interface CostRecord { id: string; kind: CostKind; usd: number; at: string; source: "mirror" | "recorded" }

export interface PnlSnapshot {
  at: string;
  bookValueUsd: number;
  spreadUsd: number;
  flowsUsd: number;
  bookCostsUsd: number;
  inventoryPnlUsd: number;
  netPnlUsd: number; // cumulative, after this snapshot
}

export interface RiskCheckpoint { stateKey?: string; pendingTx?: string }

interface LedgerState {
  version: 1;
  since: string;
  totals: { spreadUsd: number; inventoryPnlUsd: number; costsUsd: number; flowsUsd: number; serviceUsd?: number };
  pending: { spreadUsd: number; flowsUsd: number; bookCostsUsd: number };
  lastBookValueUsd: number | null;
  day: { date: string; startNetUsd: number };
  fills: FillRecord[];
  flows: FlowRecord[];
  costs: CostRecord[];
  revenue?: RevenueRecord[];
  snapshots: PnlSnapshot[];
  costCursor: string; // mirror consensus timestamp already accounted for
  risk: Record<string, RiskCheckpoint>;
}

export interface PnlSummary {
  since: string;
  bookValueUsd: number;
  spreadEarnedUsd: number;
  inventoryPnlUsd: number;
  costsUsd: number;
  netPnlUsd: number;
  dailyPnlUsd: number;
  flowsUsd: number;
  serviceRevenueUsd: number;
  serviceSales: number;
  costsByKind: Record<CostKind, number>;
  revenue: RevenueRecord[];
  costs: CostRecord[];
  fills: FillRecord[];
  snapshots: PnlSnapshot[];
}

export const DAILY_LOSS_SHARE = 0.02;
const KEEP_FILLS = 200;
const KEEP_FLOWS = 200;
const KEEP_COSTS = 500;
const KEEP_REVENUE = 500;
const KEEP_SNAPSHOTS = 200;
const LOCK_STALE_MS = 5 * 60_000;

/**
 * Owners are "<pid>:<uuid>". A lock whose process has exited (a restart or crash mid-tick) is free
 * at once instead of blocking risk checks for five minutes. Unknown formats count as alive.
 */
function holderAlive(owner?: string): boolean {
  const pid = Number(owner?.split(":")[0]);
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const utcDate = (d: Date) => d.toISOString().slice(0, 10);
const finite = (x: number, what: string) => {
  if (!Number.isFinite(x)) throw new Error(`invalid ${what}`);
  return x;
};
const pushCapped = <T>(list: T[], item: T, keep: number) => {
  list.push(item);
  if (list.length > keep) list.splice(0, list.length - keep);
};

type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class PnlLedger {
  constructor(readonly path: string, private readonly clock: () => Date = () => new Date()) {}

  private fresh(): LedgerState {
    const now = this.clock();
    return {
      version: 1,
      since: now.toISOString(),
      totals: { spreadUsd: 0, inventoryPnlUsd: 0, costsUsd: 0, flowsUsd: 0 },
      pending: { spreadUsd: 0, flowsUsd: 0, bookCostsUsd: 0 },
      lastBookValueUsd: null,
      day: { date: utcDate(now), startNetUsd: 0 },
      fills: [], flows: [], costs: [], snapshots: [],
      costCursor: `${Math.floor(now.getTime() / 1000)}.000000000`,
      risk: {},
    };
  }

  private read(): LedgerState {
    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return this.fresh();
      throw new Error("P&L ledger unreadable");
    }
    try {
      const s = JSON.parse(raw) as LedgerState;
      if (s.version !== 1 || !s.totals || !s.pending) throw new Error();
      return s;
    } catch {
      // Fail closed: the daily loss stop depends on this file.
      throw new Error("P&L ledger corrupt; refusing to quote until it is repaired");
    }
  }

  private write(s: LedgerState) {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 1));
    renameSync(tmp, this.path);
  }

  private mutate<T>(fn: (s: LedgerState) => T): T {
    const s = this.read();
    this.rollDay(s);
    const out = fn(s);
    this.write(s);
    return out;
  }

  private static storedNet(s: LedgerState) {
    return s.totals.spreadUsd + s.totals.inventoryPnlUsd + (s.totals.serviceUsd ?? 0) - s.totals.costsUsd;
  }

  /** Inventory P&L accrued since the last snapshot, if the book were marked at `bookValueUsd` now. */
  private static liveInventory(s: LedgerState, bookValueUsd: number | null) {
    if (bookValueUsd === null || s.lastBookValueUsd === null) return 0;
    return bookValueUsd - s.lastBookValueUsd - s.pending.spreadUsd - s.pending.flowsUsd + s.pending.bookCostsUsd;
  }

  private rollDay(s: LedgerState) {
    const today = utcDate(this.clock());
    if (s.day.date !== today) s.day = { date: today, startNetUsd: PnlLedger.storedNet(s) };
  }

  recordFill(e: FillEvent): FillRecord | null {
    const tokens = finite(e.tokens, "fill tokens");
    const price = finite(e.price, "fill price");
    const fair = finite(e.fairValue, "fill fair value");
    if (tokens <= 0 || price <= 0 || fair <= 0) throw new Error("invalid fill");
    const txId = canonicalTxId(e.txId) ?? e.txId;
    return this.mutate(s => {
      if (s.fills.some(f => f.txId === txId)) return null;
      const spreadUsd = (e.side === "buy" ? price - fair : fair - price) * tokens;
      const rec: FillRecord = {
        txId, quoteId: e.quoteId, symbol: e.symbol, side: e.side, tokens, price, fairValue: fair,
        notionalUsd: e.notionalUsd, spreadUsd: r6(spreadUsd), taker: e.taker,
        at: e.consensusAt || this.clock().toISOString(),
      };
      s.totals.spreadUsd += spreadUsd;
      s.pending.spreadUsd += spreadUsd;
      pushCapped(s.fills, rec, KEEP_FILLS);
      return rec;
    });
  }

  recordFlow(e: VaultEvent): FlowRecord | null {
    const usd = finite(e.usd, "vault flow");
    if (usd < 0) throw new Error("invalid vault flow");
    const txId = canonicalTxId(e.txId) ?? e.txId;
    return this.mutate(s => {
      if (s.flows.some(f => f.txId === txId && f.kind === e.kind)) return null;
      const signed = e.kind === "deposit" ? usd : -usd;
      const rec: FlowRecord = { txId, kind: e.kind, usd: signed, at: this.clock().toISOString() };
      s.totals.flowsUsd += signed;
      s.pending.flowsUsd += signed;
      pushCapped(s.flows, rec, KEEP_FLOWS);
      return rec;
    });
  }

  /** Records service revenue once per settlement transaction. */
  recordRevenue(r: Omit<RevenueRecord, "at"> & { at?: string }): RevenueRecord | null {
    const usd = finite(r.usd, "revenue");
    if (usd < 0) throw new Error("invalid revenue");
    const id = canonicalTxId(r.id) ?? r.id;
    return this.mutate(s => {
      s.revenue ??= [];
      if (s.revenue.some(x => x.id === id && x.kind === r.kind)) return null;
      const rec: RevenueRecord = { ...r, id, usd: r6(usd), at: r.at ?? this.clock().toISOString() };
      s.totals.serviceUsd = (s.totals.serviceUsd ?? 0) + usd;
      pushCapped(s.revenue, rec, KEEP_REVENUE);
      return rec;
    });
  }

  /** Records a cost once per (kind, id). A mirror-node figure replaces an earlier estimate. */
  recordCost(id: string, kind: CostKind, usd: number, source: CostRecord["source"] = "recorded") {
    if (!(usd >= 0) || !Number.isFinite(usd)) throw new Error("invalid cost");
    const key = canonicalTxId(id) ?? id;
    this.mutate(s => this.applyCost(s, { id: key, kind, usd, at: this.clock().toISOString(), source }));
  }

  private applyCost(s: LedgerState, c: CostRecord) {
    const i = s.costs.findIndex(x => x.id === c.id && x.kind === c.kind);
    const prev = i >= 0 ? s.costs[i]! : null;
    if (prev && (prev.source === "mirror" || c.source !== "mirror")) return;
    const delta = c.usd - (prev?.usd ?? 0);
    s.totals.costsUsd += delta;
    if (BOOK_COSTS.has(c.kind)) s.pending.bookCostsUsd += delta;
    if (prev) s.costs[i] = c;
    else pushCapped(s.costs, c, KEEP_COSTS);
  }

  /** Reads Hedera fees paid by `account` from the mirror node since the last cursor. */
  async refreshCosts(account: string, fetcher: Fetcher = (path) => mirrorFetch(path)): Promise<{ added: number; reason?: string }> {
    try {
      const base = "";
      const rateRes = await fetcher(`${base}/api/v1/network/exchangerate`);
      if (!rateRes.ok) return { added: 0, reason: `exchange rate unavailable (mirror ${rateRes.status})` };
      const rate = (await rateRes.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } };
      const usdPerHbar = rate.current_rate.cent_equivalent / rate.current_rate.hbar_equivalent / 100;
      if (!(usdPerHbar > 0)) return { added: 0, reason: "invalid exchange rate" };

      const cursor = this.read().costCursor;
      const found: CostRecord[] = [];
      let last = cursor;
      let url: string | null = `${base}/api/v1/transactions?account.id=${account}&timestamp=gt:${cursor}&order=asc&limit=100`;
      for (let page = 0; url && page < 10; page++) {
        const res = await fetcher(url);
        if (!res.ok) return { added: 0, reason: `fee history unavailable (mirror ${res.status})` };
        const body = (await res.json()) as {
          transactions: { transaction_id: string; nonce?: number; charged_tx_fee: number; consensus_timestamp: string }[];
          links?: { next?: string | null };
        };
        for (const tx of body.transactions) {
          last = tx.consensus_timestamp;
          if (!tx.transaction_id.startsWith(`${account}-`) || !(tx.charged_tx_fee > 0)) continue;
          const id = tx.nonce ? `${tx.transaction_id}#${tx.nonce}` : tx.transaction_id;
          found.push({ id, kind: "hedera", usd: (tx.charged_tx_fee / 1e8) * usdPerHbar, at: new Date(Number(tx.consensus_timestamp.split(".")[0]) * 1000).toISOString(), source: "mirror" });
        }
        url = body.links?.next ? `${base}${body.links.next}` : null;
      }
      this.mutate(s => {
        for (const c of found) this.applyCost(s, c);
        if (last > s.costCursor) s.costCursor = last;
      });
      return { added: found.length };
    } catch {
      return { added: 0, reason: "fee history refresh failed" };
    }
  }

  /** Marks the book and attributes the change since the previous snapshot. */
  snapshot(bookValueUsd: number): PnlSnapshot {
    finite(bookValueUsd, "book value");
    if (bookValueUsd < 0) throw new Error("invalid book value");
    return this.mutate(s => {
      const inventory = PnlLedger.liveInventory(s, bookValueUsd);
      s.totals.inventoryPnlUsd += inventory;
      const snap: PnlSnapshot = {
        at: this.clock().toISOString(),
        bookValueUsd: r6(bookValueUsd),
        spreadUsd: r6(s.pending.spreadUsd),
        flowsUsd: r6(s.pending.flowsUsd),
        bookCostsUsd: r6(s.pending.bookCostsUsd),
        inventoryPnlUsd: r6(inventory),
        netPnlUsd: r6(PnlLedger.storedNet(s)),
      };
      s.pending = { spreadUsd: 0, flowsUsd: 0, bookCostsUsd: 0 };
      s.lastBookValueUsd = bookValueUsd;
      pushCapped(s.snapshots, snap, KEEP_SNAPSHOTS);
      return snap;
    });
  }

  /** Today's (UTC) net P&L including the unsnapshotted mark, and the loss stop (2% of book). */
  dailyRiskLimits(bookValueUsd: number) {
    const s = this.read();
    if (s.day.date !== utcDate(this.clock())) this.mutate(() => undefined);
    const cur = this.read();
    const live = PnlLedger.storedNet(cur) + PnlLedger.liveInventory(cur, bookValueUsd);
    return { dailyPnlUsd: r6(live - cur.day.startNetUsd), dailyLossLimitUsd: r6(Math.max(0, bookValueUsd) * DAILY_LOSS_SHARE) };
  }

  summary(): PnlSummary {
    const s = this.read();
    const net = PnlLedger.storedNet(s);
    const daily = s.day.date === utcDate(this.clock()) ? net - s.day.startNetUsd : 0;
    return {
      since: s.since,
      bookValueUsd: r6(s.lastBookValueUsd ?? 0),
      spreadEarnedUsd: r6(s.totals.spreadUsd),
      inventoryPnlUsd: r6(s.totals.inventoryPnlUsd),
      costsUsd: r6(s.totals.costsUsd),
      netPnlUsd: r6(net),
      dailyPnlUsd: r6(daily),
      flowsUsd: r6(s.totals.flowsUsd),
      serviceRevenueUsd: r6(s.totals.serviceUsd ?? 0),
      serviceSales: (s.revenue ?? []).length,
      costsByKind: s.costs.reduce((m, c) => ({ ...m, [c.kind]: r6(m[c.kind] + c.usd) }), { hedera: 0, "issuer-fee": 0, data: 0, inference: 0 } as Record<CostKind, number>),
      revenue: (s.revenue ?? []).slice(-50).reverse(),
      costs: s.costs.filter(c => c.kind !== "hedera").slice(-50).reverse(),
      fills: s.fills.slice(-50).reverse(),
      snapshots: s.snapshots.slice(-KEEP_SNAPSHOTS),
    };
  }

  /** Fills since a moment (ISO), oldest first. */
  fillsSince(iso: string): FillRecord[] {
    return this.read().fills.filter(f => f.at >= iso);
  }

  /** Every recorded fill against one taker account, oldest first. */
  fillsFor(account: string): FillRecord[] {
    return this.read().fills.filter(f => f.taker === account);
  }

  checkpoint(symbol: string): RiskCheckpoint {
    return { ...(this.read().risk[symbol] ?? {}) };
  }

  updateCheckpoint(symbol: string, patch: Partial<Record<keyof RiskCheckpoint, string | undefined>>) {
    this.mutate(s => {
      const next: RiskCheckpoint = { ...(s.risk[symbol] ?? {}) };
      for (const [k, v] of Object.entries(patch) as [keyof RiskCheckpoint, string | undefined][]) {
        if (v === undefined) delete next[k];
        else next[k] = v;
      }
      s.risk[symbol] = next;
    });
  }

  /** Exclusive cross-process lock for one risk tick; a lock older than 5 minutes is considered abandoned. */
  tryAcquireLock(owner: string): boolean {
    const lock = `${this.path}.risk.lock`;
    mkdirSync(dirname(lock), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(lock, "wx");
        writeFileSync(fd, JSON.stringify({ owner, at: this.clock().getTime() }));
        closeSync(fd);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw new Error("risk lock unavailable");
        let held: { owner?: string; at?: number } = {};
        try { held = JSON.parse(readFileSync(lock, "utf8")); } catch { /* treat unreadable as stale */ }
        if (held.owner === owner) return true;
        const fresh = typeof held.at === "number" && this.clock().getTime() - held.at < LOCK_STALE_MS;
        if (fresh && holderAlive(held.owner)) return false;
        try { unlinkSync(lock); } catch { /* raced with another releaser */ }
      }
    }
    return false;
  }

  releaseLock(owner: string) {
    const lock = `${this.path}.risk.lock`;
    try {
      const held = JSON.parse(readFileSync(lock, "utf8")) as { owner?: string };
      if (held.owner === owner) unlinkSync(lock);
    } catch { /* already released */ }
  }
}

// ---- default ledger used by the desk, risk loop and server ----

const DEFAULT_PATH = process.env.CLOSEDBELL_PNL_PATH
  ? resolve(process.env.CLOSEDBELL_PNL_PATH)
  : resolve(import.meta.dirname, `../../data/${env.HEDERA_NETWORK === "testnet" ? "pnl" : `pnl-${env.HEDERA_NETWORK}`}.json`);
export const ledger = new PnlLedger(DEFAULT_PATH);

export const dailyRiskLimits = (bookValueUsd: number) => ledger.dailyRiskLimits(bookValueUsd);
export const pnlSummary = () => ledger.summary();
export const fillsFor = (account: string) => ledger.fillsFor(account);
export const fillsSince = (iso: string) => ledger.fillsSince(iso);
export const snapshotPnl = (bookValueUsd: number) => ledger.snapshot(bookValueUsd);
export const recordPnlCost = (id: string, kind: CostKind, usd: number) => ledger.recordCost(id, kind, usd);
export const recordPnlRevenue = (r: Omit<RevenueRecord, "at">) => ledger.recordRevenue(r);
export const refreshPnlCosts = (account: string) => ledger.refreshCosts(account);
export const riskCheckpoint = (symbol: string) => ledger.checkpoint(symbol);
export const updateRiskCheckpoint = (symbol: string, patch: Partial<Record<keyof RiskCheckpoint, string | undefined>>) =>
  ledger.updateCheckpoint(symbol, patch);
export const tryAcquireRiskTick = (owner: string) => ledger.tryAcquireLock(owner);
export const releaseRiskTick = (owner: string) => ledger.releaseLock(owner);

let subscribed = false;
/** Subscribes the default ledger to fills and vault flows. Idempotent; listeners never throw into the emitter. */
export function subscribePnl() {
  if (subscribed) return;
  subscribed = true;
  const guard = <T>(what: string, fn: (e: T) => unknown) => (e: T) => {
    try { fn(e); } catch (err) { console.error(`[pnl] ${what} not recorded: ${err instanceof Error ? err.message : "error"}`); }
  };
  bus.onTyped("fill", guard("fill", e => ledger.recordFill(e)));
  bus.onTyped("deposit", guard("deposit", e => ledger.recordFlow(e)));
  bus.onTyped("withdraw", guard("withdraw", e => ledger.recordFlow(e)));
}
