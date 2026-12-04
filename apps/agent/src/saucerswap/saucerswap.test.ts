import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Interface, ZeroAddress, type Signer } from "ethers";
import { SAUCERSWAP_ADDRESSES } from "./addresses.js";
import { factoryInterface, poolInterface, quoterInterface, tokenInterface } from "./abi.js";
import { encodePath, toEvmAddress } from "./path.js";
import { listPools, spotPriceFromSqrt } from "./pools.js";
import { quoteExactInput } from "./quote.js";
import { buildSwap, executeSwap, type SwapParams } from "./swap.js";
import { clearSaucerSwapCache } from "./transport.js";

// Every network response in these tests is a synthetic ABI/schema fixture.
// No test has a real provider, wallet key, or broadcast operation.
const originalFetch = globalThis.fetch;
const originalFlag = process.env.ALLOW_MAINNET_EXECUTION;
const Q96 = 1n << 96n;
const a = toEvmAddress("0.0.100");
const b = toEvmAddress("0.0.200");
const c = toEvmAddress("0.0.300");
const poolAddress = toEvmAddress("0.0.900001");
const secondPool = toEvmAddress("0.0.900002");
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearSaucerSwapCache();
  if (originalFlag === undefined) delete process.env.ALLOW_MAINNET_EXECUTION;
  else process.env.ALLOW_MAINNET_EXECUTION = originalFlag;
});

function restPool() {
  return {
    id: 1, contractId: "0.0.900001",
    // Reverse presentation order to verify canonical token sorting and reserves.
    tokenA: { id: "0.0.200", symbol: "B", decimals: 8, priceUsd: 3 },
    tokenB: { id: "0.0.100", symbol: "A", decimals: 6, priceUsd: 2 },
    amountA: "200000000", amountB: "1000000", fee: 3000,
    sqrtRatioX96: (2n * Q96).toString(), tickCurrent: 13863, liquidity: "100000000000000000000",
  };
}

test("forward V3 path encoding preserves all token/fee bytes", () => {
  const path = encodePath({ tokens: ["0.0.100", b, "0.0.300"], fees: [500, 3000] });
  assert.equal(path, `0x${a.slice(2)}0001f4${b.slice(2)}000bb8${c.slice(2)}`.toLowerCase());
  assert.throws(() => encodePath({ tokens: [a, b, c], fees: [500] }));
  assert.throws(() => encodePath({ tokens: [a, a], fees: [500] }));
  assert.throws(() => encodePath({ tokens: [a, b], fees: [1_000_000] }));
  assert.equal(spotPriceFromSqrt(2n * Q96, 6, 8), 0.04);
  assert.equal(spotPriceFromSqrt(0n, 6, 8), null);
});

test("REST validates and normalizes pools, derives TVL, and caches simultaneous readers", async () => {
  let requests = 0;
  globalThis.fetch = async () => { requests++; return json([restPool()]); };
  const [first, second] = await Promise.all([listPools(), listPools()]);
  assert.equal(requests, 1);
  assert.equal(first.source, "rest");
  assert.equal(first.pools[0].token0.id, "0.0.100");
  assert.equal(first.pools[0].amount0, "1000000");
  assert.equal(first.pools[0].spotPrice, 0.04);
  assert.equal(first.pools[0].tvlUsd, 8);
  assert.equal(first.pools[0].liquidity, "100000000000000000000");
  first.pools.pop();
  assert.equal(second.pools.length, 1, "cached response must not share mutable objects");
});

test("REST maps native HBAR ID to route WHBAR token and omits incomplete USD valuations", async () => {
  const raw = restPool();
  raw.tokenA = { id: "0.0.0", symbol: "HBAR", decimals: 8, priceUsd: 0.1 };
  const fixture: Record<string, unknown> = raw;
  fixture.tokenB = { id: "0.0.100", symbol: "A", decimals: 6 };
  globalThis.fetch = async () => json([fixture]);
  const result = await listPools();
  assert.equal(result.pools[0].token1.id, SAUCERSWAP_ADDRESSES.mainnet.whbarToken.id);
  assert.equal(result.pools[0].tvlUsd, undefined);
});

test("malformed REST responses are rejected and failed reads are not cached", async () => {
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return json([{ ...restPool(), liquidity: requests === 1 ? "-1" : "1" }]);
  };
  await assert.rejects(listPools({ source: "rest" }));
  assert.equal((await listPools({ source: "rest" })).pools.length, 1);
  assert.equal(requests, 2);
});

function mockRpc(amountOut: bigint, ticks = [2], sqrtPrices = [2n * Q96]) {
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method === "GET") {
      assert.ok(String(input).includes("/api/v1/blocks?limit=1&order=desc"));
      return json({ blocks: [{ number: 12345, timestamp: { to: "1796083200.000000000" } }] });
    }
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init.body)) as { id: number; method: string; params: [{ to: string; data: string }, string] };
    assert.equal(body.method, "eth_call", "only eth_call is permitted");
    assert.equal(body.params[1], "0x3039", "spot and Quoter must use the same pinned block");
    const { to, data } = body.params[0];
    calls.push(`${input}:${to}`);
    let result: string;
    if (data.startsWith(factoryInterface.getFunction("getPool")!.selector)) {
      const args = factoryInterface.decodeFunctionData("getPool", data);
      result = factoryInterface.encodeFunctionResult("getPool", [args[0] === b && args[1] === c ? secondPool : poolAddress]);
    } else if (data.startsWith(poolInterface.getFunction("slot0")!.selector)) {
      result = poolInterface.encodeFunctionResult("slot0", [to === secondPool ? 3n * Q96 : 2n * Q96, 0, 0, 1, 1, 0, true]);
    } else if (data.startsWith(poolInterface.getFunction("liquidity")!.selector)) {
      result = poolInterface.encodeFunctionResult("liquidity", [1000000n]);
    } else {
      const args = quoterInterface.decodeFunctionData("quoteExactInput", data);
      assert.equal(args[1], 1000n);
      result = quoterInterface.encodeFunctionResult("quoteExactInput", [amountOut, sqrtPrices, ticks, 123456n]);
    }
    return json({ jsonrpc: "2.0", id: body.id, result });
  };
  return calls;
}

test("mainnet single-hop quote compares raw forward output against pre-swap spot", async () => {
  const calls = mockRpc(3960n);
  const result = await quoteExactInput("mainnet", { path: { tokens: [a, b], fees: [3000] }, amountIn: 1000n });
  assert.equal(result.amountOut, 3960n);
  assert.equal(result.spotAmountOut, 4000n);
  assert.equal(result.priceImpactPercent, 1);
  assert.equal(result.gasEstimate, 123456n);
  assert.equal(result.blockNumber, 12345);
  assert.ok(calls.some((call) => call.endsWith(toEvmAddress(SAUCERSWAP_ADDRESSES.mainnet.v2.quoterV2.address))));
});

test("testnet reverse and multihop quotes use inverse/combined spot ratios", async () => {
  mockRpc(247n);
  const reverse = await quoteExactInput("testnet", { path: { tokens: [b, a], fees: [500] }, amountIn: 1000n });
  assert.equal(reverse.spotAmountOut, 250n);
  assert.equal(reverse.priceImpactPercent, 1.2);
  mockRpc(35640n, [2, 3], [2n * Q96, 3n * Q96]);
  const multi = await quoteExactInput("testnet", { path: { tokens: [a, b, c], fees: [500, 3000] }, amountIn: 1000n });
  assert.equal(multi.spotAmountOut, 36000n);
  assert.equal(multi.priceImpactPercent, 1);
  assert.equal(multi.sqrtPriceX96After.length, 2);
});

test("quote rejects malformed hop counts and RPC envelopes", async () => {
  mockRpc(3960n, [], []);
  await assert.rejects(quoteExactInput("mainnet", { path: { tokens: [a, b], fees: [3000] }, amountIn: 1000n }));
  globalThis.fetch = async (_input, init) => init?.method === "GET"
    ? json({ blocks: [{ number: 12345, timestamp: { to: "1796083200.000000000" } }] })
    : json({ jsonrpc: "2.0", id: -1, result: "0x00" });
  await assert.rejects(quoteExactInput("mainnet", { path: { tokens: [a, b], fees: [3000] }, amountIn: 1000n }), /ID mismatch/);
});

test("on-chain fallback discovers paginated factory events and reads aliased pool state", async () => {
  const alias = "0x1234000000000000000000000000000000000090";
  const factory = SAUCERSWAP_ADDRESSES.mainnet.v2.factory;
  const event = factoryInterface.encodeEventLog(factoryInterface.getEvent("PoolCreated")!, [a, b, 3000, 60, alias]);
  let logPages = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.method, "eth_call");
      const data: string = body.params[0].data;
      const result = data.startsWith(poolInterface.getFunction("slot0")!.selector)
        ? poolInterface.encodeFunctionResult("slot0", [2n * Q96, 0, 0, 1, 1, 0, true])
        : data.startsWith(poolInterface.getFunction("liquidity")!.selector)
          ? poolInterface.encodeFunctionResult("liquidity", [1000000n])
          : tokenInterface.encodeFunctionResult("balanceOf", [1000000n]);
      return json({ jsonrpc: "2.0", id: body.id, result });
    }
    if (url.startsWith("https://api.saucerswap.finance")) return json({ error: "key required" }, 403);
    if (url.includes("/results/logs")) {
      logPages++;
      return json({ logs: [{ address: factory.address, ...event }], links: { next: logPages === 1 ? `/api/v1/contracts/${factory.id}/results/logs?cursor=next` : null } });
    }
    if (url.includes("/tokens/")) {
      const token_id = url.endsWith("0.0.100") ? "0.0.100" : "0.0.200";
      return json({ token_id, symbol: token_id === "0.0.100" ? "A" : "B", decimals: "6" });
    }
    assert.ok(url.endsWith(alias));
    return json({ contract_id: "0.0.900001", evm_address: alias, deleted: false });
  };
  const result = await listPools();
  assert.equal(result.source, "on-chain");
  assert.equal(result.complete, true);
  assert.equal(result.pools.length, 1, "duplicate paginated event is deduplicated");
  assert.equal(result.pools[0].address.toLowerCase(), alias);
  assert.equal(result.pools[0].tvlUsd, undefined);
  assert.equal(logPages, 2);
  assert.ok(result.warnings.some((w) => w.includes("USD prices unavailable")));
});

const router = new Interface([
  "function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum) params) payable returns (uint256)",
  "function multicall(bytes[] data) payable returns (bytes[])",
  "function refundETH() payable", "function unwrapWHBAR(uint256,address) payable",
]);
function swapParams(): SwapParams {
  return { path: { tokens: [a, b], fees: [3000] }, amountIn: 1000n, amountOutMinimum: 900n, deadline: Math.floor(Date.now() / 1000) + 60, recipient: c };
}

test("swap encodes explicit minimum/deadline and native HBAR refund/unwrap correctly", () => {
  const params = swapParams();
  const request = buildSwap("testnet", params);
  const decoded = router.decodeFunctionData("exactInput", request.data!)[0];
  assert.equal(decoded.amountOutMinimum, 900n);
  assert.equal(decoded.deadline, BigInt(params.deadline));
  assert.equal(request.chainId, 296);
  for (const network of ["mainnet", "testnet"] as const) {
    const whbar = SAUCERSWAP_ADDRESSES[network].whbarToken.address;
    const nativeIn = buildSwap(network, { ...params, path: { tokens: [whbar, b], fees: [500] }, nativeInput: true });
    assert.equal(nativeIn.value, 1000n * 10n ** 10n);
    const callsIn = router.decodeFunctionData("multicall", nativeIn.data!)[0];
    assert.equal(callsIn[1], router.encodeFunctionData("refundETH"));
    const nativeOut = buildSwap(network, { ...params, path: { tokens: [a, whbar], fees: [500] }, nativeOutput: true });
    const callsOut = router.decodeFunctionData("multicall", nativeOut.data!)[0];
    assert.equal(router.decodeFunctionData("exactInput", callsOut[0])[0].recipient, toEvmAddress(SAUCERSWAP_ADDRESSES[network].v2.swapRouter.address));
    assert.equal(router.decodeFunctionData("unwrapWHBAR", callsOut[1])[0], 900n);
  }
});

test("swap refuses invalid protections and mainnet opt-in is exact; no signer send method is accessed", async () => {
  const params = swapParams();
  for (const patch of [
    { amountOutMinimum: 0n }, { amountIn: -1n }, { deadline: Math.floor(Date.now() / 1000) - 1 },
    { recipient: ZeroAddress }, { nativeInput: true }, { nativeOutput: true },
  ]) assert.throws(() => buildSwap("testnet", { ...params, ...patch }));
  let addressReads = 0;
  const signer = new Proxy({}, {
    get(_target, property) {
      assert.equal(property, "getAddress", "preparation cannot access signing or sending methods");
      return async () => { addressReads++; return c; };
    },
  }) as Signer;
  delete process.env.ALLOW_MAINNET_EXECUTION;
  await assert.rejects(executeSwap("mainnet", params, signer), /disabled/);
  process.env.ALLOW_MAINNET_EXECUTION = "TRUE";
  await assert.rejects(executeSwap("mainnet", params, signer), /disabled/);
  assert.equal(addressReads, 0);
  assert.equal((await executeSwap("testnet", params, signer)).from, c);
  process.env.ALLOW_MAINNET_EXECUTION = "true";
  assert.equal((await executeSwap("mainnet", params, signer)).from, c);
  assert.equal(addressReads, 2);
});
