/**
 * Orders for the open. While the exchange is closed, a trader can ask to buy or sell at the next opening
 * price instead of at the desk's after-hours quote. Neither side takes the overnight gap: the trader
 * pays the opening price plus the desk's base half-spread, whatever the open turns out to be, and can
 * set a limit ("don't pay more than $X") and cancel any time before the open.
 *
 * Money waits in a separate escrow account that the desk's key controls, so it is never counted as
 * vault value. Placing an order pulls the trader's cbUSD (a buy) or stock (a sell) into escrow with the
 * same approve-then-settle flow as a trade. At the first live price after the open, one atomic
 * transfer pays the vault from escrow and delivers to the trader; a limit not met, a split-like move or
 * a desk that can't deliver refunds the escrow instead. Each step writes its transaction id first,
 * so a restart reconciles against the mirror node instead of paying twice.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AccountId, Hbar, TransactionId, TransferTransaction } from "@hashgraph/sdk";
import { balancesOf, invalidateBalances } from "../chain/balances.js";
import { env, executionBlocked, networkConfig, type NetworkConfig } from "../config.js";
import { canonicalTxId, deskClient, MIRROR } from "../hedera/client.js";
import { publish } from "../hedera/hcs.js";
import { SYMBOLS, type Symbol } from "../market/reference.js";
import { pullError } from "../vault/pull.js";
import { marketState } from "./desk.js";
import { bus, type FillEvent } from "./events.js";
import { DEFAULT_CONFIG, type MarketState } from "./quote.js";

export const OPEN_RULES = {
  /** What the trader pays over (buy) or under (sell) the opening price, in basis points. */
  feeBps: DEFAULT_CONFIG.baseBps,
  minUsd: 10,
  maxUsd: DEFAULT_CONFIG.maxQuoteUsd,
  /** No new orders or cancels this close to the open, so the executor sees a settled book. */
  cutoffMin: 2,
  /** The first live price must arrive within this long after the open, else the order is refunded. */
  giveUpMin: 60,
  /** Share of the vault's stock (buys) or cash (sells) that waiting orders may claim. */
  capacityShare: 0.8,
  checkEverySec: 15,
};

export type OpenOrderStatus = "placing" | "waiting" | "filling" | "filled" | "refunding" | "refunded" | "cancelled" | "failed";

export interface OpenOrder {
  id: string;
  account: string;
  symbol: Symbol;
  side: "buy" | "sell";
  /** Buy: cbUSD held. Sell: stock tokens held. In whole units of that token. */
  heldUnits: string;
  /** Buy: highest price per token the trader accepts. Sell: lowest. Optional. */
  limitPrice: number | null;
  /** The open this order is for (ISO). */
  forOpen: string;
  /** The desk's price when the order was placed, for comparison. */
  priceAtPlacing: number;
  status: OpenOrderStatus;
  createdAt: string;
  escrowTxId?: string;
  fillTxId?: string;
  refundTxId?: string;
  openPrice?: number;
  price?: number;
  tokens?: number;
  usd?: number;
  reason?: string;
  doneAt?: string;
  /** Fill attempts that failed on-chain; after three the order is refunded. */
  attempts?: number;
}

// ---- pure rules ----

/** What happens to a waiting order at this opening price. */
export function settleAtOpen(o: Pick<OpenOrder, "side" | "limitPrice">, held: number, openPrice: number, feeBps = OPEN_RULES.feeBps):
  | { fill: true; price: number; tokens: number; usd: number }
  | { fill: false; price: number; reason: string } {
  if (!(openPrice > 0) || !(held > 0)) return { fill: false, price: openPrice, reason: "no usable opening price" };
  const price = o.side === "buy" ? openPrice * (1 + feeBps / 10_000) : openPrice * (1 - feeBps / 10_000);
  if (o.limitPrice != null && (o.side === "buy" ? price > o.limitPrice : price < o.limitPrice)) {
    return { fill: false, price, reason: `opened at $${price.toFixed(2)} with the fee, ${o.side === "buy" ? "above" : "below"} your $${o.limitPrice.toFixed(2)} limit` };
  }
  return o.side === "buy" ? { fill: true, price, tokens: held / price, usd: held } : { fill: true, price, tokens: held, usd: held * price };
}

/** Whether the market state is the open this order waits for, with a live price. */
export function openReached(m: Pick<MarketState, "cashOpen" | "referenceTime" | "now">, forOpen: string): boolean {
  const open = Date.parse(forOpen);
  return m.cashOpen && m.now.getTime() >= open && m.referenceTime.getTime() >= open && m.now.getTime() - m.referenceTime.getTime() < 120_000;
}

// ---- state ----

const FILE = resolve(import.meta.dirname, "../../data/open-orders.json");
let orders: OpenOrder[] = load();

function load(): OpenOrder[] {
  try { return JSON.parse(readFileSync(FILE, "utf8")) as OpenOrder[]; } catch { return []; }
}
function save() {
  if (process.env.NODE_TEST_CONTEXT) return;
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(orders.slice(-500)));
}

let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

const live = (o: OpenOrder) => o.status === "placing" || o.status === "waiting" || o.status === "filling" || o.status === "refunding";
export const ordersFor = (account: string) => orders.filter((o) => o.account === account).slice(-30).reverse();

function config(): NetworkConfig & { escrow: string } {
  const cfg = networkConfig();
  if (!cfg?.escrow) throw new Error("orders for the open aren't set up on this network");
  return cfg as NetworkConfig & { escrow: string };
}

const decimalsOf = (cfg: NetworkConfig, o: Pick<OpenOrder, "side" | "symbol">) => (o.side === "buy" ? cfg.tokens.usd.decimals : cfg.tokens.stocks[o.symbol]!.decimals);
const heldAmount = (cfg: NetworkConfig, o: OpenOrder) => Number(o.heldUnits) / 10 ** decimalsOf(cfg, o);

// ---- transactions ----

async function run(tx: TransferTransaction, memo: string, onId: (txId: string) => void): Promise<string> {
  const client = deskClient();
  const cfg = config();
  if (!client) throw new Error("desk signing key not configured");
  tx.setTransactionId(TransactionId.generate(AccountId.fromString(cfg.vault))).setTransactionMemo(memo).setMaxTransactionFee(new Hbar(2)).setTransactionValidDuration(120).freezeWith(client);
  const txId = canonicalTxId(tx.transactionId!.toString())!;
  onId(txId);
  save();
  await (await tx.execute(client)).getReceipt(client);
  invalidateBalances();
  return txId;
}

async function mirrorResult(txId: string): Promise<"SUCCESS" | "FAILED" | null> {
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/transactions/${txId}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return null;
  const rows = ((await res.json()) as { transactions: { result: string; scheduled: boolean; nonce: number }[] }).transactions.filter((t) => !t.scheduled && !t.nonce);
  if (!rows.length) return null;
  return rows[0]!.result === "SUCCESS" ? "SUCCESS" : "FAILED";
}

function announce(o: OpenOrder, event: string) {
  void publish("open-order", {
    action: event, id: o.id, symbol: o.symbol, side: o.side, account: o.account, forOpen: o.forOpen,
    held: o.heldUnits, limit: o.limitPrice, price: o.price ?? null, openPrice: o.openPrice ?? null,
    txId: o.fillTxId ?? o.refundTxId ?? o.escrowTxId ?? null, reason: o.reason?.slice(0, 160) ?? null,
  }).catch(() => {});
}

// ---- placing and cancelling ----

export interface PlaceRequest { account: string; symbol: Symbol; side: "buy" | "sell"; units: bigint; limitPrice?: number | null }

export async function placeOpenOrder(req: PlaceRequest, now = new Date()): Promise<OpenOrder> {
  return exclusive(async () => {
    const cfg = config();
    const blocked = executionBlocked(cfg);
    if (blocked) throw new Error(blocked);
    if (!/^0\.0\.\d+$/.test(req.account)) throw new Error("invalid account");
    if (req.account === cfg.vault || req.account === cfg.issuer || req.account === cfg.escrow) {
      throw new Error("this wallet is one of the desk's own accounts, which can't trade with itself; switch to another account in your wallet");
    }
    if (!SYMBOLS.includes(req.symbol)) throw new Error("unknown stock");
    if (req.limitPrice != null && !(req.limitPrice > 0)) throw new Error("the limit must be a positive price");

    const m = await marketState(req.symbol, now);
    if (m.cashOpen || !m.nextOpen) throw new Error("the exchange is open: trade now instead");
    if (m.nextOpen.getTime() - now.getTime() < OPEN_RULES.cutoffMin * 60_000) throw new Error(`orders for the open close ${OPEN_RULES.cutoffMin} minutes before it`);
    const ref = m.referencePrice * m.sharesPerToken;
    const forOpen = m.nextOpen.toISOString();

    const draft = { side: req.side, symbol: req.symbol } as const;
    const held = Number(req.units) / 10 ** decimalsOf(cfg, draft);
    const usdNow = req.side === "buy" ? held : held * ref;
    if (usdNow < OPEN_RULES.minUsd) throw new Error(`the smallest order for the open is $${OPEN_RULES.minUsd}`);
    if (usdNow > OPEN_RULES.maxUsd) throw new Error(`the largest order for the open is $${OPEN_RULES.maxUsd.toLocaleString("en-US")}`);

    // Capacity: everything already waiting for this stock, plus this one, must fit what the vault holds,
    // with room for the stock to open a tenth higher (buys) or lower (sells).
    const vault = await balancesOf(cfg.vault, { fresh: true });
    const waiting = orders.filter((o) => live(o) && o.symbol === req.symbol && o.side === req.side);
    if (req.side === "buy") {
      const wantTokens = (waiting.reduce((s, o) => s + heldAmount(cfg, o), 0) + held) / (ref * 0.9);
      const have = (vault.stocks[req.symbol] ?? 0) * OPEN_RULES.capacityShare;
      if (wantTokens > have) throw new Error(`the desk can take about $${Math.max(0, Math.floor(have * ref * 0.9 - waiting.reduce((s, o) => s + heldAmount(cfg, o), 0)))} more in m${req.symbol} buys for this open`);
    } else {
      const wantUsd = (waiting.reduce((s, o) => s + heldAmount(cfg, o), 0) + held) * ref * 1.1;
      const have = vault.usd * OPEN_RULES.capacityShare;
      if (wantUsd > have) throw new Error("the desk can't take more sells for this open right now");
    }

    const o: OpenOrder = {
      id: randomUUID(), account: req.account, symbol: req.symbol, side: req.side, heldUnits: req.units.toString(),
      limitPrice: req.limitPrice ?? null, forOpen, priceAtPlacing: Math.round(ref * 100) / 100, status: "placing", createdAt: now.toISOString(),
    };
    orders.push(o);
    const token = req.side === "buy" ? cfg.tokens.usd.id : cfg.tokens.stocks[req.symbol]!.id;
    const units = Number(req.units);
    try {
      await run(
        new TransferTransaction().addApprovedTokenTransfer(token, req.account, -units).addTokenTransfer(token, cfg.escrow, units),
        `closedbell:open:${o.id.slice(0, 8)}:hold`,
        (txId) => { o.escrowTxId = txId; },
      );
    } catch (e) {
      const status = (e as { status?: { toString(): string } }).status?.toString();
      orders = orders.filter((x) => x.id !== o.id);
      save();
      throw new Error(status ? pullError(status, req.side === "buy" ? "cbUSD" : `m${req.symbol}`) : e instanceof Error ? e.message : String(e));
    }
    o.status = "waiting";
    save();
    announce(o, "placed");
    return o;
  });
}

export async function cancelOpenOrder(id: string, account: string, now = new Date()): Promise<OpenOrder> {
  return exclusive(async () => {
    const o = orders.find((x) => x.id === id && x.account === account);
    if (!o) throw new Error("no such order");
    if (o.status !== "waiting") throw new Error(`this order is ${o.status}`);
    if (Date.parse(o.forOpen) - now.getTime() < OPEN_RULES.cutoffMin * 60_000) throw new Error("too close to the open to cancel; it fills or refunds at the open");
    await refund(o, "cancelled by you", "cancelled");
    return o;
  });
}

async function refund(o: OpenOrder, reason: string, final: "refunded" | "cancelled") {
  const cfg = config();
  const token = o.side === "buy" ? cfg.tokens.usd.id : cfg.tokens.stocks[o.symbol]!.id;
  const units = Number(o.heldUnits);
  o.status = "refunding";
  o.reason = reason;
  await run(
    new TransferTransaction().addTokenTransfer(token, cfg.escrow, -units).addTokenTransfer(token, o.account, units),
    `closedbell:open:${o.id.slice(0, 8)}:refund`,
    (txId) => { o.refundTxId = txId; },
  );
  o.status = final;
  o.doneAt = new Date().toISOString();
  save();
  announce(o, final);
}

// ---- the open ----

async function fill(o: OpenOrder, openPrice: number) {
  const cfg = config();
  const stock = cfg.tokens.stocks[o.symbol]!;
  const usdTok = cfg.tokens.usd;
  const held = heldAmount(cfg, o);
  const r = settleAtOpen(o, held, openPrice);
  o.openPrice = Math.round(openPrice * 1e4) / 1e4;
  o.price = Math.round(r.price * 1e4) / 1e4;
  if (!r.fill) return refund(o, r.reason, "refunded");

  const stockUnits = Math.floor(r.tokens * 10 ** stock.decimals);
  const usdUnits = Math.floor(r.usd * 10 ** usdTok.decimals);
  const vault = await balancesOf(cfg.vault, { fresh: true });
  const short = o.side === "buy" ? (vault.stocks[o.symbol] ?? 0) < r.tokens : vault.usd < r.usd;
  if (short) return refund(o, "the desk couldn't deliver at the open; nothing was charged", "refunded");

  o.status = "filling";
  o.tokens = stockUnits / 10 ** stock.decimals;
  o.usd = usdUnits / 10 ** usdTok.decimals;
  const tx = new TransferTransaction();
  if (o.side === "buy") {
    tx.addTokenTransfer(usdTok.id, cfg.escrow, -usdUnits).addTokenTransfer(usdTok.id, cfg.vault, usdUnits)
      .addTokenTransfer(stock.id, cfg.vault, -stockUnits).addTokenTransfer(stock.id, o.account, stockUnits);
  } else {
    tx.addTokenTransfer(stock.id, cfg.escrow, -stockUnits).addTokenTransfer(stock.id, cfg.vault, stockUnits)
      .addTokenTransfer(usdTok.id, cfg.vault, -usdUnits).addTokenTransfer(usdTok.id, o.account, usdUnits);
  }
  const txId = await run(tx, `closedbell:open:${o.id.slice(0, 8)}:fill`, (id) => { o.fillTxId = id; });
  booked(o, txId, new Date().toISOString());
}

/** A settled fill goes to the books like any other trade: its spread is the fee over the opening price. */
function booked(o: OpenOrder, txId: string, at: string) {
  o.status = "filled";
  o.doneAt = at;
  save();
  const event: FillEvent = {
    quoteId: `open:${o.id}`, symbol: o.symbol, side: o.side, tokens: o.tokens!, price: o.price!,
    notionalUsd: o.usd!, fairValue: o.openPrice!, taker: o.account, txId, consensusAt: at,
  };
  try { bus.emitTyped("fill", event); } catch (e) { console.error("open fill listener failed:", e); }
  void publish("fill", { ...event, atOpen: true }).catch(() => {});
  announce(o, "filled");
}

/** Finishes anything a restart interrupted, by asking the mirror node what happened. */
async function reconcile(o: OpenOrder) {
  const txId = o.status === "placing" ? o.escrowTxId : o.status === "filling" ? o.fillTxId : o.refundTxId;
  let result = txId ? await mirrorResult(txId) : "FAILED";
  if (result === null) {
    // Not on the mirror node: once the transaction's 120 s validity window is long past, it never reached consensus.
    const start = Number(txId!.split("-")[1]);
    if (Date.now() / 1000 > start + 120 + 300) result = "FAILED";
    else return;
  }
  if (o.status === "placing") { o.status = result === "SUCCESS" ? "waiting" : "failed"; if (result !== "SUCCESS") o.reason = "the hold didn't go through"; save(); return; }
  if (o.status === "filling") {
    if (result === "SUCCESS") booked(o, txId!, new Date().toISOString());
    else { o.status = "waiting"; o.attempts = (o.attempts ?? 0) + 1; save(); }
    return;
  }
  if (result === "SUCCESS") { o.status = o.reason === "cancelled by you" ? "cancelled" : "refunded"; o.doneAt = new Date().toISOString(); save(); announce(o, o.status); }
  else { o.status = "waiting"; save(); }
}

let lastError: { at: string; message: string } | null = null;

export async function tickOpenOrders(now = new Date()): Promise<string[]> {
  return exclusive(async () => {
    const done: string[] = [];
    for (const o of orders.filter((x) => x.status === "placing" || x.status === "filling" || x.status === "refunding")) {
      await reconcile(o).catch(() => {});
    }
    const waiting = orders.filter((o) => o.status === "waiting" && Date.parse(o.forOpen) <= now.getTime());
    const states = new Map<string, MarketState>();
    for (const o of waiting) {
      try {
        const m = states.get(o.symbol) ?? (await marketState(o.symbol, now));
        states.set(o.symbol, m);
        if (m.unitAnomaly) { await refund(o, "the stock moved like a split or dividend at the open; nothing was charged", "refunded"); done.push(`${o.id} refunded`); continue; }
        if ((o.attempts ?? 0) >= 3) { await refund(o, "the fill kept failing on-chain; nothing was charged", "refunded"); done.push(`${o.id} refunded`); continue; }
        if (!openReached(m, o.forOpen)) {
          if (now.getTime() - Date.parse(o.forOpen) > OPEN_RULES.giveUpMin * 60_000) { await refund(o, "no live price arrived after the open; nothing was charged", "refunded"); done.push(`${o.id} refunded`); }
          continue;
        }
        await fill(o, m.referencePrice * m.sharesPerToken);
        done.push(`${o.id} ${o.status}`);
      } catch (e) {
        lastError = { at: now.toISOString(), message: e instanceof Error ? e.message.slice(0, 200) : String(e) };
        console.warn(`open order ${o.id}:`, lastError.message);
      }
    }
    return done;
  });
}

let timer: NodeJS.Timeout | null = null;
export function startOpenOrders(): boolean {
  if (timer || !networkConfig()?.escrow) return false;
  timer = setInterval(() => void tickOpenOrders().then((d) => d.length && console.log(`open orders: ${d.join(", ")}`)).catch(() => {}), OPEN_RULES.checkEverySec * 1000);
  timer.unref();
  return true;
}

export function openOrdersSummary() {
  const cfg = networkConfig();
  const waiting = orders.filter((o) => o.status === "waiting");
  return {
    enabled: !!cfg?.escrow,
    escrow: cfg?.escrow ?? null,
    feeBps: OPEN_RULES.feeBps,
    minUsd: OPEN_RULES.minUsd,
    maxUsd: OPEN_RULES.maxUsd,
    cutoffMin: OPEN_RULES.cutoffMin,
    waiting: SYMBOLS.map((s) => ({ symbol: s, buys: waiting.filter((o) => o.symbol === s && o.side === "buy").length, sells: waiting.filter((o) => o.symbol === s && o.side === "sell").length })).filter((r) => r.buys || r.sells),
    recent: orders.filter((o) => o.status === "filled" || o.status === "refunded").slice(-10).reverse().map((o) => ({ symbol: o.symbol, side: o.side, status: o.status, openPrice: o.openPrice ?? null, price: o.price ?? null, usd: o.usd ?? null, tokens: o.tokens ?? null, at: o.doneAt ?? null, txId: o.fillTxId ?? o.refundTxId ?? null })),
    lastError,
  };
}
