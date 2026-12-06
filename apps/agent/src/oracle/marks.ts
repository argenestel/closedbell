/**
 * On-chain marks: the desk posts each stock's price, uncertainty band and session status to the
 * ClosedBellMarks contract on Hedera, so other contracts (a lender valuing stock-token collateral over a
 * weekend, a perp settling funding) can read them. Posting follows the usual deviation-plus-heartbeat
 * rule: post when a price moves, a band changes, a status flips, or the heartbeat runs out.
 *
 * The band is the same uncertainty the desk charges for in its spread: one standard deviation of how far
 * the stock could have moved since its last print, plus any event risk the analyst flagged.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { ContractExecuteTransaction, ContractId, Hbar } from "@hashgraph/sdk";
import { decodeBytes32String, encodeBytes32String, Interface } from "ethers";
import { env, executionBlocked, networkConfig } from "../config.js";
import { analystPause } from "../dealer/analyst.js";
import { marketState } from "../dealer/desk.js";
import { DAILY_VOL, driftDays, type MarketState } from "../dealer/quote.js";
import { deskBalanceHbar, deskClient, mirrorFetch } from "../hedera/client.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";

const here = import.meta.dirname;
const artifact = JSON.parse(readFileSync(resolve(here, "ClosedBellMarks.json"), "utf8")) as { abi: unknown[]; bytecode: string };
export const MARKS_ABI = new Interface(artifact.abi as never);
export const MARKS_BYTECODE = artifact.bytecode;

export type MarkStatus = "open" | "closed" | "paused";
const STATUS_CODE: Record<MarkStatus, number> = { open: 1, closed: 2, paused: 3 };
const STATUS_NAME = ["none", "open", "closed", "paused"] as const;

export interface Mark {
  symbol: Symbol;
  /** USD per token. */
  price: number;
  /** One standard deviation of where the price could really be, in basis points. */
  bandBps: number;
  status: MarkStatus;
  /** When the underlying last printed (unix seconds). */
  priceTime: number;
  /** Next regular-session open (unix seconds), 0 while open. */
  nextOpen: number;
}

/** The mark the desk would post for one stock right now. */
export function markFor(m: MarketState, pause: string | null = null): Mark {
  const vol = DAILY_VOL[m.symbol] ?? 0.025;
  const bandBps = Math.max(1, Math.round(vol * Math.sqrt(driftDays(m)) * 10_000 + (m.eventRisk?.extraBps ?? 0)));
  const status: MarkStatus = m.unitAnomaly || pause ? "paused" : m.cashOpen ? "open" : "closed";
  return {
    symbol: m.symbol as Symbol,
    price: Math.round(m.referencePrice * m.sharesPerToken * 1e8) / 1e8,
    bandBps,
    status,
    priceTime: Math.floor(m.referenceTime.getTime() / 1000),
    nextOpen: m.cashOpen || !m.nextOpen ? 0 : Math.floor(m.nextOpen.getTime() / 1000),
  };
}

/**
 * Posting costs gas (about $0.0000009 per unit on Hedera), so each stock is written only when it is due:
 * its status flipped, its price moved, its band changed, or its own heartbeat ran out. Readers should
 * treat a mark older than its heartbeat as stale.
 */
export const RULES = {
  checkEverySec: 60,
  heartbeatOpenMin: 30,
  heartbeatClosedMin: 360,
  priceMoveBps: 50,
  bandChangeShare: 0.25,
};

export interface Posted extends Mark { postedAt: number }

/** Why this stock's mark should go on-chain now, or null when the posted one is still good. */
export function dueReason(prev: Posted | undefined, next: Mark, now: number): string | null {
  if (!prev) return "first write";
  if (prev.status !== next.status) return `now ${next.status}`;
  const moveBps = Math.abs(next.price / prev.price - 1) * 10_000;
  if (moveBps >= RULES.priceMoveBps) return `moved ${(moveBps / 100).toFixed(2)}%`;
  if (Math.abs(next.bandBps - prev.bandBps) >= Math.max(5, prev.bandBps * RULES.bandChangeShare)) {
    return `band ${next.bandBps > prev.bandBps ? "widened" : "narrowed"} to ±${(next.bandBps / 100).toFixed(2)}%`;
  }
  const heartbeatMin = next.status === "open" ? RULES.heartbeatOpenMin : RULES.heartbeatClosedMin;
  return now - prev.postedAt >= heartbeatMin * 60_000 ? "heartbeat" : null;
}

/** The marks due for posting, each with its reason. */
export function dueMarks(prev: Record<string, Posted> | undefined, next: Mark[], now: number): { mark: Mark; reason: string }[] {
  return next.flatMap((mark) => {
    const reason = dueReason(prev?.[mark.symbol], mark, now);
    return reason ? [{ mark, reason }] : [];
  });
}

/** "all stocks: heartbeat" or "NVDA moved 0.62%; AAPL, MSFT: heartbeat". */
export function groupReasons(due: { mark: Mark; reason: string }[]): string {
  const groups = new Map<string, string[]>();
  for (const d of due) groups.set(d.reason, [...(groups.get(d.reason) ?? []), d.mark.symbol]);
  return [...groups].map(([reason, syms]) => `${syms.length === SYMBOLS.length ? "all stocks" : syms.join(", ")}: ${reason}`).join("; ");
}

export function encodePost(marks: Mark[]): string {
  return MARKS_ABI.encodeFunctionData("post", [
    marks.map((m) => encodeBytes32String(m.symbol)),
    marks.map((m) => ({
      price: BigInt(Math.round(m.price * 1e8)),
      bandBps: m.bandBps,
      status: STATUS_CODE[m.status],
      priceTime: m.priceTime,
      postedAt: 0,
      nextOpen: m.nextOpen,
    })),
  ]);
}

// ---- state ----

interface Post { at: string; txId: string; symbols: string[]; reason: string; feeHbar: number | null; gasUsed: number | null }
interface State { last?: Record<string, Posted>; posts: Post[]; lastError?: { at: string; message: string } | null; lastCheck?: string }

const STATE_FILE = resolve(here, "../../data/oracle.json");
let state: State = load();

function load(): State {
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State; } catch { return { posts: [] }; }
}
function save() {
  if (process.env.NODE_TEST_CONTEXT) return;
  try { mkdirSync(dirname(STATE_FILE), { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(state)); } catch {}
}

export function oracleContract(): { contractId: string; evmAddress: string } | null {
  const o = networkConfig()?.oracle;
  return o ? { contractId: o.contractId, evmAddress: o.evmAddress } : null;
}

// ---- posting ----

async function estimateGas(from: string, to: string, data: string): Promise<number | null> {
  try {
    const res = await mirrorFetch(`/api/v1/contracts/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from, to, data, estimate: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const { result } = (await res.json()) as { result: string };
    return Number(BigInt(result));
  } catch {
    return null;
  }
}

async function deskEvmAddress(account: string): Promise<string | null> {
  const res = await mirrorFetch(`/api/v1/accounts/${account}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { evm_address: string }).evm_address;
}

/** Checks the marks and posts them if a rule says so. Returns what happened, for logs and scripts. */
export async function tickOracle(now = new Date(), force = false): Promise<string> {
  const contract = oracleContract();
  if (!contract) return "no oracle contract in the network config";
  const blocked = executionBlocked();
  if (blocked) return `posting off: ${blocked}`;
  const client = deskClient();
  if (!client) return "desk account not configured";

  const marks = await Promise.all(SYMBOLS.map(async (s) => markFor(await marketState(s, now), analystPause(s, now))));
  state.lastCheck = now.toISOString();
  state = load(); // another process (a script) may have written since
  const due = force ? marks.map((mark) => ({ mark, reason: "written by hand" })) : dueMarks(state.last, marks, now.getTime());
  if (!due.length) { save(); return "no change worth posting"; }
  const reason = groupReasons(due);

  const balance = await deskBalanceHbar();
  if (balance !== null && balance < env.MIN_CASH_RESERVE_HBAR + 1) {
    state.lastError = { at: now.toISOString(), message: `desk HBAR ${balance.toFixed(2)} is at its reserve; marks not posted` };
    save();
    return state.lastError.message;
  }

  const data = encodePost(due.map((d) => d.mark));
  const from = await deskEvmAddress(client.operatorAccountId!.toString());
  const estimate = from ? await estimateGas(from, contract.evmAddress, data) : null;
  // Hedera charges at least 80% of the gas limit, so keep the limit close to the estimate.
  const gas = estimate ? Math.ceil(estimate * 1.15) : 60_000 + 50_000 * due.length;
  try {
    const tx = await new ContractExecuteTransaction()
      .setContractId(ContractId.fromString(contract.contractId))
      .setGas(gas)
      .setMaxTransactionFee(new Hbar(5))
      .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
      .execute(client);
    const record = await tx.getRecord(client);
    const post: Post = {
      at: now.toISOString(),
      txId: tx.transactionId.toString(),
      symbols: due.map((d) => d.mark.symbol),
      reason,
      feeHbar: record.transactionFee.toBigNumber().toNumber(),
      gasUsed: record.contractFunctionResult ? Number(record.contractFunctionResult.gasUsed) : null,
    };
    const posted = Object.fromEntries(due.map((d) => [d.mark.symbol, { ...d.mark, postedAt: now.getTime() }]));
    state = { ...state, last: { ...state.last, ...posted }, posts: [post, ...state.posts].slice(0, 100), lastError: null };
    save();
    return `posted ${due.length} marks (${reason}), gas ${post.gasUsed}/${gas}, fee ${post.feeHbar} HBAR, tx ${post.txId}`;
  } catch (err) {
    state.lastError = { at: now.toISOString(), message: err instanceof Error ? err.message.slice(0, 200) : "post failed" };
    save();
    return `post failed: ${state.lastError.message}`;
  }
}

let timer: NodeJS.Timeout | null = null;
export function startOracleLoop() {
  if (timer || !oracleContract()) return false;
  const run = () => void tickOracle().then((r) => { if (r.startsWith("posted") || r.includes("failed") || r.includes("reserve")) console.log(`marks: ${r}`); }).catch((e) => console.warn("marks:", e));
  setTimeout(run, 20_000).unref();
  timer = setInterval(run, RULES.checkEverySec * 1000);
  timer.unref();
  return true;
}

// ---- reading back from the chain ----

interface OnchainMark { symbol: string; price: number; bandBps: number; status: (typeof STATUS_NAME)[number]; priceTime: string | null; postedAt: string | null; nextOpen: string | null }

const iso = (sec: bigint | number) => (Number(sec) > 0 ? new Date(Number(sec) * 1000).toISOString() : null);

function toMark(symbol: string, r: { price: bigint; bandBps: bigint; status: bigint; priceTime: bigint; postedAt: bigint; nextOpen: bigint }): OnchainMark {
  return { symbol, price: Number(r.price) / 1e8, bandBps: Number(r.bandBps), status: STATUS_NAME[Number(r.status)] ?? "none", priceTime: iso(r.priceTime), postedAt: iso(r.postedAt), nextOpen: iso(r.nextOpen) };
}

async function call(to: string, data: string): Promise<string> {
  const res = await mirrorFetch(`/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, data, block: "latest" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`contract call ${res.status}`);
  return ((await res.json()) as { result: string }).result;
}

/** The marks as the contract holds them now, read through the mirror node like any other caller would. */
export async function readMarks(): Promise<OnchainMark[]> {
  const c = oracleContract();
  if (!c) return [];
  const data = MARKS_ABI.encodeFunctionData("latestMany", [SYMBOLS.map((s) => encodeBytes32String(s))]);
  const [rows] = MARKS_ABI.decodeFunctionResult("latestMany", await call(c.evmAddress, data));
  return SYMBOLS.map((s, i) => toMark(s, rows[i]));
}

export interface MarkLog { symbol: string; price: number; bandBps: number; status: string; at: string; txHash: string }

/** Posted marks from the contract's event log, newest first; one stock or all. */
export async function markHistory(symbol?: Symbol, limit = 100): Promise<MarkLog[]> {
  const c = oracleContract();
  if (!c) return [];
  const topic0 = MARKS_ABI.getEvent("MarkPosted")!.topicHash;
  const q = new URLSearchParams({ order: "desc", limit: String(limit), topic0 });
  if (symbol) q.set("topic1", encodeBytes32String(symbol));
  // The mirror node only searches topics within a timestamp range of at most 7 days.
  const nowSec = Math.floor(Date.now() / 1000);
  q.append("timestamp", `gte:${nowSec - Math.floor(6.9 * 86_400)}`);
  q.append("timestamp", `lte:${nowSec + 60}`);
  const res = await mirrorFetch(`/api/v1/contracts/${c.contractId}/results/logs?${q}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return [];
  const body = (await res.json()) as { logs: { data: string; topics: string[]; timestamp: string; transaction_hash: string }[] };
  return body.logs.flatMap((l) => {
    const parsed = MARKS_ABI.parseLog({ topics: l.topics, data: l.data });
    if (!parsed) return [];
    return [{
      symbol: decodeBytes32String(parsed.args.symbol),
      price: Number(parsed.args.price) / 1e8,
      bandBps: Number(parsed.args.bandBps),
      status: STATUS_NAME[Number(parsed.args.status)] ?? "none",
      at: new Date(Number(l.timestamp.split(".")[0]) * 1000).toISOString(),
      txHash: l.transaction_hash,
    }];
  });
}

export async function oracleView() {
  state = load();
  const c = oracleContract();
  const marks = c ? await readMarks().catch(() => null) : null;
  const fees = state.posts.map((p) => p.feeHbar ?? 0);
  return {
    network: env.HEDERA_NETWORK,
    contract: c,
    signer: networkConfig()?.vault ?? null,
    decimals: 8,
    rules: RULES,
    marks,
    lastCheck: state.lastCheck ?? null,
    lastError: state.lastError ?? null,
    posts: state.posts.slice(0, 20),
    /** When it wrote, for the activity timeline. */
    postTimes: state.posts.map((p) => p.at),
    postCount: state.posts.length,
    avgFeeHbar: fees.length ? fees.reduce((a, b) => a + b, 0) / fees.length : null,
  };
}
