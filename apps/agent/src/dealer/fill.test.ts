import assert from "node:assert/strict";
import test from "node:test";
import { keccak256, Wallet } from "ethers";
import base from "../../config/base-sepolia.json" with { type: "json" };
import type { NetworkConfig } from "../config.js";
import { TxFailed } from "../base/chain.js";
import { bus, type FillEvent } from "./events.js";
import { createFillService, toUnits, type FillArgs } from "./fill.js";
import type { Quote, TakerSide } from "./quote.js";

const quoteId = "3abd08b9-62f6-4f9c-8e17-62bc6f1960ff";
const cfg = base as unknown as NetworkConfig;
const taker = "0x000000000000000000000000000000000000bEEF";
const sig = Wallet.createRandom().signingKey.sign(keccak256("0x01")).serialized;
type FirmQuote = Extract<Quote, { ok: true }>;
type Overrides = NonNullable<Parameters<typeof createFillService>[0]>;

function quote(side: TakerSide = "buy", ttlMs = 30_000): FirmQuote {
  return {
    ok: true, symbol: "AAPL", mode: "open", side, fairValue: 100, mid: 100,
    bid: 99, ask: 101, price: side === "buy" ? 101 : 99,
    notionalUsd: 25.0000001, tokens: 0.250000019,
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    components: { baseBps: 100, stalenessBps: 0, eventBps: 0, sizeBps: 0, skewBps: 0, halfSpreadBps: 100 },
    reasons: [], referenceAgeSec: 0, outlook: { moveSdPct: 0, openHalfSpreadBps: 100 },
  };
}

function service(q: Quote | null = quote(), overrides: Overrides = {}) {
  const settled: FillArgs[] = [];
  const indexed: string[] = [];
  const fills = createFillService({
    config: () => cfg,
    lookup: (id) => (id === quoteId ? q : null),
    balances: async (account, options) => {
      assert.equal(account, cfg.vault);
      assert.equal(options?.fresh, true);
      return { account, eth: 0, usd: 100, lpShares: 0, stocks: { AAPL: 4 }, fetchedAt: new Date().toISOString() };
    },
    settle: async (a) => {
      settled.push(a);
      return { hash: "0x" + "ab".repeat(32), at: new Date().toISOString() };
    },
    index: (kind) => {
      indexed.push(kind);
      return { topicId: cfg.vault, sequence: 1, txId: null, url: null, offline: false };
    },
    ...overrides,
  });
  return { fills, settled, indexed };
}

const permit = (value: bigint | string) => ({ signature: sig, value: String(value), deadline: Math.floor(Date.now() / 1000) + 600 });

test("integer units survive binary floating point and round in the desk's favour", () => {
  assert.equal(toUnits(25.0000001, 6, true), 25_000_001n);
  assert.equal(toUnits(25.0000001, 6, false), 25_000_000n);
  assert.equal(toUnits(0.1 + 0.2, 8, false), 30_000_000n);
  assert.throws(() => toUnits(0, 6, true));
});

test("buy: pulls the quoted cbUSD rounded up and delivers the stock rounded down, once", async () => {
  const { fills, settled, indexed } = service();
  const seen: FillEvent[] = [];
  const on = (f: FillEvent) => seen.push(f);
  bus.on("fill", on);
  try {
    const r = await fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) });
    assert.ok(r.ok, !r.ok ? r.reason : "");
    assert.equal(settled.length, 1);
    const a = settled[0]!;
    assert.equal(a.takerBuys, true);
    assert.equal(a.usdUnits, 25_000_001n);
    assert.equal(a.stockUnits, 25_000_001n); // 0.250000019 tokens at 8 decimals, rounded down
    assert.equal(a.stock, cfg.tokens.stocks.AAPL!.id);
    assert.equal(a.permit.value, 25_000_001n);
    assert.match(r.txUrl, /sepolia\.basescan\.org\/tx\/0x/);
    assert.deepEqual(indexed, ["fill"]);
    assert.equal(seen.length, 1);
    const again = await fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) });
    assert.deepEqual(again, { ok: false, reason: "quote already used" });
    assert.equal(settled.length, 1);
  } finally {
    bus.off("fill", on);
  }
});

test("sell: takes exactly the signed stock units and pays units × bid, rounded down", async () => {
  const { fills, settled } = service(quote("sell"));
  const r = await fills.pullFill(quoteId, taker, { sellUnits: 10_000_000n, permit: permit(10_000_000n) });
  assert.ok(r.ok, !r.ok ? r.reason : "");
  assert.equal(settled[0]!.takerBuys, false);
  assert.equal(settled[0]!.stockUnits, 10_000_000n);
  assert.equal(settled[0]!.usdUnits, 9_900_000n); // 0.1 × $99
});

test("a permit for less than the trade needs is refused before anything is sent", async () => {
  const { fills, settled } = service();
  const r = await fills.pullFill(quoteId, taker, { permit: permit(25_000_000n) });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.reason : "", /covers 25000000 units; this trade needs 25000001/);
  assert.equal(settled.length, 0);
});

test("the desk's own addresses, bad addresses, unknown and expired quotes are refused", async () => {
  const { fills, settled } = service();
  for (const who of [cfg.vault, cfg.operator]) {
    const r = await fills.pullFill(quoteId, who, { permit: permit(25_000_001n) });
    assert.match(!r.ok ? r.reason : "", /desk's own addresses/);
  }
  assert.match(((await fills.pullFill(quoteId, "0.0.1234")) as { reason: string }).reason, /invalid taker address/);
  assert.equal(((await fills.pullFill("nope", taker)) as { reason: string }).reason, "unknown quote");
  const expired = service(quote("buy", 500)).fills;
  assert.equal(((await expired.pullFill(quoteId, taker)) as { reason: string }).reason, "quote expired");
  assert.equal(settled.length, 0);
});

test("a buy bigger than the vault holds creates the shortfall before the fill", async () => {
  const big = { ...quote(), tokens: 5, notionalUsd: 505 };
  const created: [string, bigint][] = [];
  const { fills, settled } = service(big, { create: async (stock, units) => { created.push([stock, units]); } });
  const r = await fills.pullFill(quoteId, taker, { permit: permit(505_000_000n) });
  assert.ok(r.ok, !r.ok ? r.reason : "");
  // The vault holds 4 AAPL: it creates the fifth, in token units.
  assert.deepEqual(created, [[cfg.tokens.stocks.AAPL!.id, 10n ** BigInt(cfg.tokens.stocks.AAPL!.decimals)]]);
  assert.equal(settled.length, 1);
});

test("a sell the vault can't pay for refuses and frees the quote", async () => {
  const sell = { ...quote(), side: "sell" as const, tokens: 2, notionalUsd: 200, price: 100 };
  const { fills, settled } = service(sell);
  const r = await fills.pullFill(quoteId, taker, { permit: permit(200_000_000n) });
  assert.match(!r.ok ? r.reason : "", /vault can't deliver 200 /);
  assert.equal(settled.length, 0);
});

test("concurrent fills of one quote settle only once", async () => {
  const { fills, settled } = service();
  const [a, b] = await Promise.all([
    fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) }),
    fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) }),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.equal(settled.length, 1);
});

test("a revert frees the quote with a plain reason; a timeout keeps it reserved", async () => {
  let attempt = 0;
  const { fills } = service(quote(), {
    settle: async () => {
      attempt++;
      if (attempt === 1) throw new TxFailed("execution reverted: VaultShort", "0x01", true);
      throw new TxFailed("not mined in time", "0x02", false);
    },
  });
  const first = await fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) });
  assert.equal(first.ok, false);
  const second = await fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) });
  assert.match(!second.ok ? second.reason : "", /waiting for confirmation/);
  const third = await fills.pullFill(quoteId, taker, { permit: permit(25_000_001n) });
  assert.equal(!third.ok && third.reason, "quote already used");
  assert.equal(attempt, 2);
});
