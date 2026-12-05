import assert from "node:assert/strict";
import test from "node:test";
import { PrivateKey, Transaction, TransferTransaction } from "@hashgraph/sdk";
import testnet from "../../config/testnet.json" with { type: "json" };
import { bus, type FillEvent } from "./events.js";
import { ClosedBellClient } from "../sdk/client.js";
import { createFillService, SettlementError } from "./fill.js";
import type { Quote, TakerSide } from "./quote.js";

const quoteId = "3abd08b9-62f6-4f9c-8e17-62bc6f1960ff";
const { vault, takers: { alpha: taker }, tokens: { usd, stocks } } = testnet;
const vaultKey = PrivateKey.generateECDSA();
const takerKey = PrivateKey.generateECDSA();
type FirmQuote = Extract<Quote, { ok: true }>;
type Overrides = NonNullable<Parameters<typeof createFillService>[0]>;

function quote(side: TakerSide = "buy"): FirmQuote {
  return {
    ok: true, symbol: "AAPL", mode: "open", side, fairValue: 100, mid: 100,
    bid: 99, ask: 101, price: side === "buy" ? 101 : 99,
    notionalUsd: 25.0000001, tokens: 0.250000019,
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    components: { baseBps: 100, stalenessBps: 0, eventBps: 0, sizeBps: 0, skewBps: 0, halfSpreadBps: 100 },
    reasons: [], referenceAgeSec: 0, outlook: { moveSdPct: 0, openHalfSpreadBps: 100 },
  };
}

function service(q = quote(), overrides: Overrides = {}) {
  const inventory = { account: vault, hbar: 100, usd: 100, lpShares: 0, stocks: { AAPL: 4 }, fetchedAt: new Date().toISOString() };
  const executed: string[] = [];
  const published: string[] = [];
  const fills = createFillService({
    config: () => ({ ...testnet, network: "testnet" }),
    lookup: (id) => id === quoteId ? q : null,
    balances: async (account, options) => {
      assert.equal(account, vault);
      assert.equal(options?.fresh, true);
      return inventory;
    },
    sign: (tx) => tx.sign(vaultKey),
    execute: async (tx) => {
      assert.ok(takerKey.publicKey.verifyTransaction(tx));
      executed.push(tx.transactionId!.toString());
      return new Date().toISOString();
    },
    publish: async (kind) => {
      published.push(kind);
      return { topicId: testnet.hcsTopic, sequence: 1, txId: null, offline: false };
    },
    mirror: async () => [],
    ...overrides,
  });
  return { fills, executed, published, inventory };
}

function unwrap<T extends { ok: true }>(value: T | { ok: false; reason: string }): T {
  if (!value.ok) assert.fail(value.reason);
  return value;
}

function decode(base64: string) {
  const tx = Transaction.fromBytes(Buffer.from(base64, "base64"));
  assert.ok(tx instanceof TransferTransaction);
  return tx;
}

async function countersign(tx: TransferTransaction) {
  await tx.sign(takerKey);
  return Buffer.from(tx.toBytes()).toString("base64");
}

for (const [side, takerUsd, takerTokens] of [
  ["buy", -25_000_001, 25_000_001],
  ["sell", 25_000_000, -25_000_002],
] as const) {
  test(`${side} produces a single vault-signed swap with desk-favouring integer rounding`, async () => {
    const q = quote(side);
    const { fills } = service(q);
    const prepared = unwrap(await fills.prepareFill(quoteId, taker));
    const tx = decode(prepared.txBase64);
    assert.ok(vaultKey.publicKey.verifyTransaction(tx));
    assert.equal(tx.transactionId?.accountId?.toString(), taker);
    assert.equal(tx.transactionMemo, `closedbell:${quoteId}`);
    assert.equal(tx.tokenTransfers.size, 2);
    assert.equal(tx.hbarTransfers.size, 0);
    assert.equal(tx.nftTransfers.size, 0);
    for (const [token, amount] of [[usd.id, takerUsd], [stocks.AAPL.id, takerTokens]] as const) {
      const deltas = tx.tokenTransfers.get(token);
      assert.equal(deltas?.size, 2);
      assert.equal(deltas.get(taker)?.toNumber(), amount);
      assert.equal(deltas.get(vault)?.toNumber(), -amount);
    }
    assert.ok(tx.nodeAccountIds && tx.nodeAccountIds.length >= 1 && tx.nodeAccountIds.length <= 3);
    assert.ok(tx.transactionValidDuration > 0 && tx.transactionValidDuration <= 30);
    const validStart = tx.transactionId!.validStart!.toDate().getTime();
    assert.ok(validStart + tx.transactionValidDuration * 1_000 <= Date.parse(q.expiresAt));
  });
}

test("integer-aligned decimals survive binary floating point scaling", async () => {
  const { fills } = service({ ...quote(), tokens: 0.00000029, notionalUsd: 1.000001 });
  const tx = decode(unwrap(await fills.prepareFill(quoteId, taker)).txBase64);
  assert.equal(tx.tokenTransfers.get(stocks.AAPL.id)?.get(taker)?.toNumber(), 29);
  assert.equal(tx.tokenTransfers.get(usd.id)?.get(vault)?.toNumber(), 1_000_001);
});

test("only one concurrent preparation and submission can settle or publish", async (t) => {
  const { fills, executed, published } = service();
  const seen: FillEvent[] = [];
  const record = (event: FillEvent) => seen.push(event);
  bus.onTyped("fill", record);
  t.after(() => { bus.off("fill", record); });

  const prepares = await Promise.all([fills.prepareFill(quoteId, taker), fills.prepareFill(quoteId, taker)]);
  const accepted = prepares.filter((p) => p.ok);
  assert.equal(accepted.length, 1);
  const tx = decode(accepted[0].txBase64);
  const signed = await countersign(tx);
  const submissions = await Promise.all([fills.submitFill(quoteId, signed), fills.submitFill(quoteId, signed)]);
  const settled = submissions.filter((s) => s.ok);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].fill.tokens, 0.25000001);
  assert.equal(settled[0].fill.notionalUsd, 25.000001);
  assert.deepEqual(seen, [settled[0].fill]);
  assert.deepEqual(executed, [tx.transactionId!.toString()]);
  assert.deepEqual(published, ["fill"]);
  assert.match(settled[0].hashscan, /^https:\/\/hashscan\.io\/testnet\/transaction\//);
  assert.equal((await fills.prepareFill(quoteId, taker)).ok, false);
  assert.equal((await fills.submitFill(quoteId, signed)).ok, false);
});

test("expiry blocks signing and execution of an already prepared swap", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const q = quote();
  const { fills, executed } = service(q);
  const signed = await countersign(decode(unwrap(await fills.prepareFill(quoteId, taker)).txBase64));
  t.mock.timers.tick(30_001);
  const expired = await service(q).fills.prepareFill(quoteId, taker);
  assert.equal(expired.ok, false);
  const submitted = await fills.submitFill(quoteId, signed);
  assert.equal(submitted.ok, false);
  assert.equal(executed.length, 0);
});

test("unknown quotes and insufficient live vault inventory cannot reserve a fill", async () => {
  const { fills, inventory } = service();
  assert.equal((await fills.prepareFill("missing", taker)).ok, false);
  inventory.stocks.AAPL = 0.25;
  assert.equal((await fills.prepareFill(quoteId, taker)).ok, false);
  inventory.stocks.AAPL = 1;
  unwrap(await fills.prepareFill(quoteId, taker));
});

test("a different transfer with the same transaction ID and memo is rejected before execution", async () => {
  const { fills, executed, published } = service();
  const original = decode(unwrap(await fills.prepareFill(quoteId, taker)).txBase64);
  const changed = new TransferTransaction()
    .setTransactionId(original.transactionId!)
    .setTransactionMemo(original.transactionMemo)
    .setTransactionValidDuration(original.transactionValidDuration)
    .setMaxTransactionFee(original.maxTransactionFee!)
    .setNodeAccountIds(original.nodeAccountIds!);
  for (const [token, map] of original.tokenTransfers) {
    for (const [account, amount] of map) {
      changed.addTokenTransfer(token, account, token.toString() === usd.id ? amount.mul(2) : amount);
    }
  }
  await changed.freeze().sign(vaultKey);
  const result = await fills.submitFill(quoteId, await countersign(changed));
  assert.equal(result.ok, false);
  assert.deepEqual(executed, []);
  assert.deepEqual(published, []);
});

test("self-submission needs a matching mirror record and records the fill once", async () => {
  const q = quote();
  const consensus = (Date.now() / 1000).toFixed(9);
  const mirrorRow = {
    name: "CRYPTOTRANSFER", result: "SUCCESS", transaction_id: "", consensus_timestamp: consensus,
    memo_base64: Buffer.from(`closedbell:${quoteId}`).toString("base64"),
    node: "", scheduled: false, nonce: 0, valid_duration_seconds: "", max_fee: "",
    charged_tx_fee: 1, transfers: [{ account: taker, amount: -1 }, { account: "0.0.802", amount: 1 }],
    nft_transfers: [],
    token_transfers: [
      { token_id: usd.id, account: taker, amount: -25_000_001, is_approval: false },
      { token_id: usd.id, account: vault, amount: 25_000_001, is_approval: false },
      { token_id: stocks.AAPL.id, account: taker, amount: 25_000_001, is_approval: false },
      { token_id: stocks.AAPL.id, account: vault, amount: -25_000_001, is_approval: false },
    ],
  };
  const { fills, executed, published } = service(q, { mirror: async () => [mirrorRow] });
  const tx = decode(unwrap(await fills.prepareFill(quoteId, taker)).txBase64);
  const id = tx.transactionId!.toString();
  mirrorRow.transaction_id = id.replace("@", "-").replace(/\.(\d+)$/, "-$1");
  mirrorRow.node = tx.nodeAccountIds![0].toString();
  mirrorRow.valid_duration_seconds = String(tx.transactionValidDuration);
  mirrorRow.max_fee = tx.maxTransactionFee!.toTinybars().toString();
  mirrorRow.token_transfers[0].amount += 1;
  assert.equal((await fills.confirmFill(quoteId, id)).ok, false);
  assert.deepEqual(published, []);
  mirrorRow.token_transfers[0].amount -= 1;
  const confirmation = unwrap(await fills.confirmFill(quoteId, id));
  assert.equal(confirmation.fill.quoteId, quoteId);
  assert.equal(confirmation.fill.taker, taker);
  await fills.confirmFill(quoteId, id);
  assert.deepEqual(executed, []);
  assert.deepEqual(published, ["fill"]);
  assert.equal((await fills.prepareFill(quoteId, taker)).ok, false);
});

test("an unknown submission outcome can only retry the original authorization", async () => {
  const { fills } = service(quote(), {
    execute: async () => { throw new Error("receipt unavailable"); },
  });
  const first = unwrap(await fills.prepareFill(quoteId, taker));
  const tx = decode(first.txBase64);
  assert.equal((await fills.submitFill(quoteId, await countersign(tx))).ok, false);
  assert.equal((await fills.prepareFill(quoteId, testnet.takers.beta)).ok, false);
  const retry = unwrap(await fills.prepareFill(quoteId, taker));
  assert.equal(retry.txBase64, first.txBase64);
});


test("a consensus failure releases the quote and reports the Hedera status", async () => {
  const { fills } = service(quote(), {
    execute: async () => { throw new SettlementError("INSUFFICIENT_TOKEN_BALANCE", true); },
  });
  const tx = decode(unwrap(await fills.prepareFill(quoteId, taker)).txBase64);
  const result = await fills.submitFill(quoteId, await countersign(tx));
  assert.deepEqual(result, { ok: false, reason: "INSUFFICIENT_TOKEN_BALANCE" });
  unwrap(await fills.prepareFill(quoteId, testnet.takers.beta));
});

test("the taker SDK verifies, signs and submits a prepared fill over HTTP", async (t) => {
  const q = { ...quote(), notionalUsd: 25, tokens: 0.24752475 };
  const { fills, executed } = service(q);
  let tamper = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const path = new URL(url).pathname;
    let result: unknown;
    if (path === "/api/quote") result = { ...q, quoteId, signature: null };
    else if (path === "/api/fill/prepare") {
      const prepared = unwrap(await fills.prepareFill(body.quoteId, body.taker));
      if (tamper) {
        const tx = decode(prepared.txBase64);
        const forged = new TransferTransaction()
          .setTransactionId(tx.transactionId!).setTransactionMemo(tx.transactionMemo)
          .setTransactionValidDuration(tx.transactionValidDuration).setMaxTransactionFee(tx.maxTransactionFee!)
          .setNodeAccountIds(tx.nodeAccountIds!)
          .addTokenTransfer(usd.id, taker, -50_000_000).addTokenTransfer(usd.id, vault, 50_000_000)
          .addTokenTransfer(stocks.AAPL.id, vault, -24_752_475).addTokenTransfer(stocks.AAPL.id, taker, 24_752_475)
          .freeze();
        result = { ...prepared, txBase64: Buffer.from(forged.toBytes()).toString("base64") };
      } else result = prepared;
    } else if (path === "/api/fill/submit") result = await fills.submitFill(body.quoteId, body.signedTx);
    else return Response.json({ ok: false, reason: "not found" }, { status: 404 });
    return Response.json(result);
  });
  const client = new ClosedBellClient({ baseUrl: "http://desk.test/", accountId: taker, privateKey: takerKey });

  tamper = true;
  const forged = await client.trade("AAPL", "buy", 25);
  assert.equal(forged.ok, false);
  assert.deepEqual(executed, []);

  tamper = false;
  const traded = await client.trade("AAPL", "buy", 25);
  if (!traded.ok) assert.fail(traded.reason);
  assert.equal(traded.fill.tokens, 0.24752475);
  assert.equal(traded.fill.notionalUsd, 25);
  assert.equal(executed.length, 1);
});

// ---------------------------------------------------------------- wallet fills by allowance

function approvedLegs(tx: Transaction) {
  assert.ok(tx instanceof TransferTransaction);
  const out: { token: string; account: string; amount: number; approved: boolean }[] = [];
  for (const t of (tx as unknown as { _tokenTransfers: { tokenId: { toString(): string }; accountId: { toString(): string }; amount: { toNumber(): number }; isApproved: boolean }[] })._tokenTransfers) {
    out.push({ token: t.tokenId.toString(), account: t.accountId.toString(), amount: t.amount.toNumber(), approved: t.isApproved });
  }
  return out;
}

test("pull buy: the vault pays, signs and pulls the taker's cbUSD with an approved transfer", async () => {
  let seen: Transaction | null = null;
  const { fills, published } = service(quote("buy"), {
    execute: async (tx) => {
      assert.ok(vaultKey.publicKey.verifyTransaction(tx));
      seen = tx;
      return new Date().toISOString();
    },
  });
  const res = unwrap(await fills.pullFill(quoteId, taker));
  assert.equal(res.fill.taker, taker);
  assert.deepEqual(published, ["fill"]);
  const tx = seen!;
  assert.equal(tx.transactionId?.accountId?.toString(), vault, "vault is the payer and spender");
  const legs = approvedLegs(tx);
  assert.deepEqual(legs.filter((l) => l.approved).map((l) => [l.token, l.account, l.amount]), [[usd.id, taker, -25_000_001]]);
  assert.ok(legs.some((l) => l.token === stocks.AAPL.id && l.account === taker && l.amount === 25_000_001 && !l.approved));
  assert.equal((await fills.pullFill(quoteId, taker)).ok, false, "one fill per quote");
});

test("pull sell: pulls exactly the approved token units and pays units × bid, rounded down", async () => {
  let seen: Transaction | null = null;
  const { fills } = service(quote("sell"), {
    execute: async (tx) => {
      seen = tx;
      return new Date().toISOString();
    },
  });
  const res = unwrap(await fills.pullFill(quoteId, taker, { sellUnits: 12_345_678n }));
  const legs = approvedLegs(seen!);
  assert.deepEqual(legs.filter((l) => l.approved).map((l) => [l.token, l.account, l.amount]), [[stocks.AAPL.id, taker, -12_345_678]]);
  const paid = legs.find((l) => l.token === usd.id && l.account === taker)!.amount;
  assert.equal(paid, Math.floor(0.12345678 * 99 * 1e6));
  assert.equal(res.fill.tokens, 0.12345678);
});

test("pull: a missing allowance comes back as a plain reason and frees the quote", async () => {
  let calls = 0;
  const { fills } = service(quote("buy"), {
    execute: async () => {
      calls++;
      if (calls === 1) throw new SettlementError("SPENDER_DOES_NOT_HAVE_ALLOWANCE", true);
      return new Date().toISOString();
    },
  });
  const first = await fills.pullFill(quoteId, taker);
  assert.equal(first.ok, false);
  assert.match((first as { reason: string }).reason, /approval in your wallet/);
  assert.equal((await fills.pullFill(quoteId, taker)).ok, true);
});
