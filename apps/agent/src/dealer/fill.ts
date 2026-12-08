/**
 * Atomic fills on Base. The taker signs an EIP-2612 permit for exactly what they pay (cbUSD for a buy, stock
 * tokens for a sell); the desk then settles the quote with one ClosedBellDesk.fill transaction that pulls the
 * taker's side under that permit and pays out the vault's side. The desk pays the gas. One fill per quote, and
 * the contract refuses a quote id it has already settled. Amounts are integer units rounded in the desk's favour.
 *
 * Stock is created on demand: when a buy needs more tokens than the vault holds (tokens sold back earlier are
 * reused first), the desk creates the shortfall in the vault just before the fill. The quote already checked
 * the buy against the stock's limit.
 */
import { balancesOf, invalidateBalances, type AccountBalances } from "../chain/balances.js";
import { executionBlocked, networkConfig, type NetworkConfig } from "../config.js";
import { desk, idHash, NO_PERMIT, normalize, permitFrom, send, TxFailed, txUrl, type PermitArgs, type Sent } from "../base/chain.js";
import { indexOnTape, type Published } from "../base/notes.js";
import { bus, type FillEvent } from "./events.js";
import type { Quote, TakerSide } from "./quote.js";

type FirmQuote = Extract<Quote, { ok: true }>;
export type Refusal = { ok: false; reason: string };
export type SettleResult = { ok: true; fill: FillEvent; txUrl: string } | Refusal;

const RETAIN_MS = 15 * 60_000;

export interface FillArgs { quoteId: string; taker: string; stock: string; takerBuys: boolean; stockUnits: bigint; usdUnits: bigint; permit: PermitArgs }

export interface FillDeps {
  config: () => NetworkConfig | null;
  lookup: (quoteId: string) => Quote | null | Promise<Quote | null>;
  balances: (account: string, options?: { fresh?: boolean }) => Promise<AccountBalances>;
  /** Sends the settlement; resolves once it has landed. */
  settle: (a: FillArgs) => Promise<Pick<Sent, "hash" | "at">>;
  /** Creates `units` of a stock token in the vault, for a buy the vault doesn't hold enough of. */
  create: (stock: string, units: bigint) => Promise<unknown>;
  index: (kind: string, payload: Record<string, unknown>, txHash: string, at: string) => Published;
}

/** Exact decimal → integer units (no binary float drift), rounding up or down. */
export function toUnits(amount: number, decimals: number, roundUp: boolean): bigint {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("invalid amount");
  const [coefficient, exponent] = amount.toExponential().split("e");
  const digits = coefficient.replace(".", "");
  const shift = Number(exponent) + decimals + 1 - digits.length;
  if (shift >= 0) return BigInt(digits) * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  return (BigInt(digits) + (roundUp ? divisor - 1n : 0n)) / divisor;
}

/** A permit the taker signed: the signature over the message `/api/wallet/permit` handed out. */
export interface SignedPermit { signature: string; value: string; deadline: number }

interface Reservation {
  stage: "submitting" | "pending" | "settled";
  taker: string;
  quote: FirmQuote;
  createdAt: number;
  out: { token: string; units: bigint };
  settled?: { fill: FillEvent; txUrl: string };
}

const refuse = (reason: string): Refusal => ({ ok: false, reason });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const wholeUnits = (balance: number | undefined, decimals: number) => BigInt(Math.round((balance ?? 0) * 10 ** decimals));

const defaults: FillDeps = {
  config: networkConfig,
  lookup: async (id) => (await import("./desk.js")).issuedQuote(id),
  balances: balancesOf,
  settle: (a) =>
    send(`fill ${a.quoteId}`, (o) =>
      desk().fill(idHash(a.quoteId), a.taker, a.stock, a.takerBuys, a.stockUnits, a.usdUnits, a.permit, o)),
  index: (kind, payload, txHash, at) => indexOnTape(kind, payload, txHash, at),
  create: (stock, units) => createStock(stock, units),
};

/** Creates stock tokens in the vault (the desk is the token's issuer on testnet). No cash moves. */
export function createStock(stock: string, units: bigint) {
  return send(`create ${units} units of ${stock}`, (o) => desk().issuerTrade(stock, true, units, 0n, o));
}

export function createFillService(overrides: Partial<FillDeps> = {}) {
  const deps: FillDeps = { ...defaults, ...overrides };
  const reservations = new Map<string, Reservation>();

  function prune(now: number) {
    for (const [id, r] of reservations) {
      if (r.stage === "settled" && now - r.createdAt > RETAIN_MS) reservations.delete(id);
    }
  }

  /** Vault outflows promised to fills that are being submitted right now. */
  function reservedOut(token: string, except: Reservation) {
    let total = 0n;
    for (const r of reservations.values()) {
      if (r !== except && (r.stage === "submitting" || r.stage === "pending") && r.out.token === token) total += r.out.units;
    }
    return total;
  }

  /**
   * Settle a firm quote for `taker`. For sells, `sellUnits` is the exact stock amount the taker signed for: the
   * desk takes it and pays units × quoted bid, rounded down. Without a permit the taker must already have
   * approved the desk for the amount.
   */
  async function pullFill(quoteId: string, takerAddress: string, opts: { sellUnits?: bigint; permit?: SignedPermit } = {}): Promise<SettleResult> {
    prune(Date.now());
    const cfg = deps.config();
    if (!cfg) return refuse("network config missing");
    const blocked = executionBlocked(cfg);
    if (blocked) return refuse(blocked);
    const taker = normalize(takerAddress);
    if (!taker) return refuse("invalid taker address");
    if (taker.toLowerCase() === cfg.vault.toLowerCase() || taker.toLowerCase() === cfg.operator.toLowerCase()) {
      return refuse("this wallet is one of the desk's own addresses, which can't trade with the desk; switch to another account in your wallet");
    }
    let q: Quote | null;
    try {
      q = await deps.lookup(String(quoteId));
    } catch (e) {
      return refuse(`quote lookup failed: ${message(e)}`);
    }
    if (!q) return refuse("unknown quote");
    if (!q.ok) return refuse("quote was refused");
    if (reservations.has(quoteId)) return refuse("quote already used");
    if (!(Date.parse(q.expiresAt) - Date.now() >= 1_000)) return refuse("quote expired");

    const stock = cfg.tokens.stocks[q.symbol];
    if (!stock) return refuse(`no token for ${q.symbol}`);
    const usd = cfg.tokens.usd;
    const buy = q.side === "buy";
    let usdUnits: bigint, stockUnits: bigint;
    try {
      if (!buy && opts.sellUnits !== undefined) {
        if (opts.sellUnits <= 0n) return refuse("nothing to sell");
        stockUnits = opts.sellUnits;
        usdUnits = toUnits((Number(stockUnits) / 10 ** stock.decimals) * q.price, usd.decimals, false);
      } else {
        usdUnits = toUnits(q.notionalUsd, usd.decimals, buy);
        stockUnits = toUnits(q.tokens, stock.decimals, !buy);
      }
    } catch {
      return refuse(buy ? "quote has an invalid size" : "sale rounds to zero");
    }
    if (usdUnits <= 0n || stockUnits <= 0n) return refuse("quote rounds to zero on-chain");

    const paying = buy ? usdUnits : stockUnits;
    let permit = NO_PERMIT;
    if (opts.permit) {
      const value = BigInt(opts.permit.value);
      if (value < paying) return refuse(`the signed approval covers ${value} units; this trade needs ${paying}. Sign again for the new amount.`);
      try {
        permit = permitFrom(opts.permit.signature, value, Number(opts.permit.deadline));
      } catch {
        return refuse("the approval signature is malformed");
      }
    }

    const out = buy ? { token: stock.id, units: stockUnits } : { token: usd.id, units: usdUnits };
    const r: Reservation = { stage: "submitting", taker, quote: q, createdAt: Date.now(), out };
    reservations.set(quoteId, r);
    let sent: Pick<Sent, "hash" | "at">;
    try {
      const inventory = await deps.balances(cfg.vault, { fresh: true });
      const [have, decimals, label] = buy
        ? [wholeUnits(inventory.stocks[q.symbol], stock.decimals), stock.decimals, stock.symbol]
        : [wholeUnits(inventory.usd, usd.decimals), usd.decimals, usd.symbol];
      const short = out.units + reservedOut(out.token, r) - have;
      if (short > 0n && buy) await deps.create(stock.id, short);
      else if (short > 0n) {
        reservations.delete(quoteId);
        return refuse(`vault can't deliver ${Number(out.units) / 10 ** decimals} ${label} right now`);
      }
      sent = await deps.settle({ quoteId, taker, stock: stock.id, takerBuys: buy, stockUnits, usdUnits, permit });
    } catch (e) {
      if (e instanceof TxFailed && !e.final) {
        r.stage = "pending"; // may still land: keep the quote reserved
        return refuse(`submitted, waiting for confirmation: ${e.hash ? txUrl(e.hash) : "no hash"}`);
      }
      reservations.delete(quoteId);
      return refuse(failure(message(e), q.symbol, q.side));
    }

    const fill: FillEvent = {
      quoteId,
      symbol: q.symbol,
      side: q.side,
      tokens: Number(stockUnits) / 10 ** stock.decimals,
      price: q.price,
      notionalUsd: Number(usdUnits) / 10 ** usd.decimals,
      fairValue: q.fairValue,
      taker,
      txId: sent.hash,
      consensusAt: sent.at,
    };
    const link = txUrl(sent.hash);
    r.stage = "settled";
    r.settled = { fill, txUrl: link };
    invalidateBalances();
    try {
      bus.emitTyped("fill", fill);
    } catch (e) {
      console.error("fill listener failed:", message(e));
    }
    try {
      deps.index("fill", { ...fill }, sent.hash, sent.at);
    } catch (e) {
      console.error("fill tape index failed:", message(e));
    }
    return { ok: true, fill, txUrl: link };
  }

  return { pullFill };
}

/** Plain-language reason for a failed settlement. */
export function failure(reason: string, symbol: string, side: TakerSide): string {
  const paying = side === "buy" ? "cbUSD" : `m${symbol}`;
  if (/allowance|underflow|0x11|panic|arithmetic/i.test(reason)) {
    return `The approval you signed doesn't cover this trade, or your wallet doesn't hold enough ${paying}. Check your balance and sign again.`;
  }
  if (/BadSignature|PermitExpired/.test(reason)) return "The approval signature isn't valid for this trade (wrong wallet, network or an old signature). Sign again.";
  if (/VaultShort/.test(reason)) return "The vault can't deliver that much right now.";
  if (/AlreadyUsed/.test(reason)) return "This quote was already settled.";
  return reason;
}

const live = createFillService();
export const pullFill = live.pullFill;
