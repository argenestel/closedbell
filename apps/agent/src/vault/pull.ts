/**
 * Vault deposits and withdrawals for browser wallets, by allowance:
 *   deposit  — the LP approved the vault for `usdUnits` cbUSD; one transaction pulls the cbUSD and
 *              delivers cbLP priced at the pre-deposit NAV per share (minting into the treasury first if needed).
 *   withdraw — the LP approved the vault for `lpUnits` cbLP; the first payout transaction pulls the
 *              cbLP together with the first payout legs, so nothing moves unless the pull succeeds;
 *              further payout batches follow, then the redeemed cbLP is burned.
 * The vault pays the network fees. Same NAV math, journal and HCS records as the memo flows.
 */
import { randomUUID } from "node:crypto";
import { PrecheckStatusError, ReceiptStatusError, TokenBurnTransaction, TokenMintTransaction, TransferTransaction, type Client } from "@hashgraph/sdk";
import { executionBlocked } from "../config.js";
import { canonicalTxId } from "../hedera/client.js";
import { exclusive, finishSettlement, signingClient, startSettlement, submit } from "./deposit.js";
import { depositShareUnits, MIN_DEPOSIT_USD, readJournal, saveJournal, vaultConfig, vaultNav, withdrawalPlan, type Journal, type Settlement } from "./nav.js";
import { TOKENS_PER_TRANSFER, batchLegs } from "./withdraw.js";

const TX_VALID_SEC = 120;

export function pullError(status: string, paying: string): string {
  if (/ALLOWANCE/.test(status)) return `The approval in your wallet doesn't cover this amount. Approve ${paying} and try again.`;
  if (status === "INSUFFICIENT_TOKEN_BALANCE") return `Your wallet doesn't hold enough ${paying}.`;
  if (status === "TOKEN_NOT_ASSOCIATED_TO_ACCOUNT") return "Your account isn't set up for this token yet.";
  return status;
}

/**
 * Submits the transaction that pulls the LP's tokens. A clean failure (it reached consensus and failed,
 * or never got past precheck) means nothing moved: the journal entry is dropped and a plain reason returned.
 */
async function submitPull(j: Journal, id: string, tx: TransferTransaction, client: Client, paying: string): Promise<string> {
  tx.setTransactionValidDuration(TX_VALID_SEC).freezeWith(client);
  const txId = canonicalTxId(tx.transactionId!.toString())!;
  j.processed[id]!.outgoing.push(txId);
  await saveJournal(j);
  try {
    await (await tx.execute(client)).getReceipt(client);
    return txId;
  } catch (e) {
    if (e instanceof ReceiptStatusError || (e instanceof PrecheckStatusError && e.status.toString() !== "DUPLICATE_TRANSACTION")) {
      delete j.processed[id];
      await saveJournal(j);
      throw new Error(pullError(e.status.toString(), paying));
    }
    j.processed[id]!.error = `${txId}: ${e instanceof Error ? e.message : String(e)}`;
    await saveJournal(j);
    throw new Error(`outcome unknown for ${txId}; the desk will reconcile it, do not retry yet`);
  }
}

export async function pullDeposit(account: string, usdUnits: number): Promise<Settlement> {
  return exclusive(async () => {
    const cfg = vaultConfig();
    const blocked = executionBlocked(cfg);
    if (blocked) throw new Error(blocked);
    if (!/^0\.0\.\d+$/.test(account)) throw new Error("invalid account");
    if (account === cfg.vault || account === cfg.issuer) throw new Error(`this wallet is the desk's own ${account === cfg.vault ? "vault" : "issuer"} account, which can't trade with itself; switch to another account in your wallet`);
    if (!Number.isSafeInteger(usdUnits) || usdUnits < MIN_DEPOSIT_USD * 10 ** cfg.tokens.usd.decimals) {
      throw new Error(`the minimum deposit is ${MIN_DEPOSIT_USD} cbUSD`);
    }
    const client = signingClient();
    const j = await readJournal();
    const nav = await vaultNav({ processed: new Set(Object.keys(j.processed)) }); // the deposit isn't in the vault yet: pre-deposit NAV
    const shareUnits = depositShareUnits(usdUnits, nav.navPerShare, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);

    const id = `pull:deposit:${randomUUID()}`;
    await startSettlement(j, id, "deposit");
    let mintTxId: string | undefined;
    const missing = shareUnits - nav.treasuryLpUnits;
    if (missing > 0) mintTxId = await submit(j, id, new TokenMintTransaction().setTokenId(cfg.tokens.lp.id).setAmount(missing), client);
    const txId = await submitPull(j, id, new TransferTransaction()
      .addApprovedTokenTransfer(cfg.tokens.usd.id, account, -usdUnits)
      .addTokenTransfer(cfg.tokens.usd.id, cfg.vault, usdUnits)
      .addTokenTransfer(cfg.tokens.lp.id, cfg.vault, -shareUnits)
      .addTokenTransfer(cfg.tokens.lp.id, account, shareUnits)
      .setTransactionMemo("closedbell:pull:deposit"), client, "cbUSD");

    return finishSettlement(j, id, {
      kind: "deposit", status: "settled", account,
      usd: usdUnits / 10 ** cfg.tokens.usd.decimals,
      shares: shareUnits / 10 ** cfg.tokens.lp.decimals,
      navPerShare: nav.navPerShare, txId, payoutTxId: txId, payoutTxIds: [txId], mintTxId,
    });
  });
}

export async function pullWithdraw(account: string, lpUnits: number): Promise<Settlement> {
  return exclusive(async () => {
    const cfg = vaultConfig();
    const blocked = executionBlocked(cfg);
    if (blocked) throw new Error(blocked);
    if (!/^0\.0\.\d+$/.test(account)) throw new Error("invalid account");
    if (account === cfg.vault || account === cfg.issuer) throw new Error(`this wallet is the desk's own ${account === cfg.vault ? "vault" : "issuer"} account, which can't trade with itself; switch to another account in your wallet`);
    if (!Number.isSafeInteger(lpUnits) || lpUnits <= 0) throw new Error("enter how many shares to withdraw");
    const client = signingClient();
    const j = await readJournal();
    // The LP's shares are still in circulation, so this NAV counts them as outstanding.
    const nav = await vaultNav({ processed: new Set(Object.keys(j.processed)) });
    const plan = withdrawalPlan(lpUnits, nav, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);
    const legs = [
      { tokenId: cfg.tokens.usd.id, units: plan.cashUnits },
      ...plan.stocks.map((s) => ({ tokenId: s.tokenId, units: s.units })),
    ].filter((l) => l.units > 0);
    if (!legs.length) throw new Error("withdrawal too small to pay out");

    const id = `pull:withdraw:${randomUUID()}`;
    await startSettlement(j, id, "withdraw");
    // First transaction: the cbLP pull (2 entries) plus up to 4 payout legs (8 entries) = Hedera's 10.
    const first = legs.slice(0, TOKENS_PER_TRANSFER - 1);
    const pullTx = new TransferTransaction()
      .addApprovedTokenTransfer(cfg.tokens.lp.id, account, -lpUnits)
      .addTokenTransfer(cfg.tokens.lp.id, cfg.vault, lpUnits)
      .setTransactionMemo("closedbell:pull:withdraw");
    for (const l of first) pullTx.addTokenTransfer(l.tokenId, cfg.vault, -l.units).addTokenTransfer(l.tokenId, account, l.units);
    const txId = await submitPull(j, id, pullTx, client, "cbLP");
    const payoutTxIds = [txId];
    for (const batch of batchLegs(legs.slice(first.length))) {
      const tx = new TransferTransaction().setTransactionMemo("closedbell:withdraw:payout");
      for (const l of batch) tx.addTokenTransfer(l.tokenId, cfg.vault, -l.units).addTokenTransfer(l.tokenId, account, l.units);
      payoutTxIds.push(await submit(j, id, tx, client));
    }
    const burnTxId = await submit(j, id, new TokenBurnTransaction().setTokenId(cfg.tokens.lp.id).setAmount(lpUnits), client);

    return finishSettlement(j, id, {
      kind: "withdraw", status: "settled", account, usd: plan.usd,
      shares: lpUnits / 10 ** cfg.tokens.lp.decimals, navPerShare: plan.navPerShare, txId,
      payoutTxId: txId, payoutTxIds, burnTxId, cashUsd: plan.cashUsd, feeUsd: plan.feeUsd,
      stocks: plan.stocks.map(({ symbol, tokens, valueUsd }) => ({ symbol, tokens, valueUsd })),
    });
  });
}
