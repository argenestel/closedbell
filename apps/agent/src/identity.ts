/**
 * The desk's agent identity: a Universal Agent ID (uaid:aid, the HCS-14 draft scheme, which is chain-neutral)
 * derived from its canonical agent data, whose native id is the desk contract's CAIP-10 address on Base, and a
 * profile the desk writes on-chain as a Note("profile", ...) and serves at /api/identity.
 *
 * HCS-14 (draft): id = base58(SHA-384(canonical JSON of {registry, name, version, protocol,
 * nativeId, skills})), keys sorted, strings trimmed, registry and protocol lower-cased, skills
 * sorted ascending. Routing parameters follow: uid, registry, proto, nativeId.
 */
import { createHash } from "node:crypto";
import { deskAccountId, env, networkConfig } from "./config.js";
import { CHAIN } from "./base/chain.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export interface AgentData { registry: string; name: string; version: string; protocol: string; nativeId: string; skills: number[] }

export function canonicalAgentJson(d: AgentData): string {
  for (const k of ["registry", "name", "version", "protocol", "nativeId"] as const) {
    if (!d[k]?.trim()) throw new Error(`HCS-14: ${k} is required`);
  }
  if (d.skills.some((s) => !Number.isInteger(s) || (s >= 40 && s < 100) || s < 0)) throw new Error("HCS-14: invalid skill id");
  const c = {
    name: d.name.trim(),
    nativeId: d.nativeId.trim(),
    protocol: d.protocol.trim().toLowerCase(),
    registry: d.registry.trim().toLowerCase(),
    skills: [...d.skills].sort((a, b) => a - b),
    version: d.version.trim(),
  };
  return JSON.stringify(c, Object.keys(c).sort());
}

export function uaidFor(d: AgentData, uid = "0"): string {
  const hash = base58(createHash("sha384").update(canonicalAgentJson(d), "utf8").digest());
  return `uaid:aid:${hash};uid=${uid};registry=${d.registry.trim().toLowerCase()};proto=${d.protocol.trim().toLowerCase()};nativeId=${d.nativeId.trim()}`;
}

export const AGENT_VERSION = "1.0.0";

export function deskAgentData(): AgentData | null {
  const account = deskAccountId();
  if (!account) return null;
  return { registry: "self", name: "ClosedBell", version: AGENT_VERSION, protocol: "mcp", nativeId: `eip155:${CHAIN.chainId}:${account}`, skills: [] };
}

/** The profile published to the identity topic and served at /api/identity. */
export function deskProfile(baseUrl?: string) {
  const data = deskAgentData();
  const cfg = networkConfig();
  if (!data) return null;
  return {
    version: "1.0",
    type: 1, // AI agent
    display_name: "ClosedBell",
    alias: "closedbell",
    bio: "AI dealer for tokenized US stocks on Base: firm two-sided quotes around the clock, one-transaction settlement, every decision on-chain.",
    uaid: uaidFor(data),
    nativeId: data.nativeId,
    account: deskAccountId(),
    operator: cfg?.operator ?? null,
    chain: { id: CHAIN.chainId, name: CHAIN.name, explorer: CHAIN.explorer },
    records: { contract: cfg?.vault ?? null, event: "Note(string kind, string data)", kinds: ["tape decisions", "ledger", "profile"] },
    endpoints: baseUrl
      ? { api: `${baseUrl}/api`, llms: `${baseUrl}/llms.txt`, signal: `${baseUrl}/api/x402/signal/{symbol}`, card: `${baseUrl}/.well-known/agent.json` }
      : undefined,
    services: [
      { name: "quote-and-fill", description: "Firm quotes and atomic fills in stock tokens against the LP vault", payment: "trade spread" },
      { name: "desk-signal", description: "Live bid/ask, fair value, staleness and AI event risk", payment: "x402, USDC on Base per call" },
    ],
  };
}
