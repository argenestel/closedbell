/**
 * LP deposits (two-step, cbUSD only):
 *   1. depositInstructions(account) → the LP sends cbUSD to the vault with the given memo.
 *   2. confirmDeposit(txId) → verified on the mirror node, priced at the pre-deposit NAV per share,
 *      paid in cbLP from the vault treasury (minting first if needed).
 */
import { randomUUID } from "node:crypto";
import { TokenMintTransaction, TransferTransaction, type Client, type TokenBurnTransaction } from "@hashgraph/sdk";
import { deskAccountId, executionBlocked } from "../config.js";
import { invalidateBalances } from "../chain/balances.js";
import { canonicalTxId, deskClient } from "../hedera/client.js";
import { publish } from "../hedera/hcs.js";
import { bus } from "../dealer/events.js";
import {
  depositShareUnits, flowMinUnits, flowToken, memoPrefix, MIN_DEPOSIT_USD, mirrorJson, readJournal, rejectDuplicate,
  saveJournal, validateTransfer, vaultConfig, vaultNav, type FlowKind, type Journal, type MirrorTransfer, type Settlement,
  type ValidTransfer,
} from "./nav.js";

const TX_VALID_SEC = 120;

export interface FlowInstructions { payTo: string; tokenId: string; memo: string }

export function instructions(account: string, kind: FlowKind): FlowInstructions {
  const cfg = vaultConfig();
  if (!/^0\.0\.\d+$/.test(account)) throw new Error("account must look like 0.0.12345");
  if (account === cfg.vault) throw new Error("the vault cannot deposit into itself");
  return { payTo: cfg.vault, tokenId: flowToken(cfg, kind).id, memo: `${memoPrefix(kind)}${randomUUID()}` };
}

export function depositInstructions(account: string): FlowInstructions & { minUsd: number; decimals: number } {
  return { ...instructions(account, "deposit"), minUsd: MIN_DEPOSIT_USD, decimals: vaultConfig().tokens.usd.decimals };
}

/** Looks the transfer up on the mirror node and validates it for `kind`. */
export async function verifyTransfer(txId: string, kind: FlowKind): Promise<ValidTransfer & { canonical: string }> {
  const cfg = vaultConfig();
  const canonical = canonicalTxId(txId);
  if (!canonical) throw new Error("malformed transaction id");
  const data = await mirrorJson<{ transactions: MirrorTransfer[] }>(`transactions/${canonical}`);
  // Only the top-level user transaction counts (child records share the id but carry a nonce).
  const parent = data.transactions.filter((t) => t.transaction_id === canonical && !t.nonce && !t.scheduled);
  if (parent.length !== 1) throw new Error("transaction not uniquely visible on mirror node yet; retry shortly");
  return { canonical, ...validateTransfer(parent[0]!, kind, cfg.vault, flowToken(cfg, kind).id, flowMinUnits(cfg, kind)) };
}

// ------------------------------------------------------------- settlement plumbing (shared)

/**
 * One settlement at a time per process, so each NAV computation sees the previous settlement.
 * Deploy a single vault worker. A crash mid-settlement leaves a "pending" journal entry that
 * blocks retries (fail closed: never pay twice; reconcile by hand from its `outgoing` tx ids).
 */
let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export function signingClient(): Client {
  const cfg = vaultConfig();
  const client = deskClient();
  if (!client || deskAccountId() !== cfg.vault) throw new Error("vault signing key not configured");
  return client;
}

export async function startSettlement(j: Journal, id: string, kind: FlowKind): Promise<void> {
  j.processed[id] = { status: "pending", kind, at: new Date().toISOString(), outgoing: [] };
  await saveJournal(j);
}

/** Records the outgoing tx id before submitting it, then executes and waits for SUCCESS. */
export async function submit(j: Journal, id: string, tx: TokenMintTransaction | TransferTransaction | TokenBurnTransaction, client: Client): Promise<string> {
  tx.setTransactionValidDuration(TX_VALID_SEC).freezeWith(client);
  const txId = canonicalTxId(tx.transactionId!.toString())!;
  const entry = j.processed[id]!;
  entry.outgoing.push(txId);
  await saveJournal(j);
  try {
    await (await tx.execute(client)).getReceipt(client);
  } catch (e) {
    entry.error = `${txId}: ${e instanceof Error ? e.message : String(e)}`;
    await saveJournal(j);
    throw new Error(`vault payout failed and needs reconciliation (${txId}); do not resend funds`);
  }
  return txId;
}

export async function finishSettlement(j: Journal, id: string, result: Settlement): Promise<Settlement> {
  const entry = j.processed[id]!;
  entry.status = "settled";
  entry.result = result;
  await saveJournal(j);
  invalidateBalances();
  try {
    bus.emitTyped(result.kind, {
      kind: result.kind, account: result.account, usd: result.usd, shares: result.shares,
      navPerShare: result.navPerShare, txId: result.txId, payoutTxId: result.payoutTxId,
    });
  } catch {
    result.warning = "settled; an event listener failed";
  }
  try {
    const hcs = await publish(result.kind, {
      account: result.account, usd: round6(result.usd), shares: result.shares, navPerShare: round6(result.navPerShare),
      feeUsd: result.feeUsd, txId: result.txId, payoutTxIds: result.payoutTxIds,
    });
    result.hcsTxId = hcs.txId ? canonicalTxId(hcs.txId) : null;
    if (hcs.offline) result.warning = "settled; HCS topic not configured";
  } catch {
    result.warning = "settled; HCS publication failed";
  }
  await saveJournal(j);
  return result;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

// ------------------------------------------------------------- deposit

export async function confirmDeposit(txId: string): Promise<Settlement> {
  return exclusive(async () => {
    const cfg = vaultConfig();
    const blocked = executionBlocked(cfg);
    if (blocked) throw new Error(blocked);
    const client = signingClient();
    const canonical = canonicalTxId(txId);
    if (!canonical) throw new Error("malformed transaction id");
    const j = await readJournal();
    rejectDuplicate(j, canonical);
    const pay = await verifyTransfer(canonical, "deposit");

    // NAV with this deposit (and any other unconfirmed ones) excluded from the book = pre-deposit NAV.
    const nav = await vaultNav({
      processed: new Set(Object.keys(j.processed)),
      include: { txId: canonical, kind: "deposit", account: pay.payer, units: pay.units, consensusAt: pay.consensusAt },
    });
    const shareUnits = depositShareUnits(pay.units, nav.navPerShare, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);

    await startSettlement(j, canonical, "deposit");
    let mintTxId: string | undefined;
    const missing = shareUnits - nav.treasuryLpUnits;
    if (missing > 0) mintTxId = await submit(j, canonical, new TokenMintTransaction().setTokenId(cfg.tokens.lp.id).setAmount(missing), client);
    const payoutTxId = await submit(j, canonical, new TransferTransaction()
      .addTokenTransfer(cfg.tokens.lp.id, cfg.vault, -shareUnits)
      .addTokenTransfer(cfg.tokens.lp.id, pay.payer, shareUnits)
      .setTransactionMemo("closedbell:deposit:shares"), client);

    return finishSettlement(j, canonical, {
      kind: "deposit", status: "settled", account: pay.payer,
      usd: pay.units / 10 ** cfg.tokens.usd.decimals,
      shares: shareUnits / 10 ** cfg.tokens.lp.decimals,
      navPerShare: nav.navPerShare, txId: canonical, payoutTxId, payoutTxIds: [payoutTxId], mintTxId,
    });
  });
}
