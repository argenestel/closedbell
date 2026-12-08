import { balancesOf, invalidateBalances } from "../chain/balances.js";
import { env, networkConfig } from "../config.js";
import { desk, provider, send, TxFailed, txUrl } from "../base/chain.js";
import { getFeedMeta, type Symbol } from "../market/reference.js";
import { isOpen, nextTransition, withHours } from "../market/schedule.js";
import { marketState } from "./desk.js";
import { riskCheckpoint, updateRiskCheckpoint } from "./pnl.js";

type IssuerSide = "mint" | "redeem";
interface SwapRequest {
  symbol: Symbol;
  side: IssuerSide;
  tokens: number;
  /** Vault inventory used by the risk decision, in whole tokens. */
  expectedTokens?: number;
}

export const ISSUER_FEE_BPS = 5;
const active = new Set<Symbol>();

// Use the decimal representation that callers supplied when rounding to chain units.
function fraction(value: number) {
  if (!Number.isFinite(value) || value <= 0) throw new Error("issuer quantity and fair value must be finite and positive");
  const [base, exponent] = value.toString().split("e");
  const [whole, digits = ""] = base.split(".");
  const scale = digits.length - Number(exponent ?? 0);
  return {
    n: BigInt(whole + digits) * 10n ** BigInt(Math.max(0, -scale)),
    d: 10n ** BigInt(Math.max(0, scale)),
  };
}

function safeUnits(value: bigint) {
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("issuer amount outside supported token units");
  return Number(value);
}

export function issuerAmounts(side: IssuerSide, tokens: number, fairValue: number, stockDecimals: number, usdDecimals: number) {
  if (side !== "mint" && side !== "redeem") throw new Error("unknown issuer side");
  const qty = fraction(tokens);
  const price = fraction(fairValue);
  const stockScale = 10n ** BigInt(stockDecimals);
  const cashScale = 10n ** BigInt(usdDecimals);
  const stockUnits = safeUnits(qty.n * stockScale / qty.d);
  const principal = BigInt(stockUnits) * price.n * cashScale;
  const divisor = price.d * stockScale * 10_000n;
  const fee = BigInt(ISSUER_FEE_BPS);
  const total = principal * (side === "mint" ? 10_000n + fee : 10_000n - fee);
  // Round the vault's debit down and its credit up after applying the issuer fee.
  const cashUnits = safeUnits((side === "mint" ? total : total + divisor - 1n) / divisor);
  const delta = BigInt(cashUnits) * divisor - principal * 10_000n;
  const paid = side === "mint" ? delta : -delta;
  if (paid < 0n) throw new Error("issuer fee below cbUSD settlement precision");
  return {
    stockUnits, cashUnits,
    tokens: stockUnits / Number(stockScale),
    cashUsd: cashUnits / Number(cashScale),
    feeUsd: Number(paid) / Number(divisor * cashScale),
  };
}

// A prior process may have stopped between submission and receipt. Wait until that transaction has landed or
// dropped out of the mempool before sizing another.
async function checkPreviousAttempt(symbol: Symbol) {
  const prior = riskCheckpoint(symbol).pendingTx;
  if (!prior) return;
  if (await provider.getTransactionReceipt(prior)) return updateRiskCheckpoint(symbol, { pendingTx: undefined });
  if (!(await provider.getTransaction(prior))) return updateRiskCheckpoint(symbol, { pendingTx: undefined });
  throw new Error(`awaiting settlement of issuer transaction ${prior}`);
}

async function settle({ symbol, side, tokens, expectedTokens }: SwapRequest) {
  const cfg = networkConfig();
  if (!cfg || cfg.network !== "base-sepolia") throw new Error("the issuer window is the testnet stand-in; it runs only on Base Sepolia");
  const stock = cfg.tokens.stocks[symbol];
  if (!stock) throw new Error("unknown issuer stock token");
  await checkPreviousAttempt(symbol);
  const before = await balancesOf(cfg.vault, { fresh: true });
  if (expectedTokens !== undefined && before.stocks[symbol] !== expectedTokens) {
    throw new Error("vault stock balance changed; refresh the rebalance decision");
  }
  const market = await marketState(symbol);
  if (!market.cashOpen) throw new Error("exchange closed; issuer window closed");
  if (market.unitAnomaly) throw new Error("issuer window paused pending stock unit confirmation");
  const fairValue = market.referencePrice * market.sharesPerToken;
  const amount = issuerAmounts(side, tokens, fairValue, stock.decimals, cfg.tokens.usd.decimals);
  if (side === "mint" ? before.usd < amount.cashUsd : before.stocks[symbol] < amount.tokens) {
    throw new Error("insufficient testnet vault balance for issuer swap");
  }

  // The issuer window follows the hours the desk sees live prices (PRICE_HOURS), the same hours as cashOpen above.
  const schedule = withHours((await getFeedMeta(symbol)).schedule, env.PRICE_HOURS);
  const now = new Date();
  if (!isOpen(schedule, now)) throw new Error("issuer window closed during pricing");
  const close = nextTransition(schedule, now);
  if (close && close.at.getTime() - now.getTime() < 15_000) throw new Error("issuer window closes before the transaction can settle");

  const mint = side === "mint";
  let hash: string;
  try {
    const sent = await send(`issuer ${side} ${symbol}`, (o) =>
      desk().issuerTrade(stock.id, mint, BigInt(amount.stockUnits), BigInt(amount.cashUnits), o));
    hash = sent.hash;
  } catch (err) {
    if (err instanceof TxFailed && !err.final && err.hash) updateRiskCheckpoint(symbol, { pendingTx: err.hash });
    throw new Error(`issuer swap ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    invalidateBalances(cfg.vault);
  }
  return { txId: hash, txUrl: txUrl(hash), tokens: amount.tokens, cashUsd: amount.cashUsd, fairValue, feeUsd: amount.feeUsd };
}

export async function issuerSwap(request: SwapRequest) {
  if (active.has(request.symbol)) throw new Error("issuer swap already in progress for this symbol");
  active.add(request.symbol);
  try {
    return await settle(request);
  } finally {
    active.delete(request.symbol);
  }
}
