/**
 * The desk's own x402 spending: a paying fetch signed by the operator's key, capped per payment and per UTC
 * day, with every settled payment recorded as a "data" cost in the books.
 */
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { toClientEvmSigner } from "@x402/evm";
import { operator } from "../base/chain.js";
import { recordPnlCost } from "../dealer/pnl.js";
import { USDC, USDC_UNITS, X402_NETWORK, x402Settings } from "./config.js";

import { addSpend, spentToday } from "./log.js";
export { recentSpends, spentToday } from "./log.js";

let paying: typeof fetch | null = null;
function payingFetch(): typeof fetch | null {
  if (paying) return paying;
  const w = operator();
  if (!w) return null;
  const { maxPerPaymentUnits } = x402Settings();
  const signer = toClientEvmSigner({
    address: w.address as `0x${string}`,
    signTypedData: async ({ domain, types, message }) => {
      const t = { ...(types as Record<string, { name: string; type: string }[]>) };
      delete t.EIP712Domain;
      return (await w.signTypedData(domain as never, t, message)) as `0x${string}`;
    },
  });
  const client = x402Client.fromConfig({
    schemes: [{ network: X402_NETWORK, client: new ExactEvmScheme(signer) }],
    spendControls: { allowedAssets: [{ network: X402_NETWORK, asset: USDC, maxAmountPerPayment: maxPerPaymentUnits.toString() }] },
  });
  paying = wrapFetchWithPayment(fetch, client);
  return paying;
}

/**
 * Buys one response from an x402 resource. Refuses before paying when the daily budget would be exceeded;
 * the per-payment cap is enforced by the x402 client itself.
 */
export async function buy(url: string): Promise<{ ok: true; body: unknown; txId: string | null } | { ok: false; reason: string }> {
  const { maxPerPaymentUnits, maxDailyUnits } = x402Settings();
  if (spentToday() + maxPerPaymentUnits > maxDailyUnits) return { ok: false, reason: "daily x402 budget reached" };
  const pay = payingFetch();
  if (!pay) return { ok: false, reason: "the desk's operator key is not configured" };
  const at = new Date().toISOString();
  try {
    const res = await pay(url, { signal: AbortSignal.timeout(30_000) });
    const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
    const settle = header ? decodePaymentResponseHeader(header) : null;
    if (!res.ok) {
      addSpend({ at, url, units: "0", txId: null, ok: false, reason: `seller answered ${res.status}` });
      return { ok: false, reason: `seller answered ${res.status}` };
    }
    const units = settle?.amount ?? "0";
    const txId = settle?.transaction ?? null;
    addSpend({ at, url, units, txId, ok: true });
    if (txId && Number(units) > 0) recordPnlCost(`x402:${txId}`, "data", Number(units) / USDC_UNITS);
    return { ok: true, body: await res.json(), txId };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    addSpend({ at, url, units: "0", txId: null, ok: false, reason });
    return { ok: false, reason };
  }
}
