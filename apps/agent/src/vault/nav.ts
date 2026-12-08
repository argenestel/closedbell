/**
 * LP vault NAV and the pure accounting primitives shared by deposits and withdrawals.
 *
 * Book value  = the desk contract's cbUSD (less what open orders hold) − Σ tokens holders own × fair value.
 *               The vault creates a stock token for each buy and takes it back on each sell, so every token
 *               outside the vault is something it owes at the stock's price; tokens back in the vault owe nothing.
 * Outstanding = cbLP total supply (the desk contract is the share token).
 *
 * Deposits and withdrawals settle in one transaction each, so nothing is ever half-way in the book.
 * Everything that pays out rounds down, in the vault's favour.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { env, networkConfig, type NetworkConfig } from "../config.js";
import { desk, provider, token } from "../base/chain.js";
import { getReference, SYMBOLS, type Symbol } from "../market/reference.js";
import { corporateState } from "../desk/corporate.js";

export type FlowKind = "deposit" | "withdraw";
export const MIN_DEPOSIT_USD = 10;
export const MAX_TRANSFER_AGE_SEC = 15 * 60;
export const EXIT_FEE_BPS = 10;

export function vaultConfig(): NetworkConfig {
  const cfg = networkConfig();
  if (!cfg || cfg.network !== env.NETWORK) throw new Error(`vault config is not for ${env.NETWORK}`);
  return cfg;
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

const journalPath = () => process.env.VAULT_JOURNAL_PATH ?? resolve(import.meta.dirname, `../../data/vault-${env.NETWORK}.json`);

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

// ---------------------------------------------------------------- live vault state

/** The vault's position in a stock: minus what holders own, so units, tokens and value are 0 or negative. */
export interface Position { symbol: string; tokenId: string; decimals: number; units: number; tokens: number; fairValue: number; valueUsd: number }

export interface VaultNav {
  bookValueUsd: number;
  sharesOutstanding: number;
  navPerShare: number;
  cashUsd: number;
  positions: Position[];
  at: string;
  /** Cash units the vault holds outside open orders; what a withdrawal can be paid from. */
  cashUnits: number;
}

export interface NavOptions {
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
  const d = desk(provider);
  const entries = Object.entries(cfg.tokens.stocks);
  const [cash, supply, held, issued] = await Promise.all([
    d.available(cfg.tokens.usd.id) as Promise<bigint>,
    d.totalSupply() as Promise<bigint>,
    Promise.all(entries.map(([, t]) => d.available(t.id) as Promise<bigint>)),
    Promise.all(entries.map(([, t]) => token(t.id).totalSupply() as Promise<bigint>)),
  ]);

  const positions: Position[] = await Promise.all(entries.map(async ([symbol, t], i) => {
    const units = -Number(issued[i]! - held[i]!);
    const tokens = units / 10 ** t.decimals;
    const fairValue = await fairValueOf(symbol, opts.fairValues);
    return { symbol, tokenId: t.id, decimals: t.decimals, units, tokens, fairValue, valueUsd: tokens * fairValue };
  }));

  const cashUnits = Number(cash);
  if (!Number.isSafeInteger(cashUnits) || !Number.isSafeInteger(Number(supply))) throw new Error("vault balances exceed safe precision");
  const bookValueUsd = cashUnits / 10 ** cfg.tokens.usd.decimals + positions.reduce((s, p) => s + p.valueUsd, 0);
  const sharesOutstanding = Number(supply) / 10 ** cfg.tokens.lp.decimals;
  return {
    bookValueUsd,
    sharesOutstanding,
    navPerShare: navPerShareOf(bookValueUsd, sharesOutstanding),
    cashUsd: cashUnits / 10 ** cfg.tokens.usd.decimals,
    positions,
    at: new Date().toISOString(),
    cashUnits,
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
  // Only stock the vault actually holds can be paid out; what holders own is a debt, not something to hand over.
  const payable = nav.positions.filter((p) => p.units > 0);
  const stockValue = payable.reduce((s, p) => s + p.valueUsd, 0);
  if (remainingUsd > stockValue + 1e-9) throw new Error("vault cannot cover this withdrawal");
  const fraction = remainingUsd > 0 ? remainingUsd / stockValue : 0;
  const stocks = payable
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
    exitFeeBps: EXIT_FEE_BPS,
    minDepositUsd: MIN_DEPOSIT_USD,
    at: nav.at,
  };
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
