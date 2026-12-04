import { z } from "zod";

export type { Network } from "./addresses.js";

export const entityIdSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
export const addressSchema = z.string().regex(/^0x[\da-fA-F]{40}$/);
export const uintStringSchema = z.string().regex(/^\d+$/);
export const tokenSchema = z.object({
  id: entityIdSchema,
  address: addressSchema,
  symbol: z.string().min(1),
  decimals: z.number().int().min(0).max(255),
  name: z.string().optional(),
  priceUsd: z.number().finite().nonnegative().optional(),
});
export type Token = z.infer<typeof tokenSchema>;

export const poolSchema = z.object({
  id: z.string(),
  contractId: entityIdSchema,
  address: addressSchema,
  token0: tokenSchema,
  token1: tokenSchema,
  /** Fee in millionths: 500 = 0.05%, 3000 = 0.30%. */
  fee: z.number().int().positive().lt(1_000_000),
  liquidity: uintStringSchema,
  sqrtPriceX96: uintStringSchema,
  tick: z.number().int().min(-887272).max(887272),
  /** Human token1 units per one human token0; null for uninitialized pools. */
  spotPrice: z.number().finite().positive().nullable(),
  amount0: uintStringSchema.optional(),
  amount1: uintStringSchema.optional(),
  tvlUsd: z.number().finite().nonnegative().optional(),
  volume24hUsd: z.number().finite().nonnegative().optional(),
  source: z.enum(["rest", "on-chain"]),
  fetchedAt: z.string().datetime(),
});
export type Pool = z.infer<typeof poolSchema>;

/** Token entries are Hedera token IDs or EVM addresses. Use WHBAR for HBAR. */
export interface SwapPath {
  tokens: readonly string[];
  fees: readonly number[];
}

export interface Quote {
  network: import("./addresses.js").Network;
  /** "quoterV2" = on-chain simulation; "local-single-tick" = estimate from pool price and
   * active liquidity, assuming the swap does not cross an initialized tick. */
  method: "quoterV2" | "local-single-tick";
  blockNumber: number;
  /** Mirror consensus timestamp in seconds with fractional precision. */
  blockTimestamp: string;
  path: string;
  amountIn: bigint;
  amountOut: bigint;
  /** Shortfall against pre-swap spot, expressed as percent.
   * Includes pool fees. A negative value means execution improves on spot.
   */
  priceImpactPercent: number;
  /** Output in raw token units at pre-swap spot, before fees. */
  spotAmountOut: bigint;
  gasEstimate: bigint;
  sqrtPriceX96After: readonly bigint[];
  initializedTicksCrossed: readonly number[];
  quotedAt: string;
}
