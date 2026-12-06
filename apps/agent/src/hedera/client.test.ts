import { strict as assert } from "node:assert";
import test from "node:test";
import { mirrorFetch } from "./client.js";

const PROVIDER = "https://mirror.example/v1/secret-key/";
const ok = (status: number) => new Response("{}", { status });
const isProvider = (u: string) => u.startsWith(PROVIDER);

function recorder(answer: (url: string) => Response | Error) {
  const urls: string[] = [];
  const f = (async (url: string) => {
    urls.push(url);
    const a = answer(url);
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof fetch;
  return { urls, f };
}

test("mirror reads go to the public mirror first and stop there when it answers", async () => {
  const { urls, f } = recorder(() => ok(404));
  const res = await mirrorFetch("/api/v1/transactions/x", undefined, PROVIDER, f);
  assert.equal(res.status, 404); // a real "not found" is the answer, not a reason to ask the provider
  assert.equal(urls.length, 1);
  assert.ok(!isProvider(urls[0]));
});

test("the provider answers only when the public mirror is throttled, broken or unreachable", async () => {
  for (const bad of [429, 502] as const) {
    const { urls, f } = recorder((u) => (isProvider(u) ? ok(200) : ok(bad)));
    assert.equal((await mirrorFetch("/api/v1/accounts/0.0.1", undefined, PROVIDER, f)).status, 200);
    assert.equal(urls[1], "https://mirror.example/v1/secret-key/api/v1/accounts/0.0.1");
  }
  const { f } = recorder((u) => (isProvider(u) ? ok(200) : new Error("connect failed")));
  assert.equal((await mirrorFetch("/api/v1/accounts/0.0.1", undefined, PROVIDER, f)).status, 200);
});

test("without a provider it reads only the public mirror, and errors never carry the provider's key", async () => {
  const { urls, f } = recorder(() => ok(503));
  assert.equal((await mirrorFetch("/api/v1/network/supply", undefined, "", f)).status, 503);
  assert.equal(urls.length, 1);

  const { f: failing } = recorder((u) => new Error(`timeout ${u}`));
  await assert.rejects(mirrorFetch("/api/v1/network/supply", undefined, PROVIDER, failing), (e: Error) => !e.message.includes("secret-key"));
  await assert.rejects(mirrorFetch("https://elsewhere/api/v1/x", undefined, PROVIDER, failing), /must start with/);
});
