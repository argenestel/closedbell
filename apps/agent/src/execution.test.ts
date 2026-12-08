import { strict as assert } from "node:assert";
import test from "node:test";
import { executionBlocked, type NetworkConfig } from "./config.js";

const cfg = (network: "base-sepolia" | "base") => ({ network, chainId: network === "base" ? 8453 : 84532, operator: "0x1", issuer: "0x1", vault: "0x2", tokens: {} as NetworkConfig["tokens"], createdAt: "" }) as NetworkConfig;

test("execution runs on Base Sepolia when the config matches", () => {
  assert.equal(executionBlocked(cfg("base-sepolia"), "base-sepolia"), null);
});

test("a config for another network never executes", () => {
  assert.match(executionBlocked(cfg("base"), "base-sepolia") ?? "", /config is for base\b/);
  assert.match(executionBlocked(cfg("base-sepolia"), "base") ?? "", /config is for base-sepolia/);
  assert.equal(executionBlocked(null, "base-sepolia"), "network config missing");
});

test("Base mainnet needs ALLOW_MAINNET_EXECUTION=true exactly", () => {
  const before = process.env.ALLOW_MAINNET_EXECUTION;
  try {
    delete process.env.ALLOW_MAINNET_EXECUTION;
    assert.match(executionBlocked(cfg("base"), "base") ?? "", /mainnet execution is off/);
    process.env.ALLOW_MAINNET_EXECUTION = "TRUE";
    assert.ok(executionBlocked(cfg("base"), "base"));
    process.env.ALLOW_MAINNET_EXECUTION = "true";
    assert.equal(executionBlocked(cfg("base"), "base"), null);
  } finally {
    if (before === undefined) delete process.env.ALLOW_MAINNET_EXECUTION;
    else process.env.ALLOW_MAINNET_EXECUTION = before;
  }
});
