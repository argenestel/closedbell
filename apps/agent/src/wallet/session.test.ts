import assert from "node:assert/strict";
import test from "node:test";
import { Wallet } from "ethers";
import { challenge, openSession, sessionAddress } from "./session.js";

process.env.SESSION_SECRET ??= "test-secret-for-sessions";

test("a signed challenge opens a session for exactly that address, once", async () => {
  const w = Wallet.createRandom();
  const c = challenge(w.address.toLowerCase(), "https://closedbell-desk.vercel.app");
  assert.match(c.message, /does not move any funds/);
  const s = openSession(w.address, c.nonce, await w.signMessage(c.message));
  assert.equal(sessionAddress(s.token), w.address);
  assert.equal(sessionAddress(`Bearer ${s.token}`), w.address);
  assert.throws(() => openSession(w.address, c.nonce, "0x00"), /expired/, "nonce is single-use");
});

test("someone else's signature or a tampered token is rejected", async () => {
  const w = Wallet.createRandom();
  const other = Wallet.createRandom();
  const c = challenge(w.address, "x");
  assert.throws(() => openSession(w.address, c.nonce, "0x" + "11".repeat(65)), /signature/);
  const c2 = challenge(w.address, "x");
  const wrong = await other.signMessage(c2.message);
  assert.throws(() => openSession(w.address, c2.nonce, wrong), /does not match/);
  const c3 = challenge(w.address, "x");
  const s = openSession(w.address, c3.nonce, await w.signMessage(c3.message));
  const [payload, mac] = s.token.split(".");
  const forged = Buffer.from(JSON.stringify({ a: other.address, exp: Date.now() + 1e6 })).toString("base64url");
  assert.equal(sessionAddress(`${forged}.${mac}`), null);
  assert.equal(sessionAddress(`${payload}.x${mac!.slice(1)}`), null);
  assert.equal(sessionAddress("garbage"), null);
});
