import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { keccak256 } from "ethers";
import { FailoverProvider, endpointLabel, endpointsFromEnv } from "./rpc.js";

const PUBLIC = "https://sepolia.base.org";

test("endpoints: preferred list first, public next, metered fallback last, no repeats", () => {
  assert.deepEqual(
    endpointsFromEnv({ BASE_RPC_URLS: "https://a.example/v1/k, https://b.example", BASE_RPC_FALLBACK_URL: "https://alchemy.example/v2/k" }, PUBLIC),
    ["https://a.example/v1/k", "https://b.example", PUBLIC, "https://alchemy.example/v2/k"],
  );
  assert.deepEqual(endpointsFromEnv({ BASE_RPC_URL: "https://one.example" }, PUBLIC), ["https://one.example", PUBLIC]);
  assert.deepEqual(endpointsFromEnv({}, PUBLIC), [PUBLIC]);
  assert.deepEqual(
    endpointsFromEnv({ BASE_RPC_URLS: "https://alchemy.example/v2/k", BASE_RPC_FALLBACK_URL: "https://alchemy.example/v2/k" }, PUBLIC),
    [PUBLIC, "https://alchemy.example/v2/k"],
  );
});

test("labels never include the key in the path", () => {
  assert.equal(endpointLabel("https://base-sepolia.g.alchemy.com/v2/secret"), "base-sepolia.g.alchemy.com");
});

type Handler = (body: { id: number; method: string; params: unknown[] }) => { status?: number; reply?: unknown };
async function node(handler: Handler): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  let hits = 0;
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      hits++;
      const parsed = JSON.parse(raw);
      const one = Array.isArray(parsed) ? parsed : [parsed];
      const out = one.map((b) => handler(b));
      const status = out.find((o) => o.status)?.status ?? 200;
      res.writeHead(status, { "content-type": "application/json" });
      const replies = out.map((o, i) => ({ jsonrpc: "2.0", id: one[i].id, ...(o.reply as object) }));
      res.end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, hits: () => hits, close: () => new Promise((r) => server.close(() => r())) };
}

const silence = () => {
  const warn = console.warn;
  console.warn = () => {};
  return () => (console.warn = warn);
};

test("serves from the first endpoint and leaves the fallback untouched", async () => {
  const a = await node(() => ({ reply: { result: "0x10" } }));
  const b = await node(() => ({ reply: { result: "0x20" } }));
  const p = new FailoverProvider([a.url, b.url], 84532, { staticNetwork: true });
  try {
    assert.equal(await p.getBlockNumber(), 16);
    assert.equal(await p.getBlockNumber(), 16);
    assert.equal(b.hits(), 0);
  } finally {
    p.destroy();
    await a.close();
    await b.close();
  }
});

test("a rate-limited endpoint is benched and the next one answers", async () => {
  const restore = silence();
  const a = await node(() => ({ status: 429, reply: { error: { code: 429, message: "Too Many Requests" } } }));
  const b = await node(() => ({ reply: { result: "0x20" } }));
  const p = new FailoverProvider([a.url, b.url], 84532, { staticNetwork: true, cacheTimeout: -1 });
  try {
    assert.equal(await p.getBlockNumber(), 32);
    assert.equal(await p.getBlockNumber(), 32);
    assert.equal(a.hits(), 1, "benched after the first 429");
    assert.equal(p.stats().serving, new URL(b.url).host);
  } finally {
    restore();
    p.destroy();
    await a.close();
    await b.close();
  }
});

test("a log range one node won't serve moves to the next", async () => {
  const restore = silence();
  const a = await node(() => ({ reply: { error: { code: -32614, message: "eth_getLogs is limited to a 200 range" } } }));
  const b = await node(() => ({ reply: { result: [] } }));
  const p = new FailoverProvider([a.url, b.url], 84532, { staticNetwork: true });
  try {
    assert.deepEqual(await p.getLogs({ fromBlock: 1, toBlock: 5000 }), []);
  } finally {
    restore();
    p.destroy();
    await a.close();
    await b.close();
  }
});

test("errors about the call itself are not retried elsewhere", async () => {
  const a = await node(() => ({ reply: { error: { code: 3, message: "execution reverted", data: "0x" } } }));
  const b = await node(() => ({ reply: { result: "0x" } }));
  const p = new FailoverProvider([a.url, b.url], 84532, { staticNetwork: true });
  try {
    await assert.rejects(p.call({ to: "0x0000000000000000000000000000000000000001", data: "0x" }));
    assert.equal(b.hits(), 0);
  } finally {
    p.destroy();
    await a.close();
    await b.close();
  }
});

test("a send that reached a node before it failed counts as sent on the next", async () => {
  const raw = "0x02f86c8301a2348085012a05f2008504a817c80082520894000000000000000000000000000000000000000180c001a0" + "11".repeat(32) + "a0" + "22".repeat(32);
  const b = await node(() => ({ reply: { error: { code: -32000, message: "already known" } } }));
  const p = new FailoverProvider([b.url], 84532, { staticNetwork: true });
  try {
    const out = await p._send({ id: 7, jsonrpc: "2.0", method: "eth_sendRawTransaction", params: [raw] });
    assert.deepEqual(out, [{ id: 7, result: keccak256(raw) }]);
  } finally {
    p.destroy();
    await b.close();
  }
});
