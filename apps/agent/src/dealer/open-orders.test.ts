import assert from "node:assert/strict";
import { test } from "node:test";
import { openReached, settleAtOpen } from "./open-orders.js";

test("a buy for the open pays the opening price plus the fee", () => {
  const r = settleAtOpen({ side: "buy", limitPrice: null }, 100, 140, 15);
  assert.ok(r.fill);
  assert.equal(r.price.toFixed(2), "140.21");
  assert.equal(r.usd, 100);
  assert.equal(r.tokens.toFixed(6), (100 / 140.21).toFixed(6));
});

test("a sell for the open gets the opening price minus the fee", () => {
  const r = settleAtOpen({ side: "sell", limitPrice: null }, 0.5, 200, 15);
  assert.ok(r.fill);
  assert.equal(r.price.toFixed(2), "199.70");
  assert.equal(r.tokens, 0.5);
  assert.equal(r.usd.toFixed(2), "99.85");
});

test("a limit not met refunds instead of filling", () => {
  const buy = settleAtOpen({ side: "buy", limitPrice: 140 }, 100, 140, 15);
  assert.equal(buy.fill, false);
  assert.match((buy as { reason: string }).reason, /above your \$140.00 limit/);
  assert.equal(settleAtOpen({ side: "buy", limitPrice: 141 }, 100, 140, 15).fill, true);
  const sell = settleAtOpen({ side: "sell", limitPrice: 200 }, 1, 200, 15);
  assert.equal(sell.fill, false);
  assert.match((sell as { reason: string }).reason, /below your/);
});

test("no usable price never fills", () => {
  assert.equal(settleAtOpen({ side: "buy", limitPrice: null }, 100, 0).fill, false);
  assert.equal(settleAtOpen({ side: "buy", limitPrice: null }, 0, 140).fill, false);
});

test("an order waits for a live price printed after its open", () => {
  const open = "2026-12-07T14:30:00.000Z";
  const at = (iso: string) => new Date(iso);
  assert.equal(openReached({ cashOpen: false, now: at("2026-12-07T14:29:00Z"), referenceTime: at("2026-12-07T14:28:59Z") }, open), false);
  // Open, but the latest price is Friday's: not yet.
  assert.equal(openReached({ cashOpen: true, now: at("2026-12-07T14:30:05Z"), referenceTime: at("2026-12-04T21:00:00Z") }, open), false);
  assert.equal(openReached({ cashOpen: true, now: at("2026-12-07T14:30:20Z"), referenceTime: at("2026-12-07T14:30:12Z") }, open), true);
  // A stale feed after the open doesn't count either.
  assert.equal(openReached({ cashOpen: true, now: at("2026-12-07T14:40:00Z"), referenceTime: at("2026-12-07T14:30:12Z") }, open), false);
});
