import assert from "node:assert/strict";
import { test } from "node:test";
import { quote, type InventoryState, type MarketState } from "./quote.js";

const fri = new Date("2026-12-04T20:59:00Z"); // Fri 15:59 ET
const sat = new Date("2026-12-05T15:00:00Z"); // Sat 10:00 ET
const mon = new Date("2026-12-07T14:30:00Z"); // Mon 09:30 ET

const open: MarketState = {
  symbol: "AAPL",
  now: new Date("2026-12-03T16:00:00Z"),
  referencePrice: 354,
  referenceTime: new Date("2026-12-03T15:59:58Z"),
  sharesPerToken: 1,
  cashOpen: true,
  nextOpen: null,
  unitAnomaly: false,
};
const closed: MarketState = { ...open, now: sat, referenceTime: fri, cashOpen: false, nextOpen: mon };
const inv: InventoryState = { tokens: 0.6, cashUsd: 500, bookValueUsd: 1000, dailyPnlUsd: 0, dailyLossLimitUsd: 20 };

test("open market quotes tight around fair value", () => {
  const q = quote(open, inv, { side: "buy", sizeUsd: 50 });
  assert.ok(q.ok);
  assert.ok(q.components.halfSpreadBps < 40, `half-spread ${q.components.halfSpreadBps}`);
  assert.equal(q.components.stalenessBps, 0);
  assert.ok(q.ask > q.fairValue && q.bid < q.fairValue);
});

test("closed market still quotes, but wider, and says why", () => {
  const o = quote(open, inv, { side: "buy", sizeUsd: 50 });
  const c = quote(closed, inv, { side: "buy", sizeUsd: 50 });
  assert.ok(o.ok && c.ok);
  assert.ok(c.components.halfSpreadBps > o.components.halfSpreadBps * 2);
  assert.ok(c.reasons.some((r) => r.includes("exchange closed")));
});

test("more volatile stocks get wider weekend spreads", () => {
  const a = quote(closed, inv, { side: "buy", sizeUsd: 50 });
  const t = quote({ ...closed, symbol: "TSLA", referencePrice: 413 }, { ...inv, tokens: 0.5 }, { side: "buy", sizeUsd: 50 });
  assert.ok(a.ok && t.ok);
  assert.ok(t.components.stalenessBps > a.components.stalenessBps);
});

test("pauses right before the open", () => {
  const q = quote({ ...closed, now: new Date(mon.getTime() - 3 * 60_000) }, inv, { side: "buy", sizeUsd: 50 });
  assert.equal(q.ok, false);
  assert.equal(q.ok === false && q.mode, "paused");
});

test("pauses on a split-like move", () => {
  const q = quote({ ...open, unitAnomaly: true }, inv, { side: "buy", sizeUsd: 50 });
  assert.equal(q.ok, false);
});

test("refuses what it cannot deliver", () => {
  const q = quote(open, { ...inv, tokens: 0.05 }, { side: "buy", sizeUsd: 100 });
  assert.equal(q.ok, false);
});

test("holding too many tokens skews prices toward selling", () => {
  const heavy = quote(open, { ...inv, tokens: 1.1 }, { side: "buy", sizeUsd: 20 });
  const light = quote(open, { ...inv, tokens: 0.2 }, { side: "buy", sizeUsd: 20 });
  assert.ok(heavy.ok && light.ok);
  assert.ok(heavy.mid < light.mid);
});

test("stops at the daily loss limit", () => {
  const q = quote(open, { ...inv, dailyPnlUsd: -25 }, { side: "buy", sizeUsd: 20 });
  assert.equal(q.ok, false);
});

test("bigger orders pay more impact", () => {
  const s = quote(open, inv, { side: "buy", sizeUsd: 20 });
  const b = quote(open, inv, { side: "buy", sizeUsd: 180 });
  assert.ok(s.ok && b.ok);
  assert.ok(b.components.sizeBps > s.components.sizeBps);
});

test("a zero target (the position agent wants none) leans quotes toward selling", () => {
  const normal = quote(closed, { ...inv, targetUsd: 0.6 * 354 }, { side: "buy", sizeUsd: 50 });
  const none = quote(closed, { ...inv, targetUsd: 0 }, { side: "buy", sizeUsd: 50 });
  assert.ok(normal.ok && none.ok);
  assert.equal(Math.abs(normal.components.skewBps), 0);
  assert.ok(none.components.skewBps < 0, `skew ${none.components.skewBps}`);
  assert.ok(none.ask < normal.ask && none.bid < normal.bid);
});
