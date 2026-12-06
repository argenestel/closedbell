import assert from "node:assert/strict";
import { test } from "node:test";
import type { DealerQuote } from "./api";
import { openEstimate, outcome, phi } from "./outcome";
import { heldLabel } from "./heldLabel";
import { duration } from "./format";

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

// A $100 buy of mNVDA over the weekend: fair $138.81, ask $145.20, ±3% typical move to the open.
const buy = {
  ok: true, symbol: "NVDA", side: "buy", fairValue: 138.81, bid: 132.98, ask: 145.2, tokens: 100 / 145.2, notionalUsd: 100,
  outlook: { openHalfSpreadBps: 15, moveSdPct: 3 },
} as unknown as DealerQuote;

test("normal CDF", () => {
  close(phi(0), 0.5);
  close(phi(1.96), 0.975, 1e-4);
  close(phi(-1), 1 - phi(1));
});

test("a weekend buy: break-even is the ask grossed up for the open spread, and an unchanged open loses", () => {
  const o = outcome(buy, "buy")!;
  close(o.breakEven, 145.2 / (1 - 0.0015));
  assert.ok(o.pnlAt(138.81) < 0);
  close(o.pnlAt(o.breakEven), 0, 1e-9);
  // Break-even is about 4.8% above fair with a 3% SD: well under a coin flip.
  assert.ok(o.chance! > 0.05 && o.chance! < 0.1, `chance ${o.chance}`);
  assert.ok(o.lo < 138.81 && o.hi > o.breakEven);
});

test("a sell gains when the stock opens lower", () => {
  const o = outcome({ ...buy, side: "sell", tokens: 100 / 132.98 } as DealerQuote, "sell")!;
  close(o.breakEven, 132.98 / (1 - 0.0015));
  assert.ok(o.pnlAt(120) > 0 && o.pnlAt(150) < 0);
});

test("no outcome without a usable quote, and no chance without a move estimate", () => {
  assert.equal(outcome(null, "buy"), null);
  assert.equal(outcome({ ...buy, ok: false } as DealerQuote, "buy"), null);
  assert.equal(outcome({ ...buy, outlook: { openHalfSpreadBps: 15, moveSdPct: 0 } } as DealerQuote, "buy")!.chance, null);
});

test("an order for the open, if it opens unchanged", () => {
  const b = openEstimate(138.81, "buy", 15, { usd: 100 });
  close(b.price, 138.81 * 1.0015);
  close(b.tokens, 100 / (138.81 * 1.0015));
  assert.equal(b.usd, 100);
  const shares = openEstimate(200, "buy", 15, { tokens: 0.5 });
  close(shares.usd, 0.5 * 200.3);
  const s = openEstimate(200, "sell", 15, { usd: 100 });
  close(s.tokens, 0.5);
  close(s.usd, 0.5 * 199.7);
});

test("labels", () => {
  assert.equal(heldLabel({ side: "buy", heldUnits: "1500000", symbol: "AAPL" }, 6, 8), "$1.50");
  assert.equal(heldLabel({ side: "sell", heldUnits: "50000000", symbol: "NVDA" }, 6, 8), "0.500000 mNVDA");
  assert.equal(typeof duration(90_000), "string");
});
