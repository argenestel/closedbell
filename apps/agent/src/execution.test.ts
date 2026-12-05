import { strict as assert } from "node:assert";
import test from "node:test";
import { executionBlocked, type NetworkConfig } from "./config.js";

const cfg = (network: "testnet" | "mainnet") => ({ network, issuer: "0.0.1", vault: "0.0.2", tokens: {} as NetworkConfig["tokens"], createdAt: "" }) as NetworkConfig;

test("execution runs on testnet when the config matches", () => {
  assert.equal(executionBlocked(cfg("testnet"), "testnet"), null);
});

test("a config for another network never executes", () => {
  assert.match(executionBlocked(cfg("mainnet"), "testnet") ?? "", /config is for mainnet/);
  assert.match(executionBlocked(cfg("testnet"), "mainnet") ?? "", /config is for testnet/);
  assert.equal(executionBlocked(null, "testnet"), "network config missing");
});

test("mainnet needs ALLOW_MAINNET_EXECUTION=true exactly", () => {
  const before = process.env.ALLOW_MAINNET_EXECUTION;
  try {
    delete process.env.ALLOW_MAINNET_EXECUTION;
    assert.match(executionBlocked(cfg("mainnet"), "mainnet") ?? "", /mainnet execution is off/);
    process.env.ALLOW_MAINNET_EXECUTION = "TRUE";
    assert.ok(executionBlocked(cfg("mainnet"), "mainnet"));
    process.env.ALLOW_MAINNET_EXECUTION = "true";
    assert.equal(executionBlocked(cfg("mainnet"), "mainnet"), null);
  } finally {
    if (before === undefined) delete process.env.ALLOW_MAINNET_EXECUTION;
    else process.env.ALLOW_MAINNET_EXECUTION = before;
  }
});
