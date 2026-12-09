/**
 * One JSON-RPC provider over several endpoints, used in order: the first healthy one serves every call, and the
 * next takes over only while it fails. An endpoint that times out, rate-limits or errors at the transport level is
 * benched for a while (30 s, doubling up to 10 min) and retried after. Reads and sends stick to one node at a time,
 * so a balance read right after a send sees the same chain tip as the send.
 *
 * Errors about the call itself (a revert, a bad nonce, too little gas) are returned as they are: another node
 * would answer the same. Only errors about the node (rate limits, capacity, a log range it won't serve) move on.
 *
 * Endpoints come from BASE_RPC_URLS (comma-separated, in order of preference), then BASE_RPC_URL, then
 * BASE_RPC_FALLBACK_URL, then the chain's public endpoint. Put a metered endpoint last to use it only as a fallback.
 */
import { FetchRequest, JsonRpcProvider, keccak256, type JsonRpcApiProviderOptions, type JsonRpcError, type JsonRpcPayload, type JsonRpcResult } from "ethers";

type Reply = JsonRpcResult | JsonRpcError;
interface Endpoint { url: string; label: string; benchedUntil: number; strikes: number; calls: number; failures: number }

const BENCH_MS = 30_000;
const MAX_BENCH_MS = 10 * 60_000;
const TIMEOUT_MS = 12_000;
// Node-side problems another endpoint may not have. Anything else is about the call and is returned as it is.
const NODE_ERROR = /rate.?limit|too many|exceed|capacity|limited to|block range|range (is )?too|timeout|timed out|unavailable|overloaded|try again|unauthori[sz]ed|forbidden|quota|credits|daily|internal error/i;
const CALL_ERROR = /revert|nonce|insufficient|underpriced|already known|known transaction|gas|invalid (argument|params)|out of bounds/i;
const NODE_CODES = new Set([429, -32005]);

/** The host and a short tag, never the key in the path, so logs can name an endpoint safely. */
export function endpointLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "rpc";
  }
}

/** The ordered, de-duplicated endpoint list from the environment. */
export function endpointsFromEnv(env: Record<string, string | undefined>, publicUrl: string): string[] {
  const list = [
    ...(env.BASE_RPC_URLS ?? "").split(","),
    env.BASE_RPC_URL ?? "",
    env.BASE_RPC_FALLBACK_URL ?? "",
  ].map((u) => u.trim()).filter(Boolean);
  // The public endpoint goes before a metered fallback, so the fallback is touched only when both fail.
  const fallback = env.BASE_RPC_FALLBACK_URL?.trim();
  const ordered = fallback ? [...list.filter((u) => u !== fallback), publicUrl, fallback] : [...list, publicUrl];
  return [...new Set(ordered)];
}

function nodeProblem(e: JsonRpcError["error"] | undefined): boolean {
  if (!e) return false;
  const msg = String(e.message ?? "");
  if (CALL_ERROR.test(msg)) return false;
  return NODE_CODES.has(Number(e.code)) || NODE_ERROR.test(msg);
}

export class FailoverProvider extends JsonRpcProvider {
  readonly #endpoints: Endpoint[];

  constructor(urls: string[], chainId: number, options: JsonRpcApiProviderOptions = {}) {
    if (!urls.length) throw new Error("no RPC endpoints configured");
    super(urls[0], chainId, options);
    this.#endpoints = urls.map((url) => ({ url, label: endpointLabel(url), benchedUntil: 0, strikes: 0, calls: 0, failures: 0 }));
  }

  /** Which endpoints exist, which one is serving, and how many calls each has taken; safe to log or serve. */
  stats() {
    const now = Date.now();
    const serving = this.#endpoints.find((e) => e.benchedUntil <= now)?.label ?? this.#endpoints[0]!.label;
    return {
      serving,
      endpoints: this.#endpoints.map((e) => ({ host: e.label, calls: e.calls, failures: e.failures, benchedForSec: Math.max(0, Math.round((e.benchedUntil - now) / 1000)) })),
    };
  }

  #order(): Endpoint[] {
    const now = Date.now();
    const up = this.#endpoints.filter((e) => e.benchedUntil <= now);
    // All benched: try them anyway, soonest back first, rather than fail without asking.
    return up.length ? up : [...this.#endpoints].sort((a, b) => a.benchedUntil - b.benchedUntil);
  }

  #bench(e: Endpoint, why: string) {
    e.failures++;
    e.strikes = Math.min(e.strikes + 1, 10);
    e.benchedUntil = Date.now() + Math.min(BENCH_MS * 2 ** (e.strikes - 1), MAX_BENCH_MS);
    console.warn(`rpc: ${e.label} benched ${Math.round((e.benchedUntil - Date.now()) / 1000)}s (${why.slice(0, 120)})`);
  }

  override async _send(payload: JsonRpcPayload | JsonRpcPayload[]): Promise<JsonRpcResult[]> {
    const body = JSON.stringify(payload);
    const sends = (Array.isArray(payload) ? payload : [payload]).filter((p) => p.method === "eth_sendRawTransaction");
    let last: unknown = null;
    for (const e of this.#order()) {
      e.calls++;
      try {
        const req = new FetchRequest(e.url);
        req.body = body;
        req.setHeader("content-type", "application/json");
        req.timeout = TIMEOUT_MS;
        // No waiting out a rate limit on the same node: the next endpoint answers instead.
        req.setThrottleParams({ maxAttempts: 1 });
        const res = await req.send();
        if (res.statusCode === 429 || res.statusCode >= 500 || res.statusCode === 401 || res.statusCode === 403) {
          this.#bench(e, `HTTP ${res.statusCode}`);
          last = new Error(`RPC ${e.label}: HTTP ${res.statusCode}`);
          continue;
        }
        res.assertOk();
        const json = res.bodyJson as Reply | Reply[];
        const replies = Array.isArray(json) ? json : [json];
        const bad = replies.find((r) => "error" in r && nodeProblem(r.error));
        if (bad && "error" in bad) {
          this.#bench(e, String(bad.error.message ?? bad.error.code));
          last = new Error(`RPC ${e.label}: ${bad.error.message}`);
          continue;
        }
        e.strikes = 0;
        // A send that reached an earlier node before it failed comes back "already known" here: that is a success.
        // Errors stay in the array as JSON-RPC errors; ethers reads them per id (its own _send has the same cast).
        return replies.map((r) => {
          const s = sends.find((p) => p.id === r.id);
          return s && "error" in r && /already known|known transaction/i.test(String(r.error.message))
            ? { id: r.id, result: keccak256(String((s.params as unknown[])[0])) }
            : r;
        }) as JsonRpcResult[];
      } catch (err) {
        this.#bench(e, err instanceof Error ? err.message : String(err));
        last = err;
      }
    }
    throw last instanceof Error ? last : new Error("all RPC endpoints failed");
  }
}
