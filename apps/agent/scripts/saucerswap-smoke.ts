import "dotenv/config";
import { formatUnits, parseUnits } from "ethers";
import { SAUCERSWAP_ADDRESSES, listPools, quoteExactInput, type Pool } from "../src/saucerswap/index.js";

// Strictly read-only: this script has no signer, private-key access, or send path.
async function main(): Promise<void> {
  console.log("SaucerSwap mainnet V2 smoke (read-only; no transactions)");
  const snapshot = await listPools();
  console.log(`Data source: ${snapshot.source}; pools: ${snapshot.pools.length}; complete: ${snapshot.complete}`);
  for (const warning of snapshot.warnings) console.log(`Warning: ${warning}`);
  const valued = snapshot.pools.filter((p): p is Pool & { tvlUsd: number } => p.tvlUsd !== undefined);
  valued.sort((a, b) => b.tvlUsd - a.tvlUsd);
  if (!valued.length) throw new Error("TVL is unavailable; cannot rank the top 10 pools honestly");
  console.log(`Top ${Math.min(10, valued.length)} V2 pools by TVL (price = token1 per token0):`);
  console.log("Pair | Fee | Price | TVL (USD)");
  for (const pool of valued.slice(0, 10)) {
    console.log(`${pool.token0.symbol}/${pool.token1.symbol} | ${(pool.fee / 10_000).toFixed(2)}% | ${pool.spotPrice?.toPrecision(8) ?? "uninitialized"} | $${pool.tvlUsd.toFixed(2)}`);
  }
  const unknownTvl = snapshot.pools.length - valued.length;
  if (unknownTvl) console.log(`Warning: ${unknownTvl} pools have no USD valuation and are excluded from ranking.`);

  const whbarId = SAUCERSWAP_ADDRESSES.mainnet.whbarToken.id;
  // Native Circle USDC, distinguish it from bridged USDC variants by token ID.
  const usdcId = "0.0.456858";
  const candidates = valued.filter((p) =>
    [p.token0.id, p.token1.id].includes(whbarId) && [p.token0.id, p.token1.id].includes(usdcId));
  const pair = candidates[0];
  if (!pair) throw new Error(`No valued WHBAR/${usdcId} V2 pool found`);
  const usdc = pair.token0.id === usdcId ? pair.token0 : pair.token1;
  const quote = await quoteExactInput("mainnet", {
    path: { tokens: [whbarId, usdcId], fees: [pair.fee] }, amountIn: parseUnits("100", 8),
  });
  console.log(`${quote.method === "quoterV2" ? "QuoterV2" : "Local estimate (single tick)"}: 100 HBAR (via WHBAR) -> ${formatUnits(quote.amountOut, usdc.decimals)} ${usdc.symbol} (${usdc.id})`);
  console.log(`Fee: ${(pair.fee / 10_000).toFixed(2)}%; price impact vs spot (including fee): ${quote.priceImpactPercent.toFixed(6)}%`);
  console.log(`Gas estimate: ${quote.gasEstimate}; amountOut (raw): ${quote.amountOut}`);
  console.log(`Quote block: ${quote.blockNumber}; consensus timestamp: ${quote.blockTimestamp}`);
  console.log(`Path: ${quote.path}`);
  console.log("No transactions built, signed, or broadcast.");
}

main().catch((error: unknown) => {
  console.error(`Smoke failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
