import { strict as assert } from "node:assert";
import test, { type TestContext } from "node:test";
import { PrivateKey } from "@hashgraph/sdk";
import {
  closedbellAnalyst,
  closedbellFaucet,
  closedbellMarkets,
  closedbellQuote,
  closedbellTrade,
  closedbellVault,
  type ToolResult,
} from "./mcp.js";

const DESK = "http://desk.test";
const KEY = PrivateKey.generateECDSA().toStringRaw();

function body(result: ToolResult): any {
  return JSON.parse(result.content[0]!.text);
}

function isolateEnv(t: TestContext): void {
  const saved = {
    url: process.env.CLOSEDBELL_URL,
    account: process.env.CLOSEDBELL_ACCOUNT_ID,
    key: process.env.CLOSEDBELL_PRIVATE_KEY,
  };
  delete process.env.CLOSEDBELL_URL;
  delete process.env.CLOSEDBELL_ACCOUNT_ID;
  delete process.env.CLOSEDBELL_PRIVATE_KEY;
  t.after(() => {
    for (const [name, value] of [
      ["CLOSEDBELL_URL", saved.url],
      ["CLOSEDBELL_ACCOUNT_ID", saved.account],
      ["CLOSEDBELL_PRIVATE_KEY", saved.key],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

function mockFetch(
  t: TestContext,
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  return t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init ?? {}),
  );
}

test("markets reads /api/dealer with the default desk URL", async (t) => {
  isolateEnv(t);
  const payload = {
    bookSource: "testnet",
    bookValueUsd: 1000,
    cashUsd: 400,
    symbols: [
      { symbol: "AAPL", bid: 99, ask: 101, fairValue: 100, mode: "quoting", reasons: ["regular session"] },
    ],
  };
  mockFetch(t, (url) => {
    assert.equal(url, "http://localhost:8787/api/dealer");
    return Response.json(payload);
  });

  const result = await closedbellMarkets();
  assert.equal(result.isError, undefined);
  assert.deepEqual(body(result), payload);
});

test("quote posts symbol, side and size and returns the firm quote", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK + "/";
  const quote = {
    ok: true,
    quoteId: "3f5f7d1e-3f6b-4a6a-9b4f-2d3f4b5c6d7e",
    symbol: "AAPL",
    side: "buy",
    price: 101.25,
    fairValue: 100,
    tokens: 0.98765,
    notionalUsd: 100,
    expiresAt: new Date(Date.now() + 20_000).toISOString(),
    signature: "abc",
  };
  mockFetch(t, (url, init) => {
    assert.equal(url, `${DESK}/api/quote`);
    assert.equal(init.method, "POST");
    assert.equal((init.headers as Record<string, string>)["content-type"], "application/json");
    assert.deepEqual(JSON.parse(String(init.body)), { symbol: "AAPL", side: "buy", sizeUsd: 100 });
    return Response.json(quote);
  });

  const result = await closedbellQuote({ symbol: "AAPL", side: "buy", sizeUsd: 100 });
  assert.equal(result.isError, undefined);
  assert.deepEqual(body(result), quote);
});

test("quote surfaces a 409 refusal as an error result", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  mockFetch(t, () => Response.json({ ok: false, reasons: ["paused before the open"], bookSource: "testnet" }, { status: 409 }));

  const result = await closedbellQuote({ symbol: "AAPL", side: "buy", sizeUsd: 100 });
  assert.equal(result.isError, true);
  const data = body(result);
  assert.equal(data.error, "the desk returned HTTP 409");
  assert.deepEqual(data.details.reasons, ["paused before the open"]);
});

test("trade without taker env explains how to get a testnet account", async (t) => {
  isolateEnv(t);
  const fetchMock = mockFetch(t, () => assert.fail("trade must not call the desk without a key"));

  const result = await closedbellTrade({ symbol: "AAPL", side: "buy", sizeUsd: 50 });
  assert.equal(result.isError, true);
  assert.equal(fetchMock.mock.callCount(), 0);
  const data = body(result);
  assert.match(data.error, /not configured/);
  assert.deepEqual(data.missing, ["CLOSEDBELL_ACCOUNT_ID", "CLOSEDBELL_PRIVATE_KEY"]);
  assert.ok(data.howToGetAnAccount.some((line: string) => line.includes("account:create")));
  assert.doesNotMatch(result.content[0]!.text, new RegExp(KEY));
});

test("trade passes a refusal through and never echoes the key", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  process.env.CLOSEDBELL_ACCOUNT_ID = "0.0.12345";
  process.env.CLOSEDBELL_PRIVATE_KEY = KEY;
  mockFetch(t, (url) => {
    assert.equal(url, `${DESK}/api/quote`);
    return Response.json({ ok: false, reason: "INSUFFICIENT_CASH" }, { status: 409 });
  });

  const result = await closedbellTrade({ symbol: "AAPL", side: "buy", sizeUsd: 25 });
  assert.equal(result.isError, true);
  assert.equal(body(result).reason, "INSUFFICIENT_CASH");
  assert.doesNotMatch(result.content[0]!.text, new RegExp(KEY));
});

test("trade rejects a malformed key without contacting the desk", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_ACCOUNT_ID = "0.0.12345";
  process.env.CLOSEDBELL_PRIVATE_KEY = "not-a-key";
  const fetchMock = mockFetch(t, () => assert.fail("a bad key must fail before any HTTP call"));

  const result = await closedbellTrade({ symbol: "AAPL", side: "buy", sizeUsd: 25 });
  assert.equal(result.isError, true);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(body(result).reason, /invalid taker key/);
});

test("vault reads /api/vault", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  const payload = { navPerShare: 1.0123, holdings: [{ symbol: "AAPL", tokens: 3 }] };
  mockFetch(t, (url) => {
    assert.equal(url, `${DESK}/api/vault`);
    return Response.json(payload);
  });

  const result = await closedbellVault();
  assert.equal(result.isError, undefined);
  assert.deepEqual(body(result), payload);
});

test("analyst treats a 404 as an older server, not a failure", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  mockFetch(t, () => Response.json({ error: "not found" }, { status: 404 }));

  const result = await closedbellAnalyst();
  assert.equal(result.isError, undefined);
  assert.equal(body(result).available, false);
  assert.match(body(result).reason, /older server/);
});

test("analyst returns the desk view when available", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  const payload = { symbols: [{ symbol: "NVDA", risk: "high", events: ["earnings"] }] };
  mockFetch(t, (url) => {
    assert.equal(url, `${DESK}/api/analyst`);
    return Response.json(payload);
  });

  const result = await closedbellAnalyst();
  assert.equal(result.isError, undefined);
  assert.deepEqual(body(result), payload);
});

test("faucet posts {account} to /api/faucet", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  mockFetch(t, (url, init) => {
    assert.equal(url, `${DESK}/api/faucet`);
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(String(init.body)), { account: "0.0.12345" });
    return Response.json({ ok: true, usd: 1000, txId: "0.0.5@1.2" });
  });

  const result = await closedbellFaucet({ accountId: "0.0.12345" });
  assert.equal(result.isError, undefined);
  assert.equal(body(result).usd, 1000);
});

test("faucet refusal is surfaced with the desk reason", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = DESK;
  mockFetch(t, () => Response.json({ ok: false, reason: "already sent test funds to this account" }, { status: 400 }));

  const result = await closedbellFaucet({ accountId: "0.0.12345" });
  assert.equal(result.isError, true);
  assert.equal(body(result).details.reason, "already sent test funds to this account");
});

test("an unreachable desk returns a helpful error instead of throwing", async (t) => {
  isolateEnv(t);
  process.env.CLOSEDBELL_URL = "http://127.0.0.1:1";
  mockFetch(t, () => {
    throw new TypeError("fetch failed");
  });

  const result = await closedbellMarkets();
  assert.equal(result.isError, true);
  const data = body(result);
  assert.match(data.error, /could not reach/);
  assert.equal(data.url, "http://127.0.0.1:1");
  assert.match(data.hint, /pnpm --filter @closedbell\/agent start/);
});
