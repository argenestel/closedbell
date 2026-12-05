/**
 * LP vault NAV and the pure accounting primitives shared by deposits and withdrawals.
 *
 * Book value  = vault cbUSD + Σ stock tokens × fair value, minus cbUSD from deposits that arrived
 *               but have not been confirmed yet (they own no shares until confirmed).
 * Outstanding = cbLP total supply − cbLP held by the vault (treasury), plus cbLP sent in by
 *               withdrawals that have not been confirmed yet (those shares still own their slice).
 *
 * The pending adjustments stop one LP's in-flight deposit or withdrawal from leaking value to
 * whoever settles next. Everything that pays out rounds down, in the vault's favour.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { env, networkConfig, type NetworkConfig } from "../config.js";
import { MIRROR } from "../hedera/client.js";
import { getReference, SYMBOLS, type Symbol } from "../market/reference.js";
import { corporateState } from "../desk/corporate.js";

export type FlowKind = "deposit" | "withdraw";
export const MIN_DEPOSIT_USD = 10;
export const MAX_TRANSFER_AGE_SEC = 15 * 60;
export const EXIT_FEE_BPS = 10;

export function vaultConfig(): NetworkConfig {
  const cfg = networkConfig();
  if (!cfg || cfg.network !== env.HEDERA_NETWORK) throw new Error(`vault config is not for ${env.HEDERA_NETWORK}`);
  return cfg;
}

export async function mirrorJson<T>(path: string): Promise<T> {
  vaultConfig();
  const res = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/${path}`, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) throw new Error("not found on mirror node yet; retry in a few seconds");
  if (!res.ok) throw new Error(`mirror request failed (${res.status})`);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------- journal (processed tx ids)

export interface Settlement {
  kind: FlowKind;
  status: "settled";
  account: string;
  usd: number;
  shares: number;
  navPerShare: number;
  txId: string;
  payoutTxId?: string;
  payoutTxIds: string[];
  cashUsd?: number;
  stocks?: { symbol: string; tokens: number; valueUsd: number }[];
  feeUsd?: number;
  mintTxId?: string;
  burnTxId?: string;
  hcsTxId?: string | null;
  warning?: string;
}
export interface JournalEntry { status: "pending" | "settled"; kind: FlowKind; at: string; outgoing: string[]; error?: string; result?: Settlement }
export interface Journal {
  processed: Record<string, JournalEntry>;
  e2e?: { depositTxId?: string; withdrawTxId?: string; complete?: boolean };
}

const journalPath = () => process.env.VAULT_JOURNAL_PATH ?? resolve(import.meta.dirname, "../../data/vault.json");

export async function readJournal(): Promise<Journal> {
  try {
    const j = JSON.parse(await readFile(journalPath(), "utf8")) as Journal;
    return { ...j, processed: j.processed ?? {} };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { processed: {} };
    throw new Error("vault journal unreadable; refusing to settle");
  }
}

export async function saveJournal(j: Journal): Promise<void> {
  const path = journalPath();
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(j, null, 2), { mode: 0o600 });
  await rename(tmp, path);
}

/** A tx id is accepted at most once. Pending entries mean an earlier attempt may have paid out. */
export function rejectDuplicate(j: Journal, id: string): void {
  const e = j.processed[id];
  if (!e) return;
  throw new Error(e.status === "pending"
    ? "transaction already being processed or needs reconciliation; do not resend funds"
    : "transaction already processed");
}

// ---------------------------------------------------------------- transfer validation (pure)

export interface MirrorTransfer {
  name: string;
  result: string;
  transaction_id: string;
  consensus_timestamp: string;
  memo_base64: string;
  nonce?: number;
  scheduled?: boolean;
  token_transfers?: { token_id: string; account: string; amount: number; is_approval?: boolean }[];
}

export interface ValidTransfer { payer: string; units: number; memo: string; consensusAt: string }

export const memoPrefix = (kind: FlowKind) => `closedbell:${kind}:`;

/**
 * A deposit/withdrawal is valid when: SUCCESS CRYPTOTRANSFER, memo `closedbell:<kind>:<nonce>`,
 * paid by someone other than the vault, at most 15 minutes old, and its only movement of `tokenId`
 * is payer → vault for at least `minUnits` (no third-party funding, no approvals, no split recipients).
 */
export function validateTransfer(tx: MirrorTransfer, kind: FlowKind, vault: string, tokenId: string, minUnits: number, now = Date.now()): ValidTransfer {
  if (tx.result !== "SUCCESS" || tx.name !== "CRYPTOTRANSFER") throw new Error("expected a successful token transfer");
  if (tx.nonce || tx.scheduled) throw new Error("child or scheduled transactions do not count");
  const payer = tx.transaction_id.split("-")[0] ?? "";
  if (!/^0\.0\.\d+$/.test(payer)) throw new Error("invalid payer");
  if (payer === vault) throw new Error("self-transfers from the vault do not count");
  const memo = Buffer.from(tx.memo_base64 ?? "", "base64").toString("utf8");
  if (!new RegExp(`^closedbell:${kind}:[A-Za-z0-9-]{1,64}$`).test(memo)) throw new Error(`memo must be "${memoPrefix(kind)}<nonce>"`);
  const age = now / 1000 - Number(tx.consensus_timestamp);
  if (!Number.isFinite(age) || age < -5) throw new Error("invalid consensus timestamp");
  if (age > MAX_TRANSFER_AGE_SEC) throw new Error("transfer is older than 15 minutes");
  const moves = (tx.token_transfers ?? []).filter((t) => t.token_id === tokenId && t.amount !== 0);
  if (moves.some((t) => !Number.isSafeInteger(t.amount) || t.is_approval)) throw new Error("approved or unsafe token transfer");
  if (moves.some((t) => t.account !== vault && t.account !== payer)) throw new Error("transfer must move tokens only from the payer to the vault");
  const credit = moves.filter((t) => t.account === vault).reduce((s, t) => s + t.amount, 0);
  const debit = moves.filter((t) => t.account === payer).reduce((s, t) => s + t.amount, 0);
  if (credit <= 0 || debit !== -credit) throw new Error("transfer must debit the payer and credit the vault by the same amount");
  if (credit < minUnits) throw new Error(`transfer is below the minimum (${minUnits} units)`);
  return { payer, units: credit, memo, consensusAt: tx.consensus_timestamp };
}

export function flowToken(cfg: NetworkConfig, kind: FlowKind) {
  return kind === "deposit" ? cfg.tokens.usd : cfg.tokens.lp;
}
export function flowMinUnits(cfg: NetworkConfig, kind: FlowKind) {
  return kind === "deposit" ? MIN_DEPOSIT_USD * 10 ** cfg.tokens.usd.decimals : 1;
}

// ---------------------------------------------------------------- live vault state

/**
 * Raw token units held by the vault. The mirror importer commits a record file's transactions and
 * balance changes together, so once a transfer is visible on /transactions its balance effect is too.
 * (balance.timestamp only tracks HBAR changes, so it cannot be used as a freshness marker.)
 */
async function vaultBalances(cfg: NetworkConfig): Promise<Map<string, number>> {
  const a = await mirrorJson<{ balance: { tokens: { token_id: string; balance: number }[] } }>(
    `accounts/${cfg.vault}?transactions=false&limit=100`,
  );
  return new Map(a.balance.tokens.map((t) => [t.token_id, t.balance]));
}

export interface PendingFlow { txId: string; kind: FlowKind; account: string; units: number; consensusAt: string }

/** Valid deposit/withdraw transfers from the last 15 minutes that the journal hasn't processed. */
export async function pendingFlows(cfg: NetworkConfig, processed: ReadonlySet<string>, now = Date.now()): Promise<PendingFlow[]> {
  const since = Math.floor(now / 1000) - MAX_TRANSFER_AGE_SEC - 5;
  let path: string | null = `transactions?account.id=${cfg.vault}&transactiontype=cryptotransfer&result=success&order=desc&limit=100&timestamp=gte:${since}`;
  const out: PendingFlow[] = [];
  for (let page = 0; path && page < 20; page++) {
    const body: { transactions: MirrorTransfer[]; links?: { next?: string | null } } = await mirrorJson(path);
    for (const tx of body.transactions) {
      if (processed.has(tx.transaction_id)) continue;
      const memo = Buffer.from(tx.memo_base64 ?? "", "base64").toString("utf8");
      const kind: FlowKind | null = memo.startsWith(memoPrefix("deposit")) ? "deposit" : memo.startsWith(memoPrefix("withdraw")) ? "withdraw" : null;
      if (!kind) continue;
      try {
        const v = validateTransfer(tx, kind, cfg.vault, flowToken(cfg, kind).id, flowMinUnits(cfg, kind), now);
        out.push({ txId: tx.transaction_id, kind, account: v.payer, units: v.units, consensusAt: v.consensusAt });
      } catch { /* invalid transfers are not claimable, so they are simply part of the book */ }
    }
    path = body.links?.next ? body.links.next.replace(/^\/api\/v1\//, "") : null;
  }
  return out;
}

export interface Position { symbol: string; tokenId: string; decimals: number; units: number; tokens: number; fairValue: number; valueUsd: number }

export interface VaultNav {
  bookValueUsd: number;
  sharesOutstanding: number;
  navPerShare: number;
  cashUsd: number;
  positions: Position[];
  at: string;
  /** Cash units actually held (including unconfirmed deposits); what a withdrawal can be paid from. */
  cashUnits: number;
  /** cbLP units sitting in the vault treasury. */
  treasuryLpUnits: number;
  pending: { depositUsd: number; withdrawShares: number; flows: PendingFlow[] };
}

export interface NavOptions {
  /** Journal tx ids already processed; read from the journal when omitted. */
  processed?: ReadonlySet<string>;
  /** Count this flow as pending even if the mirror list query has not caught up with it. */
  include?: PendingFlow;
  /** Override fair values (symbol → USD per token), e.g. to compare NAV at fixed prices. */
  fairValues?: Record<string, number>;
}

async function fairValueOf(symbol: string, override?: Record<string, number>): Promise<number> {
  const fv = override?.[symbol]
    ?? (SYMBOLS.includes(symbol as Symbol) ? (await getReference(symbol as Symbol)).price * corporateState(symbol).sharesPerToken : NaN);
  if (!Number.isFinite(fv) || fv <= 0) throw new Error(`no valid fair value for ${symbol}`);
  return fv;
}

export async function vaultNav(opts: NavOptions = {}): Promise<VaultNav> {
  const cfg = vaultConfig();
  const processed = opts.processed ?? new Set(Object.keys((await readJournal()).processed));
  const [balances, token, flows] = await Promise.all([
    vaultBalances(cfg),
    mirrorJson<{ total_supply: string }>(`tokens/${cfg.tokens.lp.id}`),
    pendingFlows(cfg, processed),
  ]);
  if (opts.include && !flows.some((f) => f.txId === opts.include!.txId)) flows.push(opts.include);

  const positions: Position[] = await Promise.all(Object.entries(cfg.tokens.stocks).map(async ([symbol, t]) => {
    const units = balances.get(t.id) ?? 0;
    const tokens = units / 10 ** t.decimals;
    const fairValue = await fairValueOf(symbol, opts.fairValues);
    return { symbol, tokenId: t.id, decimals: t.decimals, units, tokens, fairValue, valueUsd: tokens * fairValue };
  }));

  const usdScale = 10 ** cfg.tokens.usd.decimals;
  const lpScale = 10 ** cfg.tokens.lp.decimals;
  const cashUnits = balances.get(cfg.tokens.usd.id) ?? 0;
  const treasuryLpUnits = balances.get(cfg.tokens.lp.id) ?? 0;
  const supply = Number(token.total_supply);
  if (!Number.isSafeInteger(supply)) throw new Error("cbLP supply exceeds safe precision");
  const pendingDepositUnits = flows.filter((f) => f.kind === "deposit").reduce((s, f) => s + f.units, 0);
  const pendingWithdrawUnits = flows.filter((f) => f.kind === "withdraw").reduce((s, f) => s + f.units, 0);

  const circulatingUnits = supply - treasuryLpUnits;
  if (circulatingUnits < 0 || pendingWithdrawUnits > treasuryLpUnits || pendingDepositUnits > cashUnits) {
    throw new Error("mirror node state inconsistent; retry shortly");
  }
  const bookValueUsd = (cashUnits - pendingDepositUnits) / usdScale + positions.reduce((s, p) => s + p.valueUsd, 0);
  const sharesOutstanding = (circulatingUnits + pendingWithdrawUnits) / lpScale;
  return {
    bookValueUsd,
    sharesOutstanding,
    navPerShare: navPerShareOf(bookValueUsd, sharesOutstanding),
    cashUsd: cashUnits / usdScale,
    positions,
    at: new Date().toISOString(),
    cashUnits,
    treasuryLpUnits,
    pending: { depositUsd: pendingDepositUnits / usdScale, withdrawShares: pendingWithdrawUnits / lpScale, flows },
  };
}

// ---------------------------------------------------------------- share math (pure)

export function navPerShareOf(bookValueUsd: number, sharesOutstanding: number): number {
  return sharesOutstanding > 0 ? bookValueUsd / sharesOutstanding : 1;
}

/** Converts to integer units, always rounding down. Rejects amounts the SDK cannot represent. */
export function unitsDown(amount: number, decimals: number): number {
  // The tiny epsilon only absorbs float noise like 0.29 * 100 = 28.999999999999996.
  const units = Math.floor(amount * 10 ** decimals + 1e-9);
  if (!Number.isSafeInteger(units) || units < 0) throw new Error("invalid or unsafe amount");
  return units;
}

/** cbLP units for a deposit, priced at the pre-deposit NAV per share, rounded down. */
export function depositShareUnits(usdUnits: number, navPerShare: number, usdDecimals = 6, lpDecimals = 6): number {
  if (!Number.isSafeInteger(usdUnits) || usdUnits <= 0) throw new Error("invalid deposit amount");
  if (!(navPerShare > 0) || !Number.isFinite(navPerShare)) throw new Error("vault NAV per share is not positive");
  const units = unitsDown(usdUnits / 10 ** usdDecimals / navPerShare, lpDecimals);
  if (units === 0) throw new Error("deposit too small for one share unit");
  return units;
}

export interface WithdrawalPlan {
  navPerShare: number;
  grossUnits: number;
  netUnits: number;
  feeUsd: number;
  cashUnits: number;
  cashUsd: number;
  stocks: { symbol: string; tokenId: string; units: number; tokens: number; valueUsd: number }[];
  usd: number;
}

/**
 * Payout for redeeming `shareUnits` cbLP at `nav` (whose outstanding shares still include them).
 * Gross = shares × NAV/share rounded down; net = gross less a 10 bps exit fee (fee rounds up).
 * cbUSD first, then the rest pro-rata across stock positions at fair value, each rounded down.
 */
export function withdrawalPlan(
  shareUnits: number,
  nav: Pick<VaultNav, "navPerShare" | "sharesOutstanding" | "cashUnits" | "positions">,
  usdDecimals = 6,
  lpDecimals = 6,
  feeBps = EXIT_FEE_BPS,
): WithdrawalPlan {
  const shares = shareUnits / 10 ** lpDecimals;
  if (!Number.isSafeInteger(shareUnits) || shareUnits <= 0) throw new Error("invalid withdrawal amount");
  if (shares > nav.sharesOutstanding + 1e-9) throw new Error("withdrawal exceeds shares outstanding");
  const usdScale = 10 ** usdDecimals;
  const grossUnits = unitsDown(shares * nav.navPerShare, usdDecimals);
  const netUnits = Number((BigInt(grossUnits) * BigInt(10_000 - feeBps)) / 10_000n);
  const cashUnits = Math.min(netUnits, Math.max(0, nav.cashUnits));
  const remainingUsd = (netUnits - cashUnits) / usdScale;
  const stockValue = nav.positions.reduce((s, p) => s + p.valueUsd, 0);
  if (remainingUsd > stockValue + 1e-9) throw new Error("vault cannot cover this withdrawal");
  const fraction = remainingUsd > 0 ? remainingUsd / stockValue : 0;
  const stocks = nav.positions
    .map((p) => {
      const units = Math.min(p.units, Math.floor(p.units * fraction));
      const tokens = units / 10 ** p.decimals;
      return { symbol: p.symbol, tokenId: p.tokenId, units, tokens, valueUsd: tokens * p.fairValue };
    })
    .filter((s) => s.units > 0);
  return {
    navPerShare: nav.navPerShare,
    grossUnits,
    netUnits,
    feeUsd: (grossUnits - netUnits) / usdScale,
    cashUnits,
    cashUsd: cashUnits / usdScale,
    stocks,
    usd: cashUnits / usdScale + stocks.reduce((s, p) => s + p.valueUsd, 0),
  };
}

/** Public, JSON-friendly NAV for GET /api/vault. */
export async function vaultSummary() {
  const nav = await vaultNav();
  const cfg = vaultConfig();
  return {
    vault: cfg.vault,
    lpToken: cfg.tokens.lp.id,
    bookValueUsd: round(nav.bookValueUsd, 2),
    sharesOutstanding: nav.sharesOutstanding,
    navPerShare: round(nav.navPerShare, 6),
    cashUsd: nav.cashUsd,
    positions: nav.positions.map(({ symbol, tokens, fairValue, valueUsd }) => ({ symbol, tokens, fairValue, valueUsd: round(valueUsd, 2) })),
    pending: { depositUsd: nav.pending.depositUsd, withdrawShares: nav.pending.withdrawShares },
    exitFeeBps: EXIT_FEE_BPS,
    minDepositUsd: MIN_DEPOSIT_USD,
    at: nav.at,
  };
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
