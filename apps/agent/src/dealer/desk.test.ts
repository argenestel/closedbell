import { strict as assert } from "node:assert";
import test from "node:test";
import { symbolRiskState, type MarkedBook } from "./desk.js";
import type { MarketState } from "./quote.js";

// tokens is the vault's position: minus what holders own.
function marked(tokens = -1, overrides: Partial<MarketState> = {}): MarkedBook {
  const now = new Date("2026-12-01T16:00:00Z");
  const market: MarketState = {
    symbol: "AAPL", now, referencePrice: 100, referenceTime: now, sharesPerToken: 1,
    cashOpen: true, nextOpen: null, unitAnomaly: false, ...overrides,
  };
  return {
    book: { source: "onchain", tokens: { AAPL: tokens }, cashUsd: 1000 - tokens * 100, dailyPnlUsd: 0, dailyLossLimitUsd: 20 },
    bookValueUsd: 1000, prices: { AAPL: 100 }, markets: { AAPL: market },
  };
}

test("a stock at its limit still buys back from holders but sells no more", () => {
  // Holders own $1,000 of AAPL in a $1,000 vault: far past any limit the agent can set.
  const state = symbolRiskState(marked(-10), "AAPL");
  assert.equal(state.mode, "quoting");
  assert.deepEqual(state.blockedSides, ["buy"]);
  assert.match(state.reason, /sold as much/);
});

test("with room under the limit both sides quote", () => {
  assert.deepEqual(symbolRiskState(marked(-0.1), "AAPL").blockedSides, []);
});

test("both sides pause at the daily loss boundary", () => {
  const ctx = marked();
  ctx.book.dailyPnlUsd = -20;
  const state = symbolRiskState(ctx, "AAPL");
  assert.equal(state.mode, "paused");
  assert.deepEqual(state.blockedSides.sort(), ["buy", "sell"]);
  assert.match(state.reason, /daily loss/);
});

test("pre-open states surface the quote engine's widening and freeze", () => {
  const ctx = marked(1, { cashOpen: false, nextOpen: new Date("2026-12-01T16:30:00Z") });
  const widened = symbolRiskState(ctx, "AAPL");
  assert.equal(widened.mode, "widened");
  assert.match(widened.reason, /open approaching/);
  ctx.markets.AAPL.nextOpen = new Date("2026-12-01T16:04:00Z");
  const paused = symbolRiskState(ctx, "AAPL");
  assert.equal(paused.mode, "paused");
  assert.match(paused.reason, /before the open/);
});
