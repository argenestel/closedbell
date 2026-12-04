import { ZeroAddress } from "ethers";
import { z } from "zod";
import { MIRROR_URLS, SAUCERSWAP_ADDRESSES, type Network } from "./addresses.js";
import { factoryInterface, poolInterface, tokenInterface } from "./abi.js";
import { toEvmAddress, tokenIdFromAddress, validatePath } from "./path.js";
import { cached, errorMessage, getJson, mapConcurrent, readContract } from "./transport.js";
import { addressSchema, entityIdSchema, poolSchema, tokenSchema, uintStringSchema, type Pool, type Token } from "./types.js";

const REST_URL = "https://api.saucerswap.finance";
const apiTokenSchema = z.object({
  id: entityIdSchema,
  symbol: z.string().min(1),
  decimals: z.number().int().min(0).max(255),
  name: z.string().optional(),
  priceUsd: z.number().finite().nonnegative().nullish(),
});
// Current schema: https://docs.saucerswap.finance/api-reference/rest/pools-v2/list-v2-pools
const apiPoolSchema = z.object({
  id: z.number().int().nonnegative(),
  contractId: entityIdSchema,
  tokenA: apiTokenSchema,
  tokenB: apiTokenSchema,
  // The live API occasionally reports negative reserves for drained pools; clamp them to 0.
  amountA: z.string().regex(/^-?\d+$/).transform((v) => (v.startsWith("-") ? "0" : v)),
  amountB: z.string().regex(/^-?\d+$/).transform((v) => (v.startsWith("-") ? "0" : v)),
  fee: z.number().int().positive().lt(1_000_000),
  sqrtRatioX96: uintStringSchema,
  tickCurrent: z.number().int().min(-887272).max(887272),
  liquidity: uintStringSchema,
  volume24hUsd: z.number().finite().nonnegative().nullish(),
});

function apiHeaders(): HeadersInit | undefined {
  // Current docs say keys are unnecessary and old x-api-key headers are ignored.
  // Keep the optional header for deployments retaining the older auth model:
  // https://docs.saucerswap.finance/api-reference/authentication
  const key = process.env.SAUCERSWAP_API_KEY;
  return key ? { "x-api-key": key } : undefined;
}

function apiToken(raw: z.infer<typeof apiTokenSchema>): Token {
  // REST may present native HBAR as 0.0.0; all contract paths use the HTS WHBAR token.
  const id = raw.id === "0.0.0" ? SAUCERSWAP_ADDRESSES.mainnet.whbarToken.id : raw.id;
  return tokenSchema.parse({ ...raw, id, address: toEvmAddress(id), priceUsd: raw.priceUsd ?? undefined });
}

/** Price is token1 per token0 in human units; all accounting amounts remain integers. */
export function spotPriceFromSqrt(sqrtPriceX96: bigint, decimals0: number, decimals1: number): number | null {
  if (sqrtPriceX96 === 0n) return null;
  const price = Number(sqrtPriceX96 * sqrtPriceX96) / Number(1n << 192n) * 10 ** (decimals0 - decimals1);
  if (!Number.isFinite(price) || price <= 0) throw new Error("Pool spot price exceeds numeric display precision");
  return price;
}

function tvlFromAmounts(token0: Token, token1: Token, amount0: string, amount1: string): number | undefined {
  if (token0.priceUsd === undefined || token1.priceUsd === undefined) return undefined;
  const value = Number(amount0) / 10 ** token0.decimals * token0.priceUsd
    + Number(amount1) / 10 ** token1.decimals * token1.priceUsd;
  return Number.isFinite(value) ? value : undefined;
}

function normalizePool(raw: z.infer<typeof apiPoolSchema>, fetchedAt: string): Pool {
  const a = apiToken(raw.tokenA);
  const b = apiToken(raw.tokenB);
  if (a.address === b.address) throw new Error(`Pool ${raw.contractId} has duplicate tokens`);
  const ordered = BigInt(a.address) < BigInt(b.address);
  const [token0, token1, amount0, amount1] = ordered
    ? [a, b, raw.amountA, raw.amountB] as const
    : [b, a, raw.amountB, raw.amountA] as const;
  return poolSchema.parse({
    id: String(raw.id), contractId: raw.contractId, address: toEvmAddress(raw.contractId),
    token0, token1, amount0, amount1, fee: raw.fee,
    liquidity: raw.liquidity, sqrtPriceX96: raw.sqrtRatioX96, tick: raw.tickCurrent,
    spotPrice: spotPriceFromSqrt(BigInt(raw.sqrtRatioX96), token0.decimals, token1.decimals),
    tvlUsd: tvlFromAmounts(token0, token1, amount0, amount1),
    volume24hUsd: raw.volume24hUsd ?? undefined, source: "rest", fetchedAt,
  });
}

const poolStateSchema = z.object({
  address: addressSchema,
  token0: addressSchema,
  token1: addressSchema,
  fee: z.number().int().positive().lt(1_000_000),
  sqrtPriceX96: z.bigint().min(0n).max((1n << 160n) - 1n),
  liquidity: z.bigint().min(0n).max((1n << 128n) - 1n),
  tick: z.number().int().min(-887272).max(887272),
});
export type PoolState = z.infer<typeof poolStateSchema>;
type PoolIdentity = Pick<PoolState, "address" | "token0" | "token1" | "fee">;

async function readPoolState(network: Network, identity: PoolIdentity, blockTag = "latest"): Promise<PoolState> {
  const [slot0, liquidity] = await Promise.all([
    readContract(network, identity.address, poolInterface, "slot0", [], blockTag),
    readContract(network, identity.address, poolInterface, "liquidity", [], blockTag),
  ]);
  return poolStateSchema.parse({ ...identity, sqrtPriceX96: slot0[0], tick: Number(slot0[1]), liquidity: liquidity[0] });
}

/** Fresh factory/slot0 reads for quotes, independent of the cached REST snapshot. */
export interface PoolReadOptions { blockTag?: string }
export async function getPoolState(network: Network, tokenA: string, tokenB: string, fee: number, options: PoolReadOptions = {}): Promise<PoolState> {
  const route = validatePath({ tokens: [tokenA, tokenB], fees: [fee] });
  const [a, b] = route.tokens;
  const result = await readContract(network, SAUCERSWAP_ADDRESSES[network].v2.factory.address, factoryInterface, "getPool", [a, b, fee], options.blockTag);
  const address = toEvmAddress(addressSchema.parse(result[0]));
  if (address === ZeroAddress) throw new Error(`No ${network} V2 pool for ${tokenA}/${tokenB} at fee ${fee}`);
  const [token0, token1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  return readPoolState(network, { address, token0, token1, fee }, options.blockTag);
}

const mirrorContractSchema = z.object({ contract_id: entityIdSchema, evm_address: addressSchema, deleted: z.boolean() });
const mirrorTokenSchema = z.object({
  token_id: entityIdSchema,
  symbol: z.string().min(1),
  name: z.string().optional(),
  decimals: z.union([z.string().regex(/^\d+$/), z.number().int()]).transform(Number).pipe(z.number().int().min(0).max(255)),
});

export async function getToken(network: Network, idOrAddress: string): Promise<Token> {
  const id = entityIdSchema.safeParse(idOrAddress).success ? idOrAddress : tokenIdFromAddress(idOrAddress);
  return cached(`token:${network}:${id}`, async () => {
    const raw = await getJson(`${MIRROR_URLS[network]}/api/v1/tokens/${id}`, mirrorTokenSchema);
    if (raw.token_id !== id) throw new Error(`Mirror token ID mismatch for ${id}`);
    return tokenSchema.parse({ id, address: toEvmAddress(id), symbol: raw.symbol, name: raw.name, decimals: raw.decimals });
  });
}

const mirrorLogsSchema = z.object({
  logs: z.array(z.object({ address: addressSchema, data: z.string().regex(/^0x[\da-fA-F]*$/), topics: z.array(z.string().regex(/^0x[\da-fA-F]{64}$/)) })),
  links: z.object({ next: z.string().nullable() }),
});

async function discoverPools(): Promise<PoolIdentity[]> {
  const network = "mainnet";
  const factory = SAUCERSWAP_ADDRESSES[network].v2.factory;
  const topic = factoryInterface.getEvent("PoolCreated")!.topicHash;
  let url: string | null = `${MIRROR_URLS[network]}/api/v1/contracts/${factory.id}/results/logs?topic0=${topic}&limit=100&order=asc`;
  const seen = new Set<string>();
  const pools = new Map<string, PoolIdentity>();
  while (url) {
    if (seen.has(url)) throw new Error("Mirror log pagination loop");
    seen.add(url);
    const page = await getJson(url, mirrorLogsSchema);
    for (const log of page.logs) {
      if (toEvmAddress(log.address) !== toEvmAddress(factory.address)) throw new Error("PoolCreated log emitter mismatch");
      const event = factoryInterface.parseLog(log);
      if (!event || event.name !== "PoolCreated") throw new Error("Unexpected factory event");
      const identity = {
        address: toEvmAddress(addressSchema.parse(event.args.pool)),
        token0: toEvmAddress(addressSchema.parse(event.args.token0)),
        token1: toEvmAddress(addressSchema.parse(event.args.token1)),
        fee: z.number().int().positive().lt(1_000_000).parse(Number(event.args.fee)),
      };
      if (BigInt(identity.token0) >= BigInt(identity.token1)) throw new Error("Factory pool tokens are not ordered");
      pools.set(identity.address, identity);
    }
    if (page.links.next) {
      const next = new URL(page.links.next, MIRROR_URLS[network]);
      if (next.origin !== MIRROR_URLS[network] || !next.pathname.startsWith(`/api/v1/contracts/${factory.id}/results/logs`)) {
        throw new Error("Untrusted mirror log pagination URL");
      }
      url = next.href;
    } else url = null;
  }
  return [...pools.values()];
}

export interface PoolList {
  network: "mainnet";
  pools: Pool[];
  source: "rest" | "on-chain";
  /** False if some discovered pools could not be read. */
  complete: boolean;
  warnings: string[];
  fetchedAt: string;
}
export interface ListPoolsOptions { source?: "auto" | "rest" | "on-chain" }

async function onChainPools(warnings: string[]): Promise<PoolList> {
  // V3-style factories have no allPools() enumeration. Discover PoolCreated logs
  // with paginated mirror GETs, then eth_call slot0/liquidity and token balances.
  const identities = await discoverPools();
  if (!identities.length) throw new Error("No mainnet V2 PoolCreated events returned by mirror node");
  const prices = new Map<string, number>();
  try {
    for (const raw of await getJson(`${REST_URL}/tokens`, z.array(apiTokenSchema), apiHeaders())) {
      const token = apiToken(raw);
      if (token.priceUsd !== undefined) prices.set(token.id, token.priceUsd);
    }
  } catch (error) {
    warnings.push(`USD prices unavailable; TVL is omitted: ${errorMessage(error)}`);
  }
  const results = await mapConcurrent(identities, 3, async (identity) => {
    try {
      const [state, raw0, raw1, contract, balance0, balance1] = await Promise.all([
        readPoolState("mainnet", identity),
        getToken("mainnet", identity.token0), getToken("mainnet", identity.token1),
        getJson(`${MIRROR_URLS.mainnet}/api/v1/contracts/${identity.address}`, mirrorContractSchema),
        readContract("mainnet", identity.token0, tokenInterface, "balanceOf", [identity.address]),
        readContract("mainnet", identity.token1, tokenInterface, "balanceOf", [identity.address]),
      ]);
      if (contract.deleted || toEvmAddress(contract.evm_address) !== identity.address) throw new Error("Pool mirror contract mismatch/deleted");
      const token0 = { ...raw0, priceUsd: prices.get(raw0.id) };
      const token1 = { ...raw1, priceUsd: prices.get(raw1.id) };
      const amount0 = z.bigint().nonnegative().parse(balance0[0]).toString();
      const amount1 = z.bigint().nonnegative().parse(balance1[0]).toString();
      return { pool: poolSchema.parse({
        id: contract.contract_id, contractId: contract.contract_id, address: state.address,
        token0, token1, fee: state.fee, liquidity: state.liquidity.toString(),
        sqrtPriceX96: state.sqrtPriceX96.toString(), tick: state.tick,
        spotPrice: spotPriceFromSqrt(state.sqrtPriceX96, token0.decimals, token1.decimals),
        amount0, amount1, tvlUsd: tvlFromAmounts(token0, token1, amount0, amount1),
        source: "on-chain", fetchedAt: new Date().toISOString(),
      }) };
    } catch (error) { return { error: `${identity.address}: ${errorMessage(error)}` }; }
  });
  const pools = results.flatMap((r) => r.pool ? [r.pool] : []);
  const errors = results.flatMap((r) => r.error ? [r.error] : []);
  if (!pools.length) throw new Error(`All ${identities.length} on-chain pool reads failed: ${errors.slice(0, 3).join("; ")}`);
  if (errors.length) warnings.push(`${errors.length} pools omitted after read failures: ${errors.slice(0, 3).join("; ")}`);
  warnings.push("24h volume is unavailable from pool state; USD valuations require the REST token prices.");
  return { network: "mainnet", pools, source: "on-chain", complete: !errors.length, warnings, fetchedAt: new Date().toISOString() };
}

/** Mainnet V2 pools, with a 15-second response cache. No key is required by
 * current SaucerSwap docs. If REST is unavailable, use Hashio + mirror GETs.
 */
export function listPools(options: ListPoolsOptions = {}): Promise<PoolList> {
  const source = options.source ?? "auto";
  return cached(`pools:${source}`, async () => {
    const warnings: string[] = [];
    if (source !== "on-chain") {
      try {
        const raw = await getJson(`${REST_URL}/v2/pools`, z.array(apiPoolSchema).min(1), apiHeaders());
        const fetchedAt = new Date().toISOString();
        return { network: "mainnet" as const, pools: raw.map((p) => normalizePool(p, fetchedAt)), source: "rest" as const, complete: true, warnings, fetchedAt };
      } catch (error) {
        if (source === "rest") throw error;
        warnings.push(`REST pool read failed: ${errorMessage(error)}`);
      }
    }
    try { return await onChainPools(warnings); }
    catch (error) { throw new Error([...warnings, `On-chain fallback failed: ${errorMessage(error)}`].join("\n")); }
  });
}
