import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBots, pickDeposit, pickMove } from "./traders.js";

const prices = { AAPL: 300, NVDA: 130 };
const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };

test("buys a random stock for $15 to $150 when it holds nothing", () => {
  const m = pickMove({}, prices, 5_000, seq(0, 0.9));
  assert.deepEqual(m, { symbol: "NVDA", side: "buy", usd: 15 });
});

test("sells part of a holding, never more than 90% of it", () => {
  const m = pickMove({ AAPL: 0.1 }, prices, 5_000, seq(1, 0.1, 0));
  assert.equal(m?.side, "sell");
  assert.equal(m?.symbol, "AAPL");
  assert.ok(m!.usd <= 27);
});

test("sells instead of buying when cash runs low, and stops with nothing to sell", () => {
  assert.equal(pickMove({ NVDA: 1 }, prices, 10, seq(0.5, 0.9, 0))?.side, "sell");
  assert.equal(pickMove({}, prices, 10, seq(0.5)), null);
});

test("parses bot keys and rejects malformed ones", () => {
  const k1 = "0x" + "a1".repeat(32), k2 = "b2".repeat(32);
  assert.deepEqual(parseBots(` ${k1}, ${k2} `), [k1, k2]);
  assert.deepEqual(parseBots(undefined), []);
  assert.throws(() => parseBots("0.0.1:aa"));
});

test("deposits the opening amount once, then small top-ups only with cash to spare", () => {
  assert.equal(pickDeposit(0, 10_000, 2_500), 2_500);
  assert.equal(pickDeposit(0, 2_000, 2_500), null);
  assert.equal(pickDeposit(100, 10_000, 2_500, seq(0.5)), null);
  assert.equal(pickDeposit(100, 10_000, 2_500, seq(0, 0.5)), 300);
  assert.equal(pickDeposit(100, 3_200, 2_500, seq(0, 0.5)), null);
});
