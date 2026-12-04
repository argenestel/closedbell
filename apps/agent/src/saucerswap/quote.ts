import { z } from "zod";
import { SAUCERSWAP_ADDRESSES, type Network } from "./addresses.js";
import { quoterInterface } from "./abi.js";
import { encodePath, validatePath } from "./path.js";
import { getPoolState } from "./pools.js";
import { latestReadBlock, readContract } from "./transport.js";
import type { Quote, SwapPath } from "./types.js";

export interface QuoteExactInputParams {
  path: SwapPath;
  /** Raw units of the first token (8 decimals/tinybar for WHBAR). */
  amountIn: bigint;
}

/** QuoterV2 simulation on either network. Single and multiple hops use the same
 * forward V3 path encoding. Calls only eth_call; the non-view Quoter ABI does
 * not make this a transaction.
 * https://docs.saucerswap.finance/developers/v2/swap/swap-quote
 */
export async function quoteExactInput(network: Network, params: QuoteExactInputParams): Promise<Quote> {
  z.enum(["mainnet", "testnet"]).parse(network);
  const amountIn = z.bigint().positive().max((1n << 255n) - 1n).parse(params.amountIn);
  const route = validatePath(params.path);
  const path = encodePath(route);
  // Pin factory lookups, pre-swap spot, and simulation to the same block.
  const block = await latestReadBlock(network);
  const states = await Promise.all(route.fees.map((fee, i) => getPoolState(network, route.tokens[i], route.tokens[i + 1], fee, { blockTag: block.tag })));
  let result: Awaited<ReturnType<typeof readContract>>;
  try {
    result = await readContract(network, SAUCERSWAP_ADDRESSES[network].v2.quoterV2.address, quoterInterface, "quoteExactInput", [path, amountIn], block.tag);
  } catch (err) {
    // Public Hashio refuses to simulate the SaucerSwap QuoterV2 ("contract is blacklisted"),
    // and the public mirror node rate-limits contract calls. Fall back to a local estimate.
    return localQuote(network, route, path, amountIn, states, block, err);
  }
  const hops = route.fees.length;
  const unsigned = z.bigint().nonnegative().max((1n << 256n) - 1n);
  const decoded = z.object({
    amountOut: unsigned.positive(),
    sqrtPrices: z.array(z.bigint().positive().max((1n << 160n) - 1n)).length(hops),
    ticksCrossed: z.array(z.number().int().nonnegative().max(2 ** 32 - 1)).length(hops),
    gasEstimate: unsigned,
  }).parse({
    amountOut: result[0], sqrtPrices: Array.from(result[1]),
    ticksCrossed: Array.from(result[2], Number), gasEstimate: result[3],
  });

  // Raw token units cancel decimal factors along the path. Keep a rational
  // through every hop and round only once, including routes with 6/8/18 decimals.
  let numerator = amountIn;
  let denominator = 1n;
  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    if (state.sqrtPriceX96 === 0n) throw new Error(`Pool ${state.address} is not initialized`);
    const square = state.sqrtPriceX96 * state.sqrtPriceX96;
    const forward = route.tokens[i] === state.token0;
    numerator *= forward ? square : 1n << 192n;
    denominator *= forward ? 1n << 192n : square;
  }
  const spotAmountOut = numerator / denominator;
  if (spotAmountOut === 0n) throw new Error("Input is too small to compare with the spot output");
  // Rational fixed precision avoids converting huge intermediate products to
  // floating point. Display precision is 0.000001 percentage point.
  const priceImpactPercent = Number((numerator - decoded.amountOut * denominator) * 100_000_000n / numerator) / 1_000_000;
  return {
    network, method: "quoterV2", path, amountIn, amountOut: decoded.amountOut, spotAmountOut,
    blockNumber: block.number, blockTimestamp: block.timestamp,
    priceImpactPercent,
    // This is QuoterV2's execution estimate, excluding transaction overhead,
    // HTS/native-service fees and future association/allowance transactions.
    gasEstimate: decoded.gasEstimate,
    sqrtPriceX96After: decoded.sqrtPrices, initializedTicksCrossed: decoded.ticksCrossed,
    quotedAt: new Date().toISOString(),
  };
}

const Q96 = 1n << 96n;

/** Uniswap-v3 swap maths inside the active tick range, hop by hop. */
function localQuote(
  network: Network,
  route: SwapPath,
  path: string,
  amountIn: bigint,
  states: Awaited<ReturnType<typeof getPoolState>>[],
  block: { number: number; timestamp: string },
  cause: unknown,
): Quote {
  let amount = amountIn;
  let spotNum = amountIn;
  let spotDen = 1n;
  const after: bigint[] = [];
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const L = s.liquidity;
    const P = s.sqrtPriceX96;
    if (L === 0n || P === 0n) throw new Error(`Pool ${s.address} has no active liquidity`, { cause });
    const zeroForOne = route.tokens[i] === s.token0;
    const inAfterFee = (amount * BigInt(1_000_000 - s.fee)) / 1_000_000n;
    let next: bigint;
    if (zeroForOne) {
      next = (L * Q96 * P) / (L * Q96 + inAfterFee * P);
      amount = (L * (P - next)) / Q96;
      spotNum *= P * P;
      spotDen *= 1n << 192n;
    } else {
      next = P + (inAfterFee * Q96) / L;
      amount = (L * Q96 * (next - P)) / (next * P);
      spotNum *= 1n << 192n;
      spotDen *= P * P;
    }
    after.push(next);
  }
  const spotAmountOut = spotNum / spotDen;
  const priceImpactPercent = spotNum === 0n ? 0 : Number(((spotNum - amount * spotDen) * 100_000_000n) / spotNum) / 1_000_000;
  return {
    network,
    method: "local-single-tick",
    path,
    amountIn,
    amountOut: amount,
    spotAmountOut,
    blockNumber: block.number,
    blockTimestamp: block.timestamp,
    priceImpactPercent,
    gasEstimate: 0n,
    sqrtPriceX96After: after,
    initializedTicksCrossed: after.map(() => 0),
    quotedAt: new Date().toISOString(),
  };
}
