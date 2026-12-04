// Live testnet e2e for the LP vault: taker beta deposits 200 cbUSD, then redeems half its cbLP.
// Run: cd apps/agent && npx tsx scripts/e2e-vault.ts
// Safe to re-run: each run starts with fresh nonces; a run that died between sending funds and
// confirming is resumed first (the journal in data/vault.json records the e2e tx ids).
import { AccountId, Client, TransferTransaction } from "@hashgraph/sdk";
import { setTimeout as delay } from "node:timers/promises";
import { canonicalTxId, HASHSCAN, parseKey } from "../src/hedera/client.js";
import {
  confirmDeposit, confirmWithdraw, depositInstructions, EXIT_FEE_BPS, withdrawInstructions, vaultNav,
  type Settlement, type VaultNav,
} from "../src/vault/index.js";
import { mirrorJson, readJournal, saveJournal, vaultConfig } from "../src/vault/nav.js";

const DEPOSIT_USD = 200;
/** Allowance for reference-price moves between the NAV snapshot and settlement (1 bp). */
const DRIFT = 1e-4;

const cfg = vaultConfig();
const link = (txId: string) => HASHSCAN(`transaction/${canonicalTxId(txId) ?? txId}`);

function betaClient(): { id: string; client: Client } {
  const id = process.env.TAKER_BETA_ACCOUNT_ID;
  const raw = process.env.TAKER_BETA_PRIVATE_KEY;
  if (!id || !raw) throw new Error("TAKER_BETA_ACCOUNT_ID / TAKER_BETA_PRIVATE_KEY missing from apps/agent/.env");
  if (cfg.takers?.beta && cfg.takers.beta !== id) throw new Error("TAKER_BETA_ACCOUNT_ID does not match config/testnet.json");
  return { id, client: Client.forTestnet().setOperator(AccountId.fromString(id), parseKey(raw)) };
}

async function retrying<T>(label: string, fn: () => Promise<T>, timeoutMs = 90_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { return await fn(); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/retry|not found/i.test(msg) || Date.now() > deadline) throw new Error(`${label}: ${msg}`);
      await delay(3_000);
    }
  }
}

/** Consensus timestamp of a transaction, once the mirror node has it. */
const consensusOf = (txId: string) => retrying("mirror lookup", async () => {
  const d = await mirrorJson<{ transactions: { consensus_timestamp: string }[] }>(`transactions/${canonicalTxId(txId)}`);
  if (!d.transactions[0]) throw new Error("not found; retry");
  return d.transactions[0].consensus_timestamp;
});

async function lpUnits(account: string): Promise<number> {
  const d = await mirrorJson<{ tokens: { balance: number }[] }>(`accounts/${account}/tokens?token.id=${cfg.tokens.lp.id}`);
  return d.tokens[0]?.balance ?? 0;
}

async function send(client: Client, tokenId: string, from: string, units: number, memo: string, record: (id: string) => Promise<void>) {
  const tx = new TransferTransaction()
    .addTokenTransfer(tokenId, from, -units)
    .addTokenTransfer(tokenId, cfg.vault, units)
    .setTransactionMemo(memo)
    .setTransactionValidDuration(120)
    .freezeWith(client);
  const txId = canonicalTxId(tx.transactionId!.toString())!;
  await record(txId);
  await (await tx.execute(client)).getReceipt(client);
  return txId;
}

async function recordE2e(patch: { depositTxId?: string; withdrawTxId?: string; complete?: boolean }) {
  const j = await readJournal();
  j.e2e = { ...(j.e2e ?? {}), ...patch };
  await saveJournal(j);
}

async function resumePrevious() {
  const j = await readJournal();
  if (!j.e2e || j.e2e.complete) return;
  for (const [kind, txId] of [["deposit", j.e2e.depositTxId], ["withdraw", j.e2e.withdrawTxId]] as const) {
    if (!txId || j.processed[txId]) continue;
    try {
      const s = await retrying(`resume ${kind}`, () => (kind === "deposit" ? confirmDeposit(txId) : confirmWithdraw(txId)), 30_000);
      console.log(`Resumed unconfirmed ${kind} ${txId}: ${s.shares} cbLP, $${s.usd.toFixed(6)}`);
    } catch (e) {
      console.log(`Previous ${kind} ${txId} not resumable (${e instanceof Error ? e.message : e}); continuing`);
    }
  }
  await recordE2e({ complete: true });
}

function printNav(label: string, n: VaultNav) {
  console.log(`${label}: book $${n.bookValueUsd.toFixed(4)}, ${n.sharesOutstanding.toFixed(6)} cbLP outstanding, NAV/share ${n.navPerShare.toFixed(8)}, cash $${n.cashUsd.toFixed(2)}`);
}

function printSettlement(s: Settlement) {
  console.log(`  request   ${link(s.txId)}`);
  if (s.mintTxId) console.log(`  mint      ${link(s.mintTxId)}`);
  for (const id of s.payoutTxIds) console.log(`  payout    ${link(id)}`);
  if (s.burnTxId) console.log(`  burn      ${link(s.burnTxId)}`);
  if (s.hcsTxId) console.log(`  HCS       ${link(s.hcsTxId)}`);
  if (s.warning) console.log(`  warning   ${s.warning}`);
}

async function main() {
  const { id: beta, client } = betaClient();
  console.log(`ClosedBell vault e2e on testnet: vault ${cfg.vault}, LP ${beta}`);
  await resumePrevious();

  // Fixed fair values isolate the vault's accounting from market moves between snapshots.
  const before = await vaultNav();
  const prices = Object.fromEntries(before.positions.map((p) => [p.symbol, p.fairValue]));
  printNav("NAV before        ", before);

  // ---- deposit
  const dep = depositInstructions(beta);
  const depUnits = DEPOSIT_USD * 10 ** cfg.tokens.usd.decimals;
  const depTx = await send(client, dep.tokenId, beta, depUnits, dep.memo, (txId) => recordE2e({ depositTxId: txId, withdrawTxId: undefined, complete: false }));
  console.log(`\nBeta sent ${DEPOSIT_USD} cbUSD (${dep.memo}) ${link(depTx)}`);
  const deposit = await retrying("confirmDeposit", () => confirmDeposit(depTx));
  console.log(`Deposit settled: ${deposit.shares} cbLP at NAV/share ${deposit.navPerShare.toFixed(8)}`);
  printSettlement(deposit);
  await consensusOf(deposit.payoutTxIds.at(-1)!);
  const mid = await vaultNav({ fairValues: prices });
  printNav("NAV after deposit ", mid);
  const betaLp = await retrying("beta cbLP", async () => {
    const u = await lpUnits(beta);
    if (u < Math.round(deposit.shares * 10 ** cfg.tokens.lp.decimals)) throw new Error("retry: balance not indexed");
    return u;
  });
  console.log(`Beta holds ${betaLp / 10 ** cfg.tokens.lp.decimals} cbLP`);

  // ---- withdrawal of half of beta's cbLP
  const wd = withdrawInstructions(beta);
  const wdUnits = Math.floor(betaLp / 2);
  const wdTx = await send(client, wd.tokenId, beta, wdUnits, wd.memo, (txId) => recordE2e({ withdrawTxId: txId }));
  console.log(`\nBeta sent ${wdUnits / 10 ** cfg.tokens.lp.decimals} cbLP (${wd.memo}) ${link(wdTx)}`);
  const withdrawal = await retrying("confirmWithdraw", () => confirmWithdraw(wdTx));
  const stocks = (withdrawal.stocks ?? []).map((s) => `${s.tokens} ${s.symbol}`).join(", ");
  console.log(`Withdrawal settled: payout $${withdrawal.usd.toFixed(6)} (cash $${withdrawal.cashUsd}${stocks ? ` + ${stocks}` : ""}), exit fee $${withdrawal.feeUsd}, NAV/share ${withdrawal.navPerShare.toFixed(8)}`);
  printSettlement(withdrawal);
  await recordE2e({ complete: true });
  await consensusOf(withdrawal.burnTxId!);
  const after = await vaultNav({ fairValues: prices });
  printNav("NAV after withdraw", after);
  const live = await vaultNav();
  printNav("NAV now (live px) ", live);

  // ---- NAV per share stability (same fair values throughout)
  const dDep = mid.navPerShare / before.navPerShare - 1;
  const dWd = after.navPerShare / mid.navPerShare - 1;
  const feeBump = (withdrawal.feeUsd ?? 0) / after.sharesOutstanding / mid.navPerShare + 2 / 1e6 / after.sharesOutstanding;
  console.log(`\nNAV/share change: deposit ${(dDep * 1e4).toFixed(4)} bp, withdrawal ${(dWd * 1e4).toFixed(4)} bp (fee + rounding allows ≤ ${(feeBump * 1e4).toFixed(4)} bp, drift allowance ${DRIFT * 1e4} bp, exit fee ${EXIT_FEE_BPS} bps)`);
  const ok = Math.abs(dDep) <= DRIFT && dWd >= -DRIFT && dWd <= feeBump + DRIFT;
  console.log(ok ? "PASS: NAV per share stable within rounding + exit fee" : "FAIL: NAV per share moved more than rounding + exit fee (concurrent fills on the vault can cause this)");
  console.log(`HCS tape: ${HASHSCAN(`topic/${cfg.hcsTopic}`)}`);
  client.close();
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(`e2e-vault failed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
