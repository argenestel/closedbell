/**
 * LP withdrawals (two-step):
 *   1. withdrawInstructions(account) → the LP sends cbLP to the vault with the given memo.
 *   2. confirmWithdraw(txId) → verified on the mirror node, valued at NAV per share (shares still
 *      outstanding), less a 10 bps exit fee that stays in the vault; paid in cbUSD, topped up
 *      pro-rata in stock tokens when cash runs short; the received cbLP is then burned.
 */
import { TokenBurnTransaction, TransferTransaction } from "@hashgraph/sdk";
import { canonicalTxId } from "../hedera/client.js";
import { executionBlocked } from "../config.js";
import { readJournal, rejectDuplicate, vaultConfig, vaultNav, withdrawalPlan, EXIT_FEE_BPS, type Settlement } from "./nav.js";
import { exclusive, finishSettlement, instructions, signingClient, startSettlement, submit, verifyTransfer, type FlowInstructions } from "./deposit.js";

/** Hedera allows 10 token-transfer entries per transaction; each token leg uses two (vault, LP). */
export const TOKENS_PER_TRANSFER = 5;

export function withdrawInstructions(account: string): FlowInstructions & { decimals: number; exitFeeBps: number } {
  return { ...instructions(account, "withdraw"), decimals: vaultConfig().tokens.lp.decimals, exitFeeBps: EXIT_FEE_BPS };
}

/** Splits payout legs into batches that respect the per-transaction entry limit. */
export function batchLegs<T>(legs: T[], size = TOKENS_PER_TRANSFER): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < legs.length; i += size) out.push(legs.slice(i, i + size));
  return out;
}

export async function confirmWithdraw(txId: string): Promise<Settlement> {
  return exclusive(async () => {
    const cfg = vaultConfig();
    const blocked = executionBlocked(cfg);
    if (blocked) throw new Error(blocked);
    const client = signingClient();
    const canonical = canonicalTxId(txId);
    if (!canonical) throw new Error("malformed transaction id");
    const j = await readJournal();
    rejectDuplicate(j, canonical);
    const pay = await verifyTransfer(canonical, "withdraw");

    // The redeemed cbLP sits in the treasury but still counts as outstanding until this settles.
    const nav = await vaultNav({
      processed: new Set(Object.keys(j.processed)),
      include: { txId: canonical, kind: "withdraw", account: pay.payer, units: pay.units, consensusAt: pay.consensusAt },
    });
    const plan = withdrawalPlan(pay.units, nav, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);
    const legs = [
      { tokenId: cfg.tokens.usd.id, units: plan.cashUnits },
      ...plan.stocks.map((s) => ({ tokenId: s.tokenId, units: s.units })),
    ].filter((l) => l.units > 0);
    if (!legs.length) throw new Error("withdrawal too small to pay out");

    await startSettlement(j, canonical, "withdraw");
    const payoutTxIds: string[] = [];
    for (const batch of batchLegs(legs)) {
      const tx = new TransferTransaction().setTransactionMemo("closedbell:withdraw:payout");
      for (const l of batch) tx.addTokenTransfer(l.tokenId, cfg.vault, -l.units).addTokenTransfer(l.tokenId, pay.payer, l.units);
      payoutTxIds.push(await submit(j, canonical, tx, client));
    }
    const burnTxId = await submit(j, canonical, new TokenBurnTransaction().setTokenId(cfg.tokens.lp.id).setAmount(pay.units), client);

    return finishSettlement(j, canonical, {
      kind: "withdraw", status: "settled", account: pay.payer, usd: plan.usd,
      shares: pay.units / 10 ** cfg.tokens.lp.decimals, navPerShare: plan.navPerShare, txId: canonical,
      payoutTxId: payoutTxIds[0], payoutTxIds, burnTxId, cashUsd: plan.cashUsd, feeUsd: plan.feeUsd,
      stocks: plan.stocks.map(({ symbol, tokens, valueUsd }) => ({ symbol, tokens, valueUsd })),
    });
  });
}
