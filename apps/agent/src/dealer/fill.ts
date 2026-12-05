/**
 * Atomic fills. One TransferTransaction swaps cbUSD and a stock token between a taker and the vault:
 *   prepareFill  → the desk builds, freezes and vault-signs the swap (taker is the fee payer)
 *   taker signs locally
 *   submitFill   → the desk checks the bytes are exactly what it prepared and executes them, or
 *   confirmFill  → the taker submitted it themselves; the desk checks the settled record on the mirror node.
 * One fill per quote. Amounts are integer units rounded in the desk's favour.
 */
import {
  AccountId,
  Hbar,
  PrecheckStatusError,
  ReceiptStatusError,
  Status,
  Timestamp,
  Transaction,
  TransactionId,
  TransactionReceiptQuery,
  TransferTransaction,
} from "@hashgraph/sdk";
import { balancesOf, invalidateBalances, type AccountBalances } from "../chain/balances.js";
import { deskAccountId, deskKey, env, executionBlocked, networkConfig, type NetworkConfig } from "../config.js";
import { canonicalTxId, deskClient, MIRROR, parseKey } from "../hedera/client.js";
import { publish, type Published } from "../hedera/hcs.js";
import { bus, type FillEvent } from "./events.js";
import type { Quote, TakerSide } from "./quote.js";

type FirmQuote = Extract<Quote, { ok: true }>;
export type Refusal = { ok: false; reason: string };

/** Consensus nodes the frozen bytes are valid for (0.0.3-0.0.5 exist on testnet and mainnet; the taker SDK pins the same set). */
export const FILL_NODES = ["0.0.3", "0.0.4", "0.0.5"] as const;
const MAX_FEE = new Hbar(1);
const MIN_VALID_SEC = 15; // Hedera rejects validDuration below 15 s
const MAX_VALID_SEC = 180;
const MIN_REMAINING_MS = 5_000; // too close to expiry to sign, submit and reach consensus
const CLOCK_SKEW_MS = 1_000; // validStart slightly in the past so nodes never see it in the future
const RETAIN_MS = 15 * 60_000;

export interface FillSummary {
  quoteId: string;
  symbol: string;
  side: TakerSide;
  taker: string;
  vault: string;
  tokens: number;
  notionalUsd: number;
  price: number;
  fairValue: number;
  stockTokenId: string;
  usdTokenId: string;
  stockUnits: string;
  usdUnits: string;
  transactionId: string;
  nodeAccountIds: string[];
  validDurationSec: number;
  maxFeeHbar: number;
  memo: string;
}

export type PrepareResult = { ok: true; txBase64: string; expiresAt: string; summary: FillSummary } | Refusal;
export type SettleResult = { ok: true; fill: FillEvent; hashscan: string } | Refusal;

export interface MirrorTransaction {
  name: string;
  result: string;
  transaction_id: string;
  consensus_timestamp: string;
  memo_base64: string;
  node: string | null;
  scheduled: boolean;
  nonce: number;
  valid_duration_seconds: string;
  max_fee: string;
  transfers: { account: string; amount: number }[];
  nft_transfers?: unknown[];
  token_transfers?: { token_id: string; account: string; amount: number; is_approval?: boolean }[];
}

/** Hedera outcome of a submission. `final` = reached consensus (or never left the desk), safe to release. */
export class SettlementError extends Error {
  constructor(readonly status: string, readonly final: boolean) {
    super(status);
  }
}

export interface FillDeps {
  config: () => NetworkConfig | null;
  lookup: (quoteId: string) => Quote | null | Promise<Quote | null>;
  balances: (account: string, options?: { fresh?: boolean }) => Promise<AccountBalances>;
  sign: (tx: TransferTransaction) => unknown;
  /** Executes the fully signed swap; resolves with the consensus time (ISO) on SUCCESS. */
  execute: (tx: Transaction) => Promise<string>;
  publish: (kind: string, payload: Record<string, unknown>) => Promise<Published>;
  mirror: (canonicalTxId: string) => Promise<MirrorTransaction[]>;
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

interface Leg { token: string; account: string; amount: bigint }

interface Prepared {
  txBase64: string;
  txId: string; // canonical mirror form
  bodies: Buffer[];
  legs: Leg[];
  stockUnits: bigint;
  usdUnits: bigint;
  stockDecimals: number;
  usdDecimals: number;
  validEnd: number;
  summary: FillSummary;
}

interface Reservation {
  stage: "preparing" | "prepared" | "submitting" | "pending" | "settled";
  taker: string;
  quote: FirmQuote;
  createdAt: number;
  prepared?: Prepared;
  settled?: { fill: FillEvent; hashscan: string };
}

const refuse = (reason: string): Refusal => ({ ok: false, reason });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const legKey = (token: string, account: string, amount: bigint | number) => `${token}|${account}|${amount}`;
const wholeUnits = (balance: number | undefined, decimals: number) => BigInt(Math.round((balance ?? 0) * 10 ** decimals));

function swapLegs(q: FirmQuote, cfg: NetworkConfig, taker: string) {
  const stock = cfg.tokens.stocks[q.symbol];
  if (!stock) return refuse(`no token for ${q.symbol}`);
  const usd = cfg.tokens.usd;
  const buy = q.side === "buy";
  let usdUnits: bigint, stockUnits: bigint;
  try {
    // BUY: taker pays cbUSD (round up), receives tokens (round down). SELL: the opposite.
    usdUnits = toUnits(q.notionalUsd, usd.decimals, buy);
    stockUnits = toUnits(q.tokens, stock.decimals, !buy);
  } catch {
    return refuse("quote has an invalid size");
  }
  if (usdUnits <= 0n || stockUnits <= 0n) return refuse("quote rounds to zero on-chain");
  if (usdUnits > BigInt(Number.MAX_SAFE_INTEGER) || stockUnits > BigInt(Number.MAX_SAFE_INTEGER)) return refuse("quote too large");
  const cashToVault = buy ? usdUnits : -usdUnits;
  const stockToTaker = buy ? stockUnits : -stockUnits;
  const legs: Leg[] = [
    { token: usd.id, account: taker, amount: -cashToVault },
    { token: usd.id, account: cfg.vault, amount: cashToVault },
    { token: stock.id, account: cfg.vault, amount: -stockToTaker },
    { token: stock.id, account: taker, amount: stockToTaker },
  ];
  return { ok: true as const, legs, usdUnits, stockUnits, stock, usd };
}

/** What the vault pays out if a prepared fill settles. */
function vaultOutflow(p: Prepared, vault: string) {
  return p.legs.filter((l) => l.account === vault && l.amount < 0).map((l) => ({ token: l.token, units: -l.amount }));
}

function sameBodies(tx: Transaction, p: Prepared) {
  let incoming;
  try {
    incoming = tx.signableNodeBodyBytesList;
  } catch {
    return false;
  }
  return incoming.length === p.bodies.length &&
    incoming.every((b, i) => Buffer.from(b.signableTransactionBodyBytes).equals(p.bodies[i]));
}

function mirrorMismatch(row: MirrorTransaction, p: Prepared, vault: string): string | null {
  if (row.name !== "CRYPTOTRANSFER") return "not a token transfer";
  if (Buffer.from(row.memo_base64 ?? "", "base64").toString("utf8") !== p.summary.memo) return "memo differs";
  if (row.node && !p.summary.nodeAccountIds.includes(row.node)) return "submitted to an unexpected node";
  if (row.valid_duration_seconds !== String(p.summary.validDurationSec)) return "validity window differs";
  if (row.max_fee !== new Hbar(p.summary.maxFeeHbar).toTinybars().toString()) return "max fee differs";
  if (row.nft_transfers?.length) return "unexpected NFT transfers";
  if (row.transfers.some((t) => t.account === vault && t.amount < 0)) return "unexpected HBAR debit from the vault";
  const tokens = row.token_transfers ?? [];
  if (tokens.some((t) => t.is_approval)) return "unexpected allowance transfer";
  const got = tokens.map((t) => legKey(t.token_id, t.account, t.amount)).sort();
  const want = p.legs.map((l) => legKey(l.token, l.account, l.amount)).sort();
  if (got.length !== want.length || got.some((k, i) => k !== want[i])) return "token transfers differ from the prepared fill";
  return null;
}

function consensusIso(ts: string) {
  const [s, ns = "0"] = ts.split(".");
  return new Date(Number(s) * 1000 + Math.floor(Number(ns.padEnd(9, "0")) / 1e6)).toISOString();
}

// ---------------------------------------------------------------- default (live testnet) dependencies

let vaultSigner: ReturnType<typeof parseKey> | null = null;

async function signAsVault(tx: TransferTransaction) {
  const cfg = networkConfig();
  const key = deskKey();
  if (!cfg || !key || deskAccountId() !== cfg.vault) throw new Error("vault signing key is not configured for the configured vault");
  vaultSigner ??= parseKey(key);
  await tx.sign(vaultSigner);
}

async function executeOnTestnet(tx: Transaction): Promise<string> {
  const cfg = networkConfig();
  const client = deskClient();
  if (!cfg || executionBlocked(cfg) || !client || client.operatorAccountId?.toString() !== cfg.vault) {
    throw new SettlementError(`vault client is not configured for ${env.HEDERA_NETWORK}`, true);
  }
  const txId = tx.transactionId!;
  let receiptStatus: Status;
  try {
    const response = await tx.execute(client);
    receiptStatus = (await response.getReceipt(client)).status;
  } catch (e) {
    if (e instanceof ReceiptStatusError) throw new SettlementError(e.status.toString(), true);
    if (e instanceof PrecheckStatusError && e.status !== Status.DuplicateTransaction) {
      // Never reached consensus, but the signed bytes stay valid until the window closes.
      throw new SettlementError(e.status.toString(), false);
    }
    if (!(e instanceof PrecheckStatusError)) throw e; // unknown outcome
    // DUPLICATE_TRANSACTION: an earlier attempt got through; read its receipt.
    try {
      receiptStatus = (await new TransactionReceiptQuery().setTransactionId(txId).execute(client)).status;
    } catch (re) {
      if (re instanceof ReceiptStatusError) throw new SettlementError(re.status.toString(), true);
      throw re;
    }
  }
  if (receiptStatus !== Status.Success) throw new SettlementError(receiptStatus.toString(), true);
  return new Date().toISOString(); // refined from the mirror record by callers that need exact consensus time
}

async function mirrorTransactions(canonical: string): Promise<MirrorTransaction[]> {
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/transactions/${canonical}`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  return ((await res.json()) as { transactions?: MirrorTransaction[] }).transactions ?? [];
}

const defaults: FillDeps = {
  config: networkConfig,
  lookup: async (id) => (await import("./desk.js")).issuedQuote(id),
  balances: balancesOf,
  sign: signAsVault,
  execute: executeOnTestnet,
  publish,
  mirror: mirrorTransactions,
};

// ---------------------------------------------------------------- service

export function createFillService(overrides: Partial<FillDeps> = {}) {
  const deps: FillDeps = { ...defaults, ...overrides };
  const reservations = new Map<string, Reservation>();

  function executionConfig(): NetworkConfig | Refusal {
    const cfg = deps.config();
    if (!cfg) return refuse("network config missing");
    const blocked = executionBlocked(cfg);
    return blocked ? refuse(blocked) : cfg;
  }

  function prune(now: number) {
    for (const [id, r] of reservations) {
      if (r.stage !== "submitting" && now - r.createdAt > RETAIN_MS) reservations.delete(id);
    }
  }

  function preparedResult(p: Prepared): PrepareResult {
    return { ok: true, txBase64: p.txBase64, expiresAt: new Date(p.validEnd).toISOString(), summary: p.summary };
  }

  function stageRefusal(r: Reservation): Refusal | null {
    switch (r.stage) {
      case "settled": return refuse("quote already filled");
      case "submitting": return refuse("fill is already being submitted");
      case "preparing": return refuse("fill is already being prepared");
      default: return null;
    }
  }

  /** Vault outflows already promised to other live, unsettled fills. */
  function reservedOut(token: string, except: Reservation, now: number) {
    let total = 0n;
    for (const r of reservations.values()) {
      if (r === except || !r.prepared || r.stage === "settled" || r.prepared.validEnd <= now) continue;
      for (const o of vaultOutflow(r.prepared, r.prepared.summary.vault)) if (o.token === token) total += o.units;
    }
    return total;
  }

  async function prepareFill(quoteId: string, takerAccountId: string): Promise<PrepareResult> {
    prune(Date.now());
    const cfg = executionConfig();
    if ("ok" in cfg) return cfg;
    let taker: string;
    try {
      taker = AccountId.fromString(String(takerAccountId).trim()).toString();
    } catch {
      return refuse("invalid taker account id");
    }
    if (taker === cfg.vault || taker === cfg.issuer) return refuse(`this wallet is the desk's own ${taker === cfg.vault ? "vault" : "issuer"} account, which can't trade with itself; switch to another account in your wallet`);

    let q: Quote | null;
    try {
      q = await deps.lookup(String(quoteId));
    } catch (e) {
      return refuse(`quote lookup failed: ${message(e)}`);
    }
    if (!q) return refuse("unknown quote");
    if (!q.ok) return refuse("quote was refused");

    const existing = reservations.get(quoteId);
    if (existing) {
      const blocked = stageRefusal(existing);
      if (blocked) return blocked;
      if (existing.taker !== taker) return refuse("quote is reserved by another taker");
      if (existing.prepared!.validEnd <= Date.now()) return refuse("quote expired");
      return preparedResult(existing.prepared!); // same authorization, same bytes
    }

    const expires = Date.parse(q.expiresAt);
    if (!(expires - Date.now() >= MIN_REMAINING_MS)) return refuse("quote expired");
    const swap = swapLegs(q, cfg, taker);
    if (!swap.ok) return swap;

    // Reserve synchronously so concurrent requests for the same quote cannot both prepare.
    const r: Reservation = { stage: "preparing", taker, quote: q, createdAt: Date.now() };
    reservations.set(quoteId, r);
    try {
      const inventory = await deps.balances(cfg.vault, { fresh: true });
      const now = Date.now();
      if (!(expires - now >= MIN_REMAINING_MS)) throw refuse("quote expired");
      const [outToken, outUnits, have, decimals, label] = q.side === "buy"
        ? [swap.stock.id, swap.stockUnits, wholeUnits(inventory.stocks[q.symbol], swap.stock.decimals), swap.stock.decimals, swap.stock.symbol]
        : [swap.usd.id, swap.usdUnits, wholeUnits(inventory.usd, swap.usd.decimals), swap.usd.decimals, swap.usd.symbol];
      const available = have - reservedOut(outToken, r, now);
      if (available < outUnits) {
        throw refuse(`vault can deliver ${Number(available) / 10 ** decimals} ${label}; the quote needs ${Number(outUnits) / 10 ** decimals}`);
      }

      const duration = Math.min(MAX_VALID_SEC, Math.max(MIN_VALID_SEC, Math.floor((expires - now) / 1000)));
      const validStart = Math.min(now - CLOCK_SKEW_MS, expires - duration * 1000);
      const txId = TransactionId.withValidStart(AccountId.fromString(taker), Timestamp.fromDate(new Date(validStart)));
      const memo = `closedbell:${quoteId}`;
      const tx = new TransferTransaction()
        .setTransactionId(txId)
        .setNodeAccountIds(FILL_NODES.map((n) => AccountId.fromString(n)))
        .setTransactionValidDuration(duration)
        .setMaxTransactionFee(MAX_FEE)
        .setTransactionMemo(memo);
      for (const leg of swap.legs) tx.addTokenTransfer(leg.token, leg.account, Number(leg.amount));
      tx.freeze();
      await deps.sign(tx);

      const p: Prepared = {
        txBase64: Buffer.from(tx.toBytes()).toString("base64"),
        txId: canonicalTxId(txId.toString())!,
        bodies: tx.signableNodeBodyBytesList.map((b) => Buffer.from(b.signableTransactionBodyBytes)),
        legs: swap.legs,
        stockUnits: swap.stockUnits,
        usdUnits: swap.usdUnits,
        stockDecimals: swap.stock.decimals,
        usdDecimals: swap.usd.decimals,
        validEnd: validStart + duration * 1000,
        summary: {
          quoteId, symbol: q.symbol, side: q.side, taker, vault: cfg.vault,
          tokens: Number(swap.stockUnits) / 10 ** swap.stock.decimals,
          notionalUsd: Number(swap.usdUnits) / 10 ** swap.usd.decimals,
          price: q.price, fairValue: q.fairValue,
          stockTokenId: swap.stock.id, usdTokenId: swap.usd.id,
          stockUnits: swap.stockUnits.toString(), usdUnits: swap.usdUnits.toString(),
          transactionId: txId.toString(), nodeAccountIds: [...FILL_NODES], validDurationSec: duration,
          maxFeeHbar: MAX_FEE.toBigNumber().toNumber(), memo,
        },
      };
      r.prepared = p;
      r.stage = "prepared";
      return preparedResult(p);
    } catch (e) {
      reservations.delete(quoteId);
      if (e && typeof e === "object" && (e as Refusal).ok === false) return e as Refusal;
      return refuse(`could not prepare fill: ${message(e)}`);
    }
  }

  async function settle(quoteId: string, r: Reservation, consensusAt: string): Promise<SettleResult> {
    const p = r.prepared!;
    const fill: FillEvent = {
      quoteId,
      symbol: r.quote.symbol,
      side: r.quote.side,
      tokens: Number(p.stockUnits) / 10 ** p.stockDecimals,
      price: r.quote.price,
      notionalUsd: Number(p.usdUnits) / 10 ** p.usdDecimals,
      fairValue: r.quote.fairValue,
      taker: r.taker,
      txId: p.summary.transactionId,
      consensusAt,
    };
    const network = deps.config()?.network ?? "testnet";
    const hashscan = `https://hashscan.io/${network}/transaction/${p.txId}`;
    r.stage = "settled";
    r.settled = { fill, hashscan };
    invalidateBalances();
    try {
      bus.emitTyped("fill", fill);
    } catch (e) {
      console.error("fill listener failed:", message(e));
    }
    try {
      await deps.publish("fill", { ...fill });
    } catch (e) {
      console.error("fill tape publish failed:", message(e));
    }
    return { ok: true, fill, hashscan };
  }

  async function submitFill(quoteId: string, signedTxBase64: string): Promise<SettleResult> {
    const r = reservations.get(quoteId);
    if (!r?.prepared) return refuse("no prepared fill for this quote");
    const blocked = stageRefusal(r);
    if (blocked) return blocked;
    const p = r.prepared;
    const now = Date.now();
    if (now >= Date.parse(r.quote.expiresAt) || now >= p.validEnd) return refuse("quote expired");

    let tx: Transaction;
    try {
      tx = Transaction.fromBytes(Buffer.from(String(signedTxBase64), "base64"));
    } catch {
      return refuse("malformed transaction bytes");
    }
    if (!(tx instanceof TransferTransaction) || canonicalTxId(tx.transactionId?.toString() ?? "") !== p.txId ||
        tx.transactionMemo !== p.summary.memo || !sameBodies(tx, p)) {
      return refuse("transaction differs from the prepared fill");
    }

    r.stage = "submitting";
    let consensusAt: string;
    try {
      consensusAt = await deps.execute(tx);
    } catch (e) {
      if (e instanceof SettlementError && e.final) {
        reservations.delete(quoteId); // reached consensus and failed: the quote is free again
        return refuse(e.status);
      }
      r.stage = "pending"; // outcome unknown: only the original authorization may be retried
      return refuse(e instanceof SettlementError
        ? `${e.status}: retry with the same signed transaction`
        : "submission outcome unknown: retry with the same signed transaction or confirm by transaction id");
    }
    return settle(quoteId, r, consensusAt);
  }

  async function confirmFill(quoteId: string, transactionId: string): Promise<SettleResult> {
    const r = reservations.get(quoteId);
    if (!r?.prepared) return refuse("no prepared fill for this quote");
    const p = r.prepared;
    const canonical = canonicalTxId(String(transactionId));
    if (!canonical || canonical !== p.txId) return refuse("transaction id does not match the prepared fill");
    if (r.stage === "settled") return { ok: true, ...r.settled! };
    if (r.stage === "submitting") return refuse("fill is being submitted by the desk");

    let rows: MirrorTransaction[];
    try {
      rows = await deps.mirror(canonical);
    } catch (e) {
      return refuse(`mirror node unavailable: ${message(e)}`);
    }
    const row = rows.find((t) => canonicalTxId(t.transaction_id) === canonical && !t.scheduled && !t.nonce);
    if (!row) return refuse("transaction not on the mirror node yet; retry in a few seconds");

    // Re-read the stage: a concurrent submit or confirm may have finished while we waited.
    const stage = r.stage as Reservation["stage"];
    if (stage === "settled") return { ok: true, ...r.settled! };
    if (stage !== "prepared" && stage !== "pending") return refuse("fill is being submitted by the desk");
    if (row.result !== "SUCCESS") {
      if (reservations.get(quoteId) === r) reservations.delete(quoteId);
      return refuse(row.result);
    }
    const mismatch = mirrorMismatch(row, p, p.summary.vault);
    if (mismatch) return refuse(`settled transaction does not match: ${mismatch}`);
    return settle(quoteId, r, consensusIso(row.consensus_timestamp));
  }

  /**
   * Wallet fills by allowance: the taker has approved the vault (in their own wallet) to move exactly
   * what they pay; the vault builds, signs, pays for and executes the whole swap at once, pulling the
   * taker's side with an approved transfer. For sells, `sellUnits` is the exact stock amount approved:
   * the desk pulls it and pays units × quoted bid, rounded down.
   */
  async function pullFill(quoteId: string, takerAccountId: string, opts: { sellUnits?: bigint } = {}): Promise<SettleResult> {
    prune(Date.now());
    const cfg = executionConfig();
    if ("ok" in cfg) return cfg;
    let taker: string;
    try {
      taker = AccountId.fromString(String(takerAccountId).trim()).toString();
    } catch {
      return refuse("invalid taker account id");
    }
    if (taker === cfg.vault || taker === cfg.issuer) return refuse(`this wallet is the desk's own ${taker === cfg.vault ? "vault" : "issuer"} account, which can't trade with itself; switch to another account in your wallet`);
    let q: Quote | null;
    try {
      q = await deps.lookup(String(quoteId));
    } catch (e) {
      return refuse(`quote lookup failed: ${message(e)}`);
    }
    if (!q) return refuse("unknown quote");
    if (!q.ok) return refuse("quote was refused");
    if (reservations.has(quoteId)) return refuse("quote already used");
    const expires = Date.parse(q.expiresAt);
    if (!(expires - Date.now() >= 1_000)) return refuse("quote expired");

    const swap = swapLegs(q, cfg, taker);
    if (!swap.ok) return swap;
    let { legs, usdUnits, stockUnits } = swap;
    if (q.side === "sell" && opts.sellUnits !== undefined) {
      if (opts.sellUnits <= 0n) return refuse("nothing to sell");
      stockUnits = opts.sellUnits;
      try {
        usdUnits = toUnits((Number(stockUnits) / 10 ** swap.stock.decimals) * q.price, swap.usd.decimals, false);
      } catch {
        return refuse("sale rounds to zero");
      }
      legs = [
        { token: swap.usd.id, account: taker, amount: usdUnits },
        { token: swap.usd.id, account: cfg.vault, amount: -usdUnits },
        { token: swap.stock.id, account: cfg.vault, amount: stockUnits },
        { token: swap.stock.id, account: taker, amount: -stockUnits },
      ];
    }

    const r: Reservation = { stage: "submitting", taker, quote: q, createdAt: Date.now() };
    reservations.set(quoteId, r);
    let consensusAt: string;
    try {
      const inventory = await deps.balances(cfg.vault, { fresh: true });
      const now = Date.now();
      const [outToken, outUnits, have, decimals, label] = q.side === "buy"
        ? [swap.stock.id, stockUnits, wholeUnits(inventory.stocks[q.symbol], swap.stock.decimals), swap.stock.decimals, swap.stock.symbol]
        : [swap.usd.id, usdUnits, wholeUnits(inventory.usd, swap.usd.decimals), swap.usd.decimals, swap.usd.symbol];
      if (have - reservedOut(outToken, r, now) < outUnits) {
        throw refuse(`vault can't deliver ${Number(outUnits) / 10 ** decimals} ${label} right now`);
      }
      const txId = TransactionId.generate(AccountId.fromString(cfg.vault));
      const memo = `closedbell:${quoteId}`;
      const tx = new TransferTransaction()
        .setTransactionId(txId)
        .setNodeAccountIds(FILL_NODES.map((n) => AccountId.fromString(n)))
        .setTransactionValidDuration(MAX_VALID_SEC)
        .setMaxTransactionFee(MAX_FEE)
        .setTransactionMemo(memo);
      for (const leg of legs) {
        if (leg.account === taker && leg.amount < 0n) tx.addApprovedTokenTransfer(leg.token, leg.account, Number(leg.amount));
        else tx.addTokenTransfer(leg.token, leg.account, Number(leg.amount));
      }
      tx.freeze();
      await deps.sign(tx);
      r.prepared = {
        txBase64: "", txId: canonicalTxId(txId.toString())!, bodies: [], legs, stockUnits, usdUnits,
        stockDecimals: swap.stock.decimals, usdDecimals: swap.usd.decimals, validEnd: now + MAX_VALID_SEC * 1000,
        summary: {
          quoteId, symbol: q.symbol, side: q.side, taker, vault: cfg.vault,
          tokens: Number(stockUnits) / 10 ** swap.stock.decimals, notionalUsd: Number(usdUnits) / 10 ** swap.usd.decimals,
          price: q.price, fairValue: q.fairValue, stockTokenId: swap.stock.id, usdTokenId: swap.usd.id,
          stockUnits: stockUnits.toString(), usdUnits: usdUnits.toString(), transactionId: txId.toString(),
          nodeAccountIds: [...FILL_NODES], validDurationSec: MAX_VALID_SEC, maxFeeHbar: MAX_FEE.toBigNumber().toNumber(), memo,
        },
      };
      consensusAt = await deps.execute(tx);
    } catch (e) {
      if (e && typeof e === "object" && (e as Refusal).ok === false) {
        reservations.delete(quoteId);
        return e as Refusal;
      }
      if (e instanceof SettlementError && e.final) {
        reservations.delete(quoteId);
        return refuse(pullFailure(e.status, q.symbol, q.side));
      }
      // Outcome unknown: look the transaction up shortly and book it if it settled.
      r.stage = "pending";
      const p = r.prepared;
      if (p) setTimeout(() => void reconcilePull(quoteId, r).catch(() => {}), 8_000);
      return refuse("settlement outcome unknown; check Activity in a minute");
    }
    return settle(quoteId, r, consensusAt);
  }

  async function reconcilePull(quoteId: string, r: Reservation) {
    const p = r.prepared!;
    const rows = await deps.mirror(p.txId);
    const row = rows.find((t) => canonicalTxId(t.transaction_id) === p.txId && !t.scheduled && !t.nonce);
    if (!row) return;
    if (row.result === "SUCCESS" && r.stage === "pending") await settle(quoteId, r, consensusIso(row.consensus_timestamp));
    else if (row.result !== "SUCCESS") reservations.delete(quoteId);
  }

  return { prepareFill, submitFill, confirmFill, pullFill };
}

/** Plain-language reason for a failed allowance swap. */
export function pullFailure(status: string, symbol: string, side: TakerSide): string {
  const paying = side === "buy" ? "cbUSD" : `m${symbol}`;
  if (/ALLOWANCE/.test(status)) return `The approval in your wallet doesn't cover this trade. Approve the ${paying} amount and try again.`;
  if (status === "INSUFFICIENT_TOKEN_BALANCE") return `Your wallet doesn't hold enough ${paying}.`;
  if (status === "TOKEN_NOT_ASSOCIATED_TO_ACCOUNT") return `Your account isn't set up to hold ${side === "buy" ? `m${symbol}` : "cbUSD"} yet.`;
  if (status === "ACCOUNT_FROZEN_FOR_TOKEN" || status === "ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN") return "This token isn't enabled for your account.";
  return status;
}

const live = createFillService();
export const prepareFill = live.prepareFill;
export const submitFill = live.submitFill;
export const confirmFill = live.confirmFill;
export const pullFill = live.pullFill;
