import assert from "node:assert/strict";
import { test } from "node:test";
import { applyGuardrails, llmCostUsd, MAX_EXTRA_BPS, parseRss } from "./analyst.js";

const now = new Date("2026-12-02T20:00:00Z");

test("caps extra width by risk level and never goes negative", () => {
  const views = applyGuardrails({ symbols: [
    { symbol: "NVDA", risk: "elevated", extraBps: 500, reason: "earnings after close" },
    { symbol: "AAPL", risk: "low", extraBps: -40, reason: "minor" },
    { symbol: "SPY", risk: "high", extraBps: 1000, pause: false, reason: "FOMC" },
  ] }, "m", now, 90);
  const by = Object.fromEntries(views.map((v) => [v.symbol, v]));
  assert.equal(by.NVDA.extraBps, MAX_EXTRA_BPS.elevated);
  assert.equal(by.AAPL.extraBps, 0);
  assert.equal(by.SPY.extraBps, MAX_EXTRA_BPS.high);
});

test("risk none forces zero width; pause only allowed at high risk", () => {
  const views = applyGuardrails({ symbols: [
    { symbol: "TSLA", risk: "none", extraBps: 50, pause: true, reason: "x" },
    { symbol: "MSFT", risk: "elevated", extraBps: 30, pause: true, reason: "y" },
    { symbol: "AMZN", risk: "high", extraBps: 100, pause: true, reason: "halted" },
  ] }, "m", now, 90);
  const by = Object.fromEntries(views.map((v) => [v.symbol, v]));
  assert.equal(by.TSLA.extraBps, 0);
  assert.equal(by.TSLA.pause, false);
  assert.equal(by.MSFT.pause, false);
  assert.equal(by.AMZN.pause, true);
});

test("drops unknown and duplicate symbols, maps mTICKER, sets expiry", () => {
  const views = applyGuardrails({ symbols: [
    { symbol: "DOGE", risk: "high", extraBps: 100, reason: "nope" },
    { symbol: "mGOOGL", risk: "low", extraBps: 10, reason: "a" },
    { symbol: "GOOGL", risk: "high", extraBps: 150, reason: "dup ignored" },
  ] }, "m", now, 90);
  assert.equal(views.length, 1);
  assert.equal(views[0].symbol, "GOOGL");
  assert.equal(views[0].extraBps, 10);
  assert.equal(views[0].expiresAt, new Date(now.getTime() + 90 * 60_000).toISOString());
});

test("rejects malformed answers", () => {
  assert.throws(() => applyGuardrails({ nope: true }, "m", now, 90));
  assert.throws(() => applyGuardrails({ symbols: [{ symbol: "AAPL", risk: "extreme", extraBps: 1, reason: "" }] }, "m", now, 90));
});

test("parses Google News RSS newest first", () => {
  const xml = `<rss><channel><title>x</title>
  <item><title>Old &amp; news - CNBC</title><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><source url="u">CNBC</source></item>
  <item><title><![CDATA[Fresh headline]]></title><pubDate>Wed, 02 Dec 2026 18:00:00 GMT</pubDate><source url="u">Reuters</source></item>
  </channel></rss>`;
  const h = parseRss(xml, now.getTime());
  assert.equal(h[0].title, "Fresh headline");
  assert.equal(h[0].source, "Reuters");
  assert.equal(h[0].ageHours, 2);
  assert.equal(h[1].title, "Old & news - CNBC");
});

test("inference is booked at the provider's per-million-token price", () => {
  assert.equal(llmCostUsd({ prompt_tokens: 2_000_000, completion_tokens: 500_000 }, { inPerM: 0.15, outPerM: 0.6 }), 0.6);
  assert.equal(llmCostUsd(undefined, { inPerM: 0.15, outPerM: 0.6 }), 0);
  assert.equal(llmCostUsd({ prompt_tokens: 1000, completion_tokens: 1000 }, { inPerM: 0, outPerM: 0 }), 0);
});
