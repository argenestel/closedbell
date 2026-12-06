import { strict as assert } from "node:assert";
import test from "node:test";
import { MIRROR, mirrorFetch } from "./client.js";

const PROVIDER = "https://mirror.example/v1/secret-key/";
const ok = (status: number) => new Response("{}", { status });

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

test("mirror reads go to the provider first and stop there when it answers", async () => {
  const { urls, f } = recorder(() => ok(404));
  const res = await mirrorFetch("/api/v1/transactions/x", undefined, PROVIDER, f);
  assert.equal(res.status, 404); // a real "not found" is the answer, not a reason to ask again
  assert.deepEqual(urls, ["https://mirror.example/v1/secret-key/api/v1/transactions/x"]);
});

test("a throttled, refused or broken provider falls back to the public mirror", async () => {
  for (const bad of [429, 401, 403, 502] as const) {
    const { urls, f } = recorder((u) => (u.startsWith(PROVIDER) ? ok(bad) : ok(200)));
    assert.equal((await mirrorFetch("/api/v1/accounts/0.0.1", undefined, PROVIDER, f)).status, 200);
    assert.equal(urls[1], `${Object.values(MIRROR)[0]}/api/v1/accounts/0.0.1`);
  }
  const { f } = recorder((u) => (u.startsWith(PROVIDER) ? new Error(`connect failed ${u}`) : ok(200)));
  assert.equal((await mirrorFetch("/api/v1/accounts/0.0.1", undefined, PROVIDER, f)).status, 200);
});

test("without a provider it reads the public mirror, and errors never carry the provider's key", async () => {
  const { urls, f } = recorder(() => ok(200));
  await mirrorFetch("/api/v1/network/supply", undefined, undefined, f);
  assert.equal(urls.length, 1);
  assert.ok(!urls[0].includes("secret-key"));

  const ctl = new AbortController();
  ctl.abort();
  const { f: failing } = recorder((u) => new Error(`timeout ${u}`));
  await assert.rejects(mirrorFetch("/api/v1/network/supply", { signal: ctl.signal }, PROVIDER, failing), (e: Error) => !e.message.includes("secret-key"));
  await assert.rejects(mirrorFetch("https://elsewhere/api/v1/x", undefined, PROVIDER, failing), /must start with/);
});
