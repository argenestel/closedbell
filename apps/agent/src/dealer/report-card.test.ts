import assert from "node:assert/strict";
import { test } from "node:test";
import { grade, lessonFor, summarize, type Carry } from "./report-card.js";

const carry = (over: Partial<Carry> = {}): Carry => ({
  symbol: "NVDA", forOpen: "2026-12-07T14:30:00.000Z", closePrice: 100, halfSpreadBps: 300, bandBps: 250,
  stance: "light", heldTokens: 1, normalTokens: 2, analystRisk: "none", at: "2026-12-06T12:00:00.000Z", ...over,
});

test("a gap inside the half-spread counts as covered, and is measured in bands", () => {
  const g = grade(carry(), 102);
  assert.equal(g.gapPct, 2);
  assert.equal(g.spreadCovered, true);
  assert.equal(g.bands, 0.8);
  assert.equal(grade(carry(), 96).spreadCovered, false);
  assert.equal(grade(carry({ halfSpreadBps: null }), 96).spreadCovered, null);
});

test("holding less than normal into a drop saves money; into a rise it costs", () => {
  assert.equal(grade(carry(), 90).holdingEffectUsd, 10); // held 1 instead of 2, fell $10
  assert.equal(grade(carry(), 110).holdingEffectUsd, -10);
  assert.equal(grade(carry({ heldTokens: 2 }), 90).holdingEffectUsd, 0);
});

test("the analyst is graded on whether its rating matched the move", () => {
  assert.equal(grade(carry({ analystRisk: "high" }), 95).analystCall, "called it"); // 2 bands
  assert.equal(grade(carry({ analystRisk: "elevated" }), 100.5).analystCall, "cautious, quiet open");
  assert.equal(grade(carry({ analystRisk: "none" }), 95).analystCall, "missed");
  assert.equal(grade(carry({ analystRisk: "low" }), 101).analystCall, "right, quiet open");
});

test("a card sums up the open, and each stock gets a one-line lesson", () => {
  const s = summarize([grade(carry(), 102), grade(carry({ symbol: "AAPL" }), 94)]);
  assert.equal(s.spreadCovered, 1);
  assert.equal(s.spreadQuoted, 2);
  assert.equal(s.withinTwoBands, 1);
  assert.equal(s.biggestGap, "AAPL");
  assert.equal(s.holdingEffectUsd, 4);
  assert.match(lessonFor(grade(carry(), 90)), /stance light, held 50% of an even split, opened -10.00% \(4.0 bands\): made or saved \$10.00/);
});
