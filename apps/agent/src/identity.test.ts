import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import test from "node:test";
import { base58, canonicalAgentJson, uaidFor } from "./identity.js";

test("base58 uses the Bitcoin alphabet and keeps leading zero bytes", () => {
  assert.equal(base58(Buffer.from("hello world")), "StV1DL6CwTryKyV");
  assert.equal(base58(Uint8Array.from([0, 0, 1])), "112");
});

test("HCS-14 canonical JSON: sorted keys, trimmed, lower-cased registry and protocol, sorted skills", () => {
  const json = canonicalAgentJson({ registry: " HOL ", name: "Support Agent", version: "1.0.0", protocol: "HCS-10", nativeId: "hedera:testnet:0.0.123456", skills: [17, 0] });
  assert.equal(json, '{"name":"Support Agent","nativeId":"hedera:testnet:0.0.123456","protocol":"hcs-10","registry":"hol","skills":[0,17],"version":"1.0.0"}');
});

test("uaid:aid is base58(SHA-384(canonical JSON)) followed by routing parameters, and is deterministic", () => {
  const d = { registry: "self", name: "ClosedBell", version: "1.0.0", protocol: "mcp", nativeId: "hedera:testnet:0.0.11684059", skills: [] };
  const expected = base58(createHash("sha384").update(canonicalAgentJson(d)).digest());
  const id = uaidFor(d);
  assert.equal(id, `uaid:aid:${expected};uid=0;registry=self;proto=mcp;nativeId=hedera:testnet:0.0.11684059`);
  assert.equal(uaidFor({ ...d, name: " ClosedBell " }), id, "whitespace does not change the id");
  assert.notEqual(uaidFor({ ...d, version: "1.0.1" }), id);
});

test("HCS-14 rejects missing fields and reserved skill ids", () => {
  const d = { registry: "self", name: "x", version: "1", protocol: "mcp", nativeId: "hedera:testnet:0.0.1", skills: [] };
  assert.throws(() => canonicalAgentJson({ ...d, name: " " }));
  assert.throws(() => canonicalAgentJson({ ...d, skills: [50] }));
});
