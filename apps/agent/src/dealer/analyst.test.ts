import assert from "node:assert/strict";
import { test } from "node:test";
import { applyGuardrails, combine, llmCostUsd, MAX_EXTRA_BPS, modelLabel, parseRss } from "./analyst.js";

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

const vote = (model: string, risk: "none" | "low" | "elevated" | "high", extraBps: number, pause = false) =>
  applyGuardrails({ symbols: [{ symbol: "NVDA", risk, extraBps, pause, reason: `${model} says ${risk}` }] }, model, now, 90)[0];

test("panel acts on the highest level at least half the models back", () => {
  const four = combine([vote("deepseek-v4.1-flash", "elevated", 40), vote("qwen4-max", "elevated", 60), vote("glm-5.3", "low", 10), vote("grok-4.6", "high", 150)], now, 90);
  assert.equal(four.risk, "elevated");
  assert.equal(four.agree, 2);
  assert.equal(four.of, 4);
  assert.equal(four.extraBps, 60); // median of 40, 60, 150 capped at the elevated limit
  assert.equal(four.reason, "deepseek-v4.1-flash says elevated");
  assert.equal(four.votes?.length, 4);
  // One model alone can't widen: three say none.
  const lone = combine([vote("a", "none", 0), vote("b", "none", 0), vote("c", "none", 0), vote("grok-4.6", "high", 150, true)], now, 90);
  assert.equal(lone.risk, "none");
  assert.equal(lone.extraBps, 0);
  assert.equal(lone.pause, false);
});

test("panel pause needs half the models; two answers take the more cautious", () => {
  const paused = combine([vote("a", "high", 150, true), vote("b", "high", 100, true), vote("c", "none", 0)], now, 90);
  assert.equal(paused.risk, "high");
  assert.equal(paused.pause, true);
  const notPaused = combine([vote("a", "high", 150, true), vote("b", "high", 100, false), vote("c", "low", 0), vote("d", "none", 0)], now, 90);
  assert.equal(notPaused.risk, "high");
  assert.equal(notPaused.pause, false);
  const two = combine([vote("a", "low", 10), vote("b", "elevated", 50)], now, 90);
  assert.equal(two.risk, "elevated");
  assert.equal(two.extraBps, 50);
  assert.equal(combine([vote("a", "low", 15)], now, 90).risk, "low");
});

test("model labels read as product names", () => {
  assert.equal(modelLabel("deepseek-v4.1-flash"), "DeepSeek V4.1 Flash");
  assert.equal(modelLabel("qwen4-max"), "Qwen 4 Max");
  assert.equal(modelLabel("glm-5.3"), "GLM 5.3");
  assert.equal(modelLabel("grok-4.6"), "Grok 4.6");
  assert.equal(modelLabel("deepseek/deepseek-v4.1-flash"), "DeepSeek V4.1 Flash");
});
