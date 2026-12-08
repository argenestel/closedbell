/**
 * Vault deposits and withdrawals on Base, each one transaction the desk sends and pays for:
 *   deposit  — the LP signs a permit for `usdUnits` cbUSD; ClosedBellDesk.deposit pulls it and mints cbLP
 *              priced at the pre-deposit NAV per share.
 *   withdraw — the LP signs a permit for `lpUnits` cbLP; ClosedBellDesk.withdraw burns them and pays out cash,
 *              topped up pro-rata in stock tokens when cash runs short, less a 10 bps exit fee that stays in the
 *              vault.
 * One settlement at a time, so each NAV sees the previous one. The journal records every attempt before it is
 * sent; an attempt whose outcome is unknown blocks retries until it is reconciled (never pay twice).
 */
import { randomUUID } from "node:crypto";
import { executionBlocked } from "../config.js";
import { invalidateBalances } from "../chain/balances.js";
import { desk, idHash, NO_PERMIT, normalize, permitFrom, send, TxFailed, txUrl, type PermitArgs } from "../base/chain.js";
import { indexOnTape } from "../base/notes.js";
import { bus } from "../dealer/events.js";
import type { SignedPermit } from "../dealer/fill.js";
import { depositShareUnits, MIN_DEPOSIT_USD, readJournal, saveJournal, vaultConfig, vaultNav, withdrawalPlan, type FlowKind, type Journal, type Settlement } from "./nav.js";

let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

/** Plain reason for a deposit or withdrawal the chain refused. */
export function pullError(reason: string, paying: string): string {
  if (/allowance|underflow|0x11|panic|arithmetic/i.test(reason)) return `The approval you signed doesn't cover this amount, or your wallet doesn't hold enough ${paying}.`;
  if (/BadSignature|PermitExpired/.test(reason)) return "The approval signature isn't valid (wrong wallet, network or an old signature). Sign again.";
  if (/VaultShort/.test(reason)) return "The vault can't pay that out right now.";
  return reason;
}

function checkAccount(account: string) {
  const cfg = vaultConfig();
  const blocked = executionBlocked(cfg);
  if (blocked) throw new Error(blocked);
  const a = normalize(account);
  if (!a) throw new Error("invalid address");
  if (a.toLowerCase() === cfg.vault.toLowerCase() || a.toLowerCase() === cfg.operator.toLowerCase()) {
    throw new Error("this wallet is one of the desk's own addresses; switch to another account in your wallet");
  }
  return { cfg, account: a };
}

function permitArgs(p: SignedPermit | undefined, needed: bigint): PermitArgs {
  if (!p) return NO_PERMIT;
  const value = BigInt(p.value);
  if (value < needed) throw new Error(`the signed approval covers ${value} units; this needs ${needed}. Sign again.`);
  return permitFrom(p.signature, value, Number(p.deadline));
}

async function settle(j: Journal, id: string, kind: FlowKind, paying: string, run: (o: { nonce: number }) => Promise<never>): Promise<{ hash: string; at: string }> {
  j.processed[id] = { status: "pending", kind, at: new Date().toISOString(), outgoing: [] };
  await saveJournal(j);
  try {
    const sent = await send(`${kind} ${id}`, run);
    j.processed[id]!.outgoing.push(sent.hash);
    return { hash: sent.hash, at: sent.at };
  } catch (e) {
    if (e instanceof TxFailed && !e.final) {
      j.processed[id]!.error = e.message;
      if (e.hash) j.processed[id]!.outgoing.push(e.hash);
      await saveJournal(j);
      throw new Error(`submitted but not confirmed yet (${e.hash ? txUrl(e.hash) : "no hash"}); do not retry yet`);
    }
    delete j.processed[id]; // nothing moved
    await saveJournal(j);
    throw new Error(pullError(e instanceof Error ? e.message : String(e), paying));
  }
}

async function finish(j: Journal, id: string, result: Settlement, at: string): Promise<Settlement> {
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
    indexOnTape(result.kind, {
      account: result.account, usd: round6(result.usd), shares: result.shares, navPerShare: round6(result.navPerShare),
      feeUsd: result.feeUsd, txId: result.txId,
    }, result.txId, at);
  } catch {
    result.warning = "settled; the tape index failed";
  }
  return result;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export async function pullDeposit(address: string, usdUnits: number, permit?: SignedPermit): Promise<Settlement> {
  return exclusive(async () => {
    const { cfg, account } = checkAccount(address);
    if (!Number.isSafeInteger(usdUnits) || usdUnits < MIN_DEPOSIT_USD * 10 ** cfg.tokens.usd.decimals) {
      throw new Error(`the minimum deposit is ${MIN_DEPOSIT_USD} cbUSD`);
    }
    const p = permitArgs(permit, BigInt(usdUnits));
    const j = await readJournal();
    const nav = await vaultNav(); // the deposit isn't in the vault yet: pre-deposit NAV
    const shareUnits = depositShareUnits(usdUnits, nav.navPerShare, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);
    const id = `deposit:${randomUUID()}`;
    const sent = await settle(j, id, "deposit", "cbUSD", (o) =>
      desk().deposit(idHash(id), account, BigInt(usdUnits), BigInt(shareUnits), p, o) as Promise<never>);
    return finish(j, id, {
      kind: "deposit", status: "settled", account,
      usd: usdUnits / 10 ** cfg.tokens.usd.decimals,
      shares: shareUnits / 10 ** cfg.tokens.lp.decimals,
      navPerShare: nav.navPerShare, txId: sent.hash, payoutTxId: sent.hash, payoutTxIds: [sent.hash],
    }, sent.at);
  });
}

export async function pullWithdraw(address: string, lpUnits: number, permit?: SignedPermit): Promise<Settlement> {
  return exclusive(async () => {
    const { cfg, account } = checkAccount(address);
    if (!Number.isSafeInteger(lpUnits) || lpUnits <= 0) throw new Error("enter how many shares to withdraw");
    const p = permitArgs(permit, BigInt(lpUnits));
    const j = await readJournal();
    // The LP's shares are still outstanding, so this NAV counts them.
    const nav = await vaultNav();
    const plan = withdrawalPlan(lpUnits, nav, cfg.tokens.usd.decimals, cfg.tokens.lp.decimals);
    if (plan.cashUnits <= 0 && !plan.stocks.length) throw new Error("withdrawal too small to pay out");
    const id = `withdraw:${randomUUID()}`;
    const sent = await settle(j, id, "withdraw", "cbLP", (o) =>
      desk().withdraw(idHash(id), account, BigInt(lpUnits), BigInt(plan.cashUnits),
        plan.stocks.map((s) => s.tokenId), plan.stocks.map((s) => BigInt(s.units)), p, o) as Promise<never>);
    return finish(j, id, {
      kind: "withdraw", status: "settled", account, usd: plan.usd,
      shares: lpUnits / 10 ** cfg.tokens.lp.decimals, navPerShare: plan.navPerShare, txId: sent.hash,
      payoutTxId: sent.hash, payoutTxIds: [sent.hash], cashUsd: plan.cashUsd, feeUsd: plan.feeUsd,
      stocks: plan.stocks.map(({ symbol, tokens, valueUsd }) => ({ symbol, tokens, valueUsd })),
    }, sent.at);
  });
}
