/**
 * HBAR-USD for valuing HBAR income and fees. The desk buys a market price over x402 (from another
 * agent's oracle) at most every X402_ORACLE_REFRESH_MIN minutes, and falls back to the network's
 * own exchange rate from the mirror node when the purchase is off or fails.
 */
import { env } from "../config.js";
import { MIRROR } from "../hedera/client.js";
import { x402Settings } from "./config.js";
import { buy } from "./spend.js";

export interface HbarPrice { usd: number; source: "x402-oracle" | "network-rate"; at: string; txId?: string | null; detail?: string }

let cached: HbarPrice | null = null;

export async function networkHbarUsd(): Promise<number | null> {
  try {
    const r = await fetch(`${MIRROR[env.HEDERA_NETWORK]}/api/v1/network/exchangerate`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } };
    const v = j.current_rate.cent_equivalent / j.current_rate.hbar_equivalent / 100;
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function lastHbarPrice() {
  return cached;
}

export async function hbarUsd(now = Date.now()): Promise<HbarPrice | null> {
  const { hbarOracleUrl, oracleRefreshMin } = x402Settings();
  if (cached && now - Date.parse(cached.at) < oracleRefreshMin * 60_000) return cached;
  const network = await networkHbarUsd();
  if (hbarOracleUrl !== "off" && network) {
    const res = await buy(hbarOracleUrl, network);
    const price = res.ok ? Number((res.body as { price?: unknown })?.price) : NaN;
    // Sanity band: a market price more than 50% away from the network rate is ignored.
    if (res.ok && price > 0 && Math.abs(price / network - 1) < 0.5) {
      cached = { usd: price, source: "x402-oracle", at: new Date(now).toISOString(), txId: res.txId };
      return cached;
    }
    cached = { usd: network, source: "network-rate", at: new Date(now).toISOString(), detail: res.ok ? "oracle price out of band" : res.reason };
    return cached;
  }
  if (network) cached = { usd: network, source: "network-rate", at: new Date(now).toISOString() };
  return cached;
}
