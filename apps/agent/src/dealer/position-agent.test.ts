import assert from "node:assert/strict";
import { test } from "node:test";
import { guardStance, type StanceContext } from "./position-agent.js";

const ctx = (over: Partial<StanceContext> = {}): StanceContext => ({
  symbol: "NVDA", exchangeOpen: false, analystRisk: "none", analystPaused: false, lossUsedShare: 0, current: "normal", ...over,
});

test("a valid stance passes through", () => {
  assert.equal(guardStance("light", ctx()), "light");
  assert.equal(guardStance("flat", ctx()), "flat");
});

test("unknown or malformed stances keep the current one", () => {
  assert.equal(guardStance("all-in", ctx()), null);
  assert.equal(guardStance(3, ctx()), null);
  assert.equal(guardStance(undefined, ctx()), null);
});

test("high risk or a paused stock caps the stance at light", () => {
  assert.equal(guardStance("normal", ctx({ analystRisk: "high" })), "light");
  assert.equal(guardStance("heavy", ctx({ analystPaused: true, exchangeOpen: true })), "light");
  assert.equal(guardStance("flat", ctx({ analystRisk: "high" })), "flat");
});

test("heavy needs an open exchange and no analyst risk", () => {
  assert.equal(guardStance("heavy", ctx({ exchangeOpen: false })), "normal");
  assert.equal(guardStance("heavy", ctx({ exchangeOpen: true, analystRisk: "low" })), "normal");
  assert.equal(guardStance("heavy", ctx({ exchangeOpen: true })), "heavy");
});

test("past half the daily loss limit, nothing may add exposure", () => {
  assert.equal(guardStance("normal", ctx({ current: "light", lossUsedShare: 0.6 })), "light");
  assert.equal(guardStance("flat", ctx({ current: "light", lossUsedShare: 0.6 })), "flat");
  assert.equal(guardStance("normal", ctx({ current: "light", lossUsedShare: 0.3 })), "normal");
});
