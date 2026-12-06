import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { FillEvent, VaultEvent } from "./events.js";
import { PnlLedger } from "./pnl.js";

function ledger(start = "2026-12-01T15:00:00Z") {
  const dir = mkdtempSync(join(tmpdir(), "cb-pnl-"));
  const clock = { now: new Date(start) };
  const l = new PnlLedger(join(dir, "pnl.json"), () => clock.now);
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  return { l, clock, path: join(dir, "pnl.json") };
}

let seq = 0;
function fill(side: "buy" | "sell", price: number, fairValue: number, tokens: number): FillEvent {
  seq++;
  return {
    quoteId: `q${seq}`, symbol: "AAPL", side, tokens, price, fairValue, notionalUsd: price * tokens,
    taker: "0.0.11684061", txId: `0.0.11684061@1764600000.${String(seq).padStart(9, "0")}`, consensusAt: "2026-12-01T15:00:01Z",
  };
}
const flow = (kind: "deposit" | "withdraw", usd: number): VaultEvent =>
  ({ kind, account: "0.0.11684061", usd, shares: usd, navPerShare: 1, txId: `0.0.11684061-1764600001-${++seq}` });

test("spread is the desk's edge at fill time and is not double-counted as inventory P&L", () => {
  const { l } = ledger();
  l.snapshot(1000);
  l.recordFill(fill("buy", 101, 100, 1)); // taker buys at the ask: +1
  l.recordFill(fill("sell", 99, 100, 2)); // taker sells at the bid: +2
  const snap = l.snapshot(1003);
  assert.equal(snap.spreadUsd, 3);
  assert.equal(snap.inventoryPnlUsd, 0);
  const s = l.summary();
  assert.equal(s.spreadEarnedUsd, 3);
  assert.equal(s.inventoryPnlUsd, 0);
  assert.equal(s.netPnlUsd, 3);
  assert.equal(s.fills.length, 2);
});

test("a price move after the fill is inventory P&L, not spread", () => {
  const { l } = ledger();
  l.snapshot(1000);
  l.recordFill(fill("sell", 99, 100, 1));
  l.snapshot(1001);
  const moved = l.snapshot(990); // marks fall
  assert.equal(moved.inventoryPnlUsd, -11);
  assert.equal(l.summary().spreadEarnedUsd, 1);
  assert.equal(l.summary().netPnlUsd, -10);
});

test("deposits and withdrawals move the book but are not profit", () => {
  const { l } = ledger();
  l.snapshot(1000);
  l.recordFlow(flow("deposit", 500));
  assert.equal(l.snapshot(1500).inventoryPnlUsd, 0);
  l.recordFlow(flow("withdraw", 200));
  assert.equal(l.snapshot(1300).inventoryPnlUsd, 0);
  const s = l.summary();
  assert.equal(s.netPnlUsd, 0);
  assert.equal(s.flowsUsd, 300);
  assert.equal(l.dailyRiskLimits(1300).dailyPnlUsd, 0);
});

test("issuer fees are book costs; Hedera fees are off-book and a mirror figure replaces the estimate", () => {
  const { l } = ledger();
  l.snapshot(1000);
  l.recordCost("0.0.8385085@1764600000.000000001", "issuer-fee", 0.5);
  const snap = l.snapshot(999.5);
  assert.equal(snap.inventoryPnlUsd, 0);
  assert.equal(snap.bookCostsUsd, 0.5);
  l.recordCost("0.0.11684059@1764600000.000000002", "hedera", 0.0001);
  l.recordCost("0.0.11684059-1764600000-000000002", "hedera", 0.0001); // same tx, other id format
  assert.equal(l.summary().costsUsd, 0.5001);
  l.recordCost("0.0.11684059-1764600000-000000002", "hedera", 0.00008, "mirror");
  l.recordCost("0.0.11684059-1764600000-000000002", "hedera", 0.0001); // estimate cannot overwrite mirror
  assert.equal(l.summary().costsUsd, 0.50008);
  assert.equal(l.summary().netPnlUsd, -0.50008);
});

test("duplicate fill events are recorded once", () => {
  const { l } = ledger();
  const e = fill("buy", 101, 100, 1);
  assert.ok(l.recordFill(e));
  assert.equal(l.recordFill(e), null);
  assert.equal(l.summary().spreadEarnedUsd, 1);
});

test("daily P&L includes the unsnapshotted mark, resets at UTC midnight, and survives a restart", () => {
  const { l, clock, path } = ledger("2026-12-01T20:00:00Z");
  l.snapshot(1000);
  const intraday = l.dailyRiskLimits(975);
  assert.equal(intraday.dailyPnlUsd, -25);
  assert.equal(intraday.dailyLossLimitUsd, 19.5);
  l.snapshot(975);
  const reopened = new PnlLedger(path, () => clock.now);
  assert.equal(reopened.summary().dailyPnlUsd, -25);
  clock.now = new Date("2026-12-02T00:00:01Z");
  assert.equal(reopened.dailyRiskLimits(975).dailyPnlUsd, 0);
  assert.equal(reopened.summary().netPnlUsd, -25);
});

test("risk checkpoints persist and clear fields", () => {
  const { l } = ledger();
  l.updateCheckpoint("AAPL", { stateKey: "x", pendingTx: "0.0.1@1.2" });
  l.updateCheckpoint("AAPL", { pendingTx: undefined });
  assert.deepEqual(l.checkpoint("AAPL"), { stateKey: "x" });
});

test("the risk lock is exclusive until released or stale", () => {
  const { l, clock } = ledger();
  assert.ok(l.tryAcquireLock("a"));
  assert.equal(l.tryAcquireLock("b"), false);
  l.releaseLock("b"); // not the owner: no effect
  assert.equal(l.tryAcquireLock("b"), false);
  l.releaseLock("a");
  assert.ok(l.tryAcquireLock("b"));
  clock.now = new Date(clock.now.getTime() + 6 * 60_000);
  assert.ok(l.tryAcquireLock("c"));
});

test("a lock held by a process that has exited is free at once", () => {
  const { l } = ledger();
  // Live holder (this test process): still exclusive.
  assert.ok(l.tryAcquireLock(`${process.pid}:live`));
  assert.equal(l.tryAcquireLock("2:other"), false);
  l.releaseLock(`${process.pid}:live`);
  // Holder pid that cannot exist (above the kernel's pid_max): a restart or crash mid-tick.
  assert.ok(l.tryAcquireLock("2147483646:gone"));
  assert.ok(l.tryAcquireLock(`${process.pid}:next`));
});

test("mirror fee refresh counts only vault-paid transactions and advances the cursor", async () => {
  const { l } = ledger();
  const vault = "0.0.11684059";
  const calls: string[] = [];
  const pages: Record<string, unknown> = {
    rate: { current_rate: { cent_equivalent: 1000, hbar_equivalent: 100 } }, // $0.10 / HBAR
    txs: { transactions: [
      { transaction_id: `${vault}-1764600000-000000001`, charged_tx_fee: 100_000, consensus_timestamp: "1796137301.000000001" },
      { transaction_id: `0.0.11684061-1764600000-000000002`, charged_tx_fee: 500_000, consensus_timestamp: "1796137302.000000001" },
    ], links: { next: null } },
  };
  const fetcher = async (url: string) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => url.includes("exchangerate") ? pages.rate : pages.txs };
  };
  assert.deepEqual(await l.refreshCosts(vault, fetcher), { added: 1 });
  assert.equal(l.summary().costsUsd, 0.0001);
  await l.refreshCosts(vault, fetcher);
  assert.equal(l.summary().costsUsd, 0.0001); // re-reading the same page is idempotent
  assert.match(calls.at(-1)!, /timestamp=gt:1796137302\.000000001/);
});

test("x402 service revenue adds to net P&L once per settlement and never moves the book", () => {
  const { l } = ledger();
  {
    l.snapshot(1000);
    const r = { id: "0.0.7162784@1796351144.283389147", kind: "x402" as const, usd: 0.0025, amount: "5000000", asset: "0.0.0", payer: "0.0.42", resource: "/api/x402/signal/AAPL" };
    assert.ok(l.recordRevenue(r));
    assert.equal(l.recordRevenue({ ...r, id: "0.0.7162784-1796351144-283389147" }), null, "same tx in the other id form is a duplicate");
    l.recordCost("x402:0.0.7162784@1796351103.272563842", "data", 0.0005);
    const s = l.summary();
    assert.equal(s.serviceRevenueUsd, 0.0025);
    assert.equal(s.costsByKind.data, 0.0005);
    assert.equal(s.netPnlUsd, 0.002);
    assert.equal(s.revenue.length, 1);
    assert.equal(l.snapshot(1000).inventoryPnlUsd, 0, "off-book revenue is not inventory");
  }
});
