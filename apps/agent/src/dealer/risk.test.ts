import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SYMBOLS } from "../market/reference.js";
import { symbolRiskState, type MarkedBook } from "./desk.js";
import { PnlLedger } from "./pnl.js";
import type { MarketState } from "./quote.js";
import { rebalanceOrder } from "./risk.js";

// Book of $10,000: $5,000 cash, eight symbols at $100 with a $625 target each.
function book(aaplTokens: number, opts: { cashOpen?: boolean; cashUsd?: number; source?: "onchain" | "simulated"; unitAnomaly?: boolean } = {}): MarkedBook {
  const now = new Date("2026-12-01T16:00:00Z");
  const tokens = Object.fromEntries(SYMBOLS.map(s => [s, 6.25])) as Record<string, number>;
  tokens.AAPL = aaplTokens;
  const cashUsd = opts.cashUsd ?? 10_000 - Object.values(tokens).reduce((a, b) => a + b * 100, 0);
  const markets = Object.fromEntries(SYMBOLS.map(s => [s, {
    symbol: s, now, referencePrice: 100, referenceTime: now, sharesPerToken: 1,
    cashOpen: opts.cashOpen ?? true, nextOpen: null, unitAnomaly: opts.unitAnomaly ?? false,
  } satisfies MarketState]));
  const bookValueUsd = cashUsd + Object.values(tokens).reduce((a, b) => a + b * 100, 0);
  return {
    book: { source: opts.source ?? "onchain", cashUsd, tokens, dailyPnlUsd: 0, dailyLossLimitUsd: bookValueUsd * 0.02 },
    bookValueUsd,
    prices: Object.fromEntries(SYMBOLS.map(s => [s, 100])),
    markets,
  };
}

test("no rebalance inside the ±35% band around the agent's target", () => {
  assert.equal(rebalanceOrder(book(8.4), "AAPL"), null); // +34.4%
  assert.equal(rebalanceOrder(book(4.1), "AAPL"), null); // −34.4%
});

test("a zero target redeems what's left even inside the band, but not dust", () => {
  const order = rebalanceOrder(book(2), "AAPL", undefined, 0); // $200 held, target $0
  assert.equal(order?.side, "redeem");
  assert.ok(Math.abs(order!.tokens - 2) < 1e-9);
  assert.equal(rebalanceOrder(book(0.15), "AAPL", undefined, 0), null); // $15 left: not worth the fee
  assert.equal(rebalanceOrder(book(3), "AAPL", undefined, 3.125), null); // 3.125%: $312 target, $300 held
});

test("drift above the band redeems the excess back to target", () => {
  const ctx = book(10); // $1,000 vs $625 target in a $10,000 book
  const order = rebalanceOrder(ctx, "AAPL");
  assert.ok(order);
  assert.equal(order.side, "redeem");
  assert.ok(Math.abs(order.tokens - 3.75) < 1e-9);
  assert.equal(order.expectedTokens, 10);
});

test("drift below the band mints toward target, capped by cash after the issuer fee", () => {
  const order = rebalanceOrder(book(2), "AAPL");
  assert.ok(order);
  assert.equal(order.side, "mint");
  assert.ok(Math.abs(order.tokens - 4.25) < 1e-9);
  const capped = rebalanceOrder(book(2), "AAPL", 100);
  assert.ok(capped);
  assert.ok(capped.tokens * 100 * 1.0005 <= 100 + 1e-9);
});

test("never rebalances while the exchange is closed, on unconfirmed units, or for a simulated book", () => {
  assert.equal(rebalanceOrder(book(10, { cashOpen: false }), "AAPL"), null);
  assert.equal(rebalanceOrder(book(2, { cashOpen: false }), "AAPL"), null);
  assert.equal(rebalanceOrder(book(10, { unitAnomaly: true }), "AAPL"), null);
  assert.equal(rebalanceOrder(book(10, { source: "simulated" }), "AAPL"), null);
});

test("a 2% daily loss from the ledger pauses quoting on every symbol", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-risk-"));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const l = new PnlLedger(join(dir, "pnl.json"), () => new Date("2026-12-01T16:00:00Z"));
  l.snapshot(10_200);
  const ctx = book(6.25);
  Object.assign(ctx.book, l.dailyRiskLimits(ctx.bookValueUsd)); // −$200 vs a $200 limit
  for (const symbol of SYMBOLS) {
    const state = symbolRiskState(ctx, symbol);
    assert.equal(state.mode, "paused");
    assert.match(state.reason, /daily loss/);
  }
  const ok = book(6.25);
  Object.assign(ok.book, l.dailyRiskLimits(10_100)); // −$100: still quoting
  assert.notEqual(symbolRiskState(ok, "AAPL").mode, "paused");
});
