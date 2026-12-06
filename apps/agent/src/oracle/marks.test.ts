import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBytes32String } from "ethers";
import type { MarketState } from "../dealer/quote.js";
import { dueReason, encodePost, groupReasons, MARKS_ABI, markFor, type Mark, type Posted } from "./marks.js";

const now = new Date("2026-12-06T12:00:00Z"); // Sunday
const market = (over: Partial<MarketState> = {}): MarketState => ({
  symbol: "NVDA", now, referencePrice: 180, referenceTime: new Date("2026-12-04T21:00:00Z"), sharesPerToken: 1,
  cashOpen: false, nextOpen: new Date("2026-12-07T14:30:00Z"), unitAnomaly: false, eventRisk: undefined, ...over,
} as MarketState);

test("a closed stock carries the last print and a band for the drift since", () => {
  const m = markFor(market());
  assert.equal(m.status, "closed");
  assert.equal(m.price, 180);
  assert.equal(m.nextOpen, Date.parse("2026-12-07T14:30:00Z") / 1000);
  assert.ok(m.bandBps > 200 && m.bandBps < 600, `band ${m.bandBps}`);
});

test("event risk widens the band; an analyst pause or a unit anomaly pauses the mark", () => {
  const plain = markFor(market());
  assert.equal(markFor(market({ eventRisk: { label: "earnings", extraBps: 60 } })).bandBps, plain.bandBps + 60);
  assert.equal(markFor(market(), "paused by the AI analyst").status, "paused");
  assert.equal(markFor(market({ unitAnomaly: true })).status, "paused");
});

test("an open stock with a fresh print has a narrow band and no next open", () => {
  const m = markFor(market({ cashOpen: true, referenceTime: new Date(now.getTime() - 5_000) }));
  assert.equal(m.status, "open");
  assert.equal(m.nextOpen, 0);
  assert.ok(m.bandBps < 20, `band ${m.bandBps}`);
});

const mark: Mark = { symbol: "NVDA", price: 180, bandBps: 300, status: "closed", priceTime: 1, nextOpen: 2 };
const posted = (over: Partial<Posted> = {}): Posted => ({ ...mark, postedAt: now.getTime() - 60_000, ...over });

test("a stock is posted only when something a reader cares about changed", () => {
  assert.equal(dueReason(undefined, mark, now.getTime()), "first write");
  assert.equal(dueReason(posted(), mark, now.getTime()), null);
  assert.equal(dueReason(posted(), { ...mark, price: 180.5 }, now.getTime()), null);
  assert.match(dueReason(posted(), { ...mark, price: 181.5 }, now.getTime())!, /moved 0.83%/);
  assert.match(dueReason(posted(), { ...mark, bandBps: 400 }, now.getTime())!, /band widened/);
  assert.equal(dueReason(posted(), { ...mark, status: "open" }, now.getTime()), "now open");
});

test("heartbeats: 6 hours while closed, 30 minutes while open", () => {
  assert.equal(dueReason(posted({ postedAt: now.getTime() - 5 * 3_600_000 }), mark, now.getTime()), null);
  assert.equal(dueReason(posted({ postedAt: now.getTime() - 6 * 3_600_000 }), mark, now.getTime()), "heartbeat");
  const open = { ...mark, status: "open" as const };
  assert.equal(dueReason(posted({ status: "open", postedAt: now.getTime() - 31 * 60_000 }), open, now.getTime()), "heartbeat");
});

test("the post call encodes tickers as bytes32 and prices with 8 decimals", () => {
  const data = encodePost([{ ...mark, price: 182.12345678 }]);
  const [ids, marks] = MARKS_ABI.decodeFunctionData("post", data);
  assert.equal(decodeBytes32String(ids[0]), "NVDA");
  assert.equal(marks[0].price, 18212345678n);
  assert.equal(Number(marks[0].status), 2);
});

test("reasons are grouped so a write reads in one line", () => {
  const syms = ["AAPL", "NVDA", "TSLA", "SPY", "QQQ", "MSFT", "GOOGL", "AMZN"] as const;
  assert.equal(groupReasons(syms.map((s) => ({ mark: { ...mark, symbol: s }, reason: "heartbeat" }))), "all stocks: heartbeat");
  assert.equal(groupReasons([{ mark, reason: "moved 0.62%" }, { mark: { ...mark, symbol: "AAPL" }, reason: "heartbeat" }, { mark: { ...mark, symbol: "MSFT" }, reason: "heartbeat" }]), "NVDA: moved 0.62%; AAPL, MSFT: heartbeat");
});
