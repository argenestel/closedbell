import { PrecheckStatusError, ReceiptStatusError, TransactionId, TransferTransaction } from "@hashgraph/sdk";
import { balancesOf, invalidateBalances } from "../chain/balances.js";
import { env, networkConfig } from "../config.js";
import { canonicalTxId, HASHSCAN, issuerClient, MIRROR, parseKey } from "../hedera/client.js";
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
const MAX_VALID_SECONDS = 120;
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

// A prior process may have stopped between submission and receipt. Wait for the
// mirror to index that transfer (or index past expiry) before sizing another.
async function checkPreviousAttempt(symbol: Symbol) {
  const prior = riskCheckpoint(symbol).pendingTx;
  if (!prior) return;
  const id = canonicalTxId(prior);
  if (!id) throw new Error("invalid pending issuer transaction ID");
  const base = MIRROR.testnet + "/api/v1";
  const result = await fetch(base + "/transactions/" + id);
  if (result.ok) {
    const body = await result.json() as { transactions: { transaction_id: string }[] };
    if (body.transactions.some(tx => tx.transaction_id === id)) return;
  } else if (result.status !== 404) {
    throw new Error(`cannot reconcile issuer transaction ${id} (mirror ${result.status})`);
  }
  const start = Number(id.split("-")[1]);
  const expires = start + MAX_VALID_SECONDS + 1;
  if (Date.now() / 1000 >= expires) {
    const blocks = await fetch(base + "/blocks?order=desc&limit=1");
    if (blocks.ok) {
      const body = await blocks.json() as { blocks: { timestamp: { to: string } }[] };
      if (Number(body.blocks[0]?.timestamp.to) > expires) {
        // Recheck after the watermark so a concurrent indexing update cannot be missed.
        const indexed = await fetch(base + "/transactions/" + id);
        if (indexed.ok || indexed.status === 404) return;
      }
    }
  }
  throw new Error(`awaiting testnet settlement/indexing of issuer transaction ${id}`);
}

async function settle({ symbol, side, tokens, expectedTokens }: SwapRequest) {
  const cfg = networkConfig();
  if (env.HEDERA_NETWORK !== "testnet" || cfg?.network !== "testnet") throw new Error("issuer window requires testnet configuration");
  const stock = cfg.tokens.stocks[symbol];
  if (!stock) throw new Error("unknown issuer stock token");
  if (!env.VAULT_PRIVATE_KEY || cfg.vault !== env.VAULT_ACCOUNT_ID || cfg.issuer !== env.ISSUER_ACCOUNT_ID) {
    throw new Error("testnet issuer or vault signing account is not configured");
  }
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
  const id = TransactionId.generate(cfg.issuer);
  const start = id.validStart!.toDate().getTime();
  const validity = close ? Math.min(MAX_VALID_SECONDS, Math.floor((close.at.getTime() - start) / 1000)) : MAX_VALID_SECONDS;
  if (validity < 15) throw new Error("issuer window closes before transaction can settle");

  // SDK key parsing errors can include the input. Only surface a public reason.
  const signers = (() => {
    try { return { client: issuerClient(), vault: parseKey(env.VAULT_PRIVATE_KEY!) }; }
    catch { throw new Error("invalid testnet issuer or vault signing configuration"); }
  })();
  if (!signers.client) throw new Error("missing testnet issuer signing client");
  const stockCredit = side === "mint" ? amount.stockUnits : -amount.stockUnits;
  const cashDebit = side === "mint" ? -amount.cashUnits : amount.cashUnits;
  const tx = new TransferTransaction()
    .setTransactionId(id)
    .setRegenerateTransactionId(false)
    .setTransactionValidDuration(validity)
    .setTransactionMemo(`ClosedBell issuer ${side} ${symbol}`)
    .addTokenTransfer(stock.id, cfg.vault, stockCredit)
    .addTokenTransfer(stock.id, cfg.issuer, -stockCredit)
    .addTokenTransfer(cfg.tokens.usd.id, cfg.vault, cashDebit)
    .addTokenTransfer(cfg.tokens.usd.id, cfg.issuer, -cashDebit)
    .freezeWith(signers.client);
  const signed = await tx.sign(signers.vault);
  if (Date.now() >= start + validity * 1000 || !isOpen(schedule)) throw new Error("issuer window expired before submission");
  updateRiskCheckpoint(symbol, { pendingTx: id.toString() });
  try {
    const response = await signed.execute(signers.client); // operator contributes the issuer signature
    await response.getReceipt(signers.client);
    updateRiskCheckpoint(symbol, { pendingTx: undefined });
  } catch (err) {
    // A precheck rejection or a failed receipt is final, so there is nothing left to reconcile.
    if (err instanceof ReceiptStatusError || err instanceof PrecheckStatusError) updateRiskCheckpoint(symbol, { pendingTx: undefined });
    const reason = err instanceof ReceiptStatusError || err instanceof PrecheckStatusError ? err.status.toString() : "settlement unconfirmed";
    throw new Error(`issuer swap ${id.toString()}: ${reason}`);
  } finally {
    invalidateBalances(cfg.vault);
    invalidateBalances(cfg.issuer);
  }
  return {
    txId: id.toString(), hashscan: HASHSCAN(`transaction/${canonicalTxId(id.toString())}`),
    tokens: amount.tokens, cashUsd: amount.cashUsd, fairValue, feeUsd: amount.feeUsd,
  };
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
