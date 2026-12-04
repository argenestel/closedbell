import { Interface } from "ethers";
import { z } from "zod";
import { MIRROR_URLS, RPC_URLS, type Network } from "./addresses.js";
import { toEvmAddress } from "./path.js";

const CACHE_MS = 15_000;
const cache = new Map<string, { expires: number; value: Promise<unknown> }>();

/** Failed reads are evicted; simultaneous readers share a request. */
export async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return structuredClone(await entry.value) as T;
  const next = { expires: Number.POSITIVE_INFINITY, value: load() };
  cache.set(key, next);
  try {
    const result = await next.value;
    next.expires = Date.now() + CACHE_MS;
    return structuredClone(result);
  } catch (error) {
    if (cache.get(key) === next) cache.delete(key);
    throw error;
  }
}

export function clearSaucerSwapCache(): void {
  cache.clear();
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
  return `${error.message}${cause}`;
}

async function requestJson<T>(url: string, schema: z.ZodType<T>, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) });
  } catch (error) {
    throw new Error(`Read failed for ${url}: ${errorMessage(error)}`);
  }
  if (!response.ok) {
    const auth = response.status === 401 || response.status === 403
      ? "; optionally set SAUCERSWAP_API_KEY if this deployment requires one"
      : "";
    const body = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`HTTP ${response.status} reading ${url}${auth}${body ? `: ${body}` : ""}`);
  }
  return schema.parse(await response.json());
}

export function getJson<T>(url: string, schema: z.ZodType<T>, headers?: HeadersInit): Promise<T> {
  return requestJson(url, schema, { method: "GET", headers });
}

const rpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.number().int(),
  result: z.string().regex(/^0x(?:[\da-fA-F]{2})*$/).optional(),
  error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }).optional(),
});
let nextRequestId = 1;

/** This transport deliberately exposes only eth_call, never a transaction RPC.
 * A non-view QuoterV2 function is safe here: eth_call discards all EVM changes.
 */
export async function ethCall(network: Network, to: string, data: string, blockTag = "latest"): Promise<string> {
  if (blockTag !== "latest" && !/^0x[\da-fA-F]+$/.test(blockTag)) throw new Error("Invalid eth_call block tag");
  const id = nextRequestId++;
  const response = await requestJson(RPC_URLS[network], rpcResponseSchema, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: toEvmAddress(to), data }, blockTag] }),
  });
  if (response.id !== id) throw new Error("JSON-RPC response ID mismatch");
  if (response.error) throw new Error(`eth_call failed (${response.error.code}): ${response.error.message}`);
  if (response.result === undefined || response.result === "0x") throw new Error(`Empty eth_call result from ${to}`);
  return response.result;
}

export async function readContract(network: Network, address: string, abi: Interface, method: string, args: readonly unknown[] = [], blockTag = "latest") {
  return abi.decodeFunctionResult(method, await ethCall(network, address, abi.encodeFunctionData(method, args), blockTag));
}

const blocksSchema = z.object({
  blocks: z.array(z.object({
    number: z.number().int().nonnegative().safe(),
    timestamp: z.object({ to: z.string().regex(/^\d+\.\d+$/) }),
  })).length(1),
});

/** Read the latest indexed block using a mirror GET, keeping all relay methods
 * limited to eth_call. Quotes expose its timestamp so callers can enforce age.
 */
export async function latestReadBlock(network: Network): Promise<{ number: number; timestamp: string; tag: string }> {
  const response = await getJson(`${MIRROR_URLS[network]}/api/v1/blocks?limit=1&order=desc`, blocksSchema);
  const block = response.blocks[0];
  return { number: block.number, timestamp: block.timestamp.to, tag: `0x${block.number.toString(16)}` };
}

/** Keep public Hashio/mirror-node reads bounded. */
export async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      output[i] = await map(items[i]);
    }
  }));
  return output;
}
