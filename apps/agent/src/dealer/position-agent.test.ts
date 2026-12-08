import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_PCT, EVEN_PCT, flowBySymbol, guardTarget, MAX_PCT, RISKY_MAX_PCT, stanceFor, type TargetContext } from "./position-agent.js";

const ctx = (over: Partial<TargetContext> = {}): TargetContext => ({
  symbol: "NVDA", exchangeOpen: true, analystRisk: "none", analystPaused: false, lossUsedShare: 0, currentPct: EVEN_PCT, ...over,
});

test("the agent's limit passes through, rounded to a quarter point and kept within the floor and the cap", () => {
  assert.equal(guardTarget(4, ctx()), 4);
  assert.equal(guardTarget(0, ctx()), MIN_PCT);
  assert.equal(guardTarget("2.6", ctx()), 2.5);
  assert.equal(guardTarget(40, ctx()), MAX_PCT);
  assert.equal(guardTarget(-3, ctx()), MIN_PCT);
});

test("unknown or malformed answers keep the current target", () => {
  for (const bad of ["all-in", "", undefined, null, Number.NaN, {}]) assert.equal(guardTarget(bad, ctx()), null);
});

test("high risk or a paused stock is capped", () => {
  assert.equal(guardTarget(8, ctx({ analystRisk: "high" })), RISKY_MAX_PCT);
  assert.equal(guardTarget(8, ctx({ analystPaused: true })), RISKY_MAX_PCT);
  assert.equal(guardTarget(1, ctx({ analystRisk: "high" })), MIN_PCT);
});

test("more than an even split needs an open exchange and little or no risk", () => {
  assert.equal(guardTarget(10, ctx({ exchangeOpen: false })), EVEN_PCT);
  assert.equal(guardTarget(10, ctx({ analystRisk: "elevated" })), EVEN_PCT);
  assert.equal(guardTarget(10, ctx({ analystRisk: "low" })), 10);
  assert.equal(guardTarget(4, ctx({ exchangeOpen: false })), 4);
});

test("past half the daily loss limit, no target may go up", () => {
  assert.equal(guardTarget(6, ctx({ currentPct: 3, lossUsedShare: 0.6 })), 3);
  assert.equal(guardTarget(1, ctx({ currentPct: 3, lossUsedShare: 0.6 })), MIN_PCT);
  assert.equal(guardTarget(6, ctx({ currentPct: 3, lossUsedShare: 0.3 })), 6);
});

test("flow counts outside customers and the team's bots apart", () => {
  const f = flowBySymbol([
    { symbol: "AAPL", side: "buy", notionalUsd: 100, spreadUsd: 1.5, taker: "0.0.1" },
    { symbol: "AAPL", side: "sell", notionalUsd: 40, spreadUsd: 0.5, taker: "0.0.9" },
    { symbol: "AAPL", side: "buy", notionalUsd: 20, spreadUsd: 0.25, taker: "0.0.9" },
  ], ["0.0.9"]);
  assert.deepEqual(f.AAPL, { customerBuysUsd: 100, customerSellsUsd: 0, botBuysUsd: 20, botSellsUsd: 40, trades: 3, spreadEarnedUsd: 2.25 });
});

test("labels follow the share of the vault", () => {
  assert.equal(stanceFor(0), "flat");
  assert.equal(stanceFor(3), "light");
  assert.equal(stanceFor(EVEN_PCT), "normal");
  assert.equal(stanceFor(10), "heavy");
});
