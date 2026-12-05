import { strict as assert } from "node:assert";
import test from "node:test";
import { ledgerEntry, type LedgerTotals } from "./ledger-hcs.js";

const zero: LedgerTotals = { spreadUsd: 0, x402Usd: 0, x402Count: 0, hederaUsd: 0, dataUsd: 0, inferenceUsd: 0, issuerFeeUsd: 0, netPnlUsd: 0, fills: 0 };
const at = new Date("2026-12-04T03:00:00Z");

test("the first entry always publishes, with the whole history as the period", () => {
  const e = ledgerEntry(null, { ...zero, spreadUsd: 3, hederaUsd: 0.5, netPnlUsd: 2.5 }, at, "0.0.1");
  assert.ok(e);
  assert.equal(e.from, null);
  assert.equal(e.periodNetUsd, 2.5);
});

test("an entry carries only the change since the last one, plus running totals", () => {
  const prev = { at: "2026-12-04T02:00:00Z", totals: { ...zero, spreadUsd: 3, x402Usd: 0.01, x402Count: 2, hederaUsd: 0.5 } };
  const e = ledgerEntry(prev, { ...zero, spreadUsd: 4, x402Usd: 0.015, x402Count: 4, hederaUsd: 0.6, dataUsd: 0.001 }, at, "0.0.1");
  assert.ok(e);
  assert.deepEqual(e.revenue, { spreadUsd: 1, x402Usd: 0.005, x402Sales: 2 });
  assert.equal(e.costs.hederaUsd, 0.1);
  assert.equal(e.periodNetUsd, 0.904);
  assert.equal(e.total.revenueUsd, 4.015);
});

test("network fees alone don't trigger an entry (the publish fee would loop), but a daily heartbeat does", () => {
  const prev = { at: "2026-12-04T02:00:00Z", totals: { ...zero, hederaUsd: 0.5 } };
  assert.equal(ledgerEntry(prev, { ...zero, hederaUsd: 0.51 }, at, "0.0.1"), null);
  assert.ok(ledgerEntry(prev, { ...zero, hederaUsd: 0.51 }, new Date("2026-12-05T02:00:01Z"), "0.0.1"));
});
