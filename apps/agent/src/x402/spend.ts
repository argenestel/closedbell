/**
 * The desk's own x402 spending: a paying fetch for the vault account, capped per payment and per
 * UTC day, with every settled payment recorded as a "data" cost in the books.
 */
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { deskAccountId, deskKey } from "../config.js";
import { recordPnlCost } from "../dealer/pnl.js";
import { HBAR_ASSET, TINYBARS, X402_NETWORK, x402Settings } from "./config.js";

const parse = (raw: string) => {
  const k = raw.trim();
  return k.startsWith("30") && k.length > 70 ? PrivateKey.fromStringDer(k) : PrivateKey.fromStringECDSA(k);
};

export interface Spend { at: string; url: string; tinybars: string; txId: string | null; ok: boolean; reason?: string }
const spends: Spend[] = [];
const today = () => new Date().toISOString().slice(0, 10);
export const spentToday = () =>
  spends.filter((s) => s.ok && s.at.startsWith(today())).reduce((a, s) => a + BigInt(s.tinybars), 0n);
export const recentSpends = () => spends.slice(-20).reverse();

let paying: typeof fetch | null = null;
function payingFetch(): typeof fetch | null {
  if (paying) return paying;
  const account = deskAccountId();
  const key = deskKey();
  if (!account || !key) return null;
  const { maxPerPaymentTinybars } = x402Settings();
  const signer = createClientHederaSigner(account, parse(key), { network: X402_NETWORK });
  const client = x402Client.fromConfig({
    schemes: [{ network: X402_NETWORK, client: new ExactHederaScheme(signer) }],
    spendControls: { allowedAssets: [{ network: X402_NETWORK, asset: HBAR_ASSET, maxAmountPerPayment: maxPerPaymentTinybars.toString() }] },
  });
  paying = wrapFetchWithPayment(fetch, client);
  return paying;
}

/**
 * Buys one response from an x402 resource. Refuses before paying when the daily budget would be
 * exceeded; the per-payment cap is enforced by the x402 client itself.
 */
export async function buy(url: string, usdPerHbar: number): Promise<{ ok: true; body: unknown; txId: string | null } | { ok: false; reason: string }> {
  const { maxPerPaymentTinybars, maxDailyTinybars } = x402Settings();
  if (spentToday() + maxPerPaymentTinybars > maxDailyTinybars) return { ok: false, reason: "daily x402 budget reached" };
  const pay = payingFetch();
  if (!pay) return { ok: false, reason: "desk account not configured" };
  const at = new Date().toISOString();
  try {
    const res = await pay(url, { signal: AbortSignal.timeout(30_000) });
    const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
    const settle = header ? decodePaymentResponseHeader(header) : null;
    if (!res.ok) {
      spends.push({ at, url, tinybars: "0", txId: null, ok: false, reason: `seller answered ${res.status}` });
      return { ok: false, reason: `seller answered ${res.status}` };
    }
    const tinybars = settle?.amount ?? (await requiredAmount(url)) ?? "0";
    const txId = settle?.transaction ?? null;
    spends.push({ at, url, tinybars, txId, ok: true });
    if (txId && Number(tinybars) > 0) recordPnlCost(`x402:${txId}`, "data", (Number(tinybars) / TINYBARS) * usdPerHbar);
    return { ok: true, body: await res.json(), txId };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    spends.push({ at, url, tinybars: "0", txId: null, ok: false, reason });
    return { ok: false, reason };
  }
}

/** The amount the seller asks, read from its unpaid 402 answer (used when the settle header omits it). */
async function requiredAmount(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (r.status !== 402) return null;
    const header = r.headers.get("payment-required");
    const body = header ? JSON.parse(Buffer.from(header, "base64").toString("utf8")) : await r.json();
    const accept = (body?.accepts ?? []).find((a: { network?: string; asset?: string }) => a.network === X402_NETWORK && a.asset === HBAR_ASSET);
    return accept?.amount ?? null;
  } catch {
    return null;
  }
}
