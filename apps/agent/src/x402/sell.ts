/**
 * The desk's paid service: GET /api/x402/signal/:symbol. Other agents pay per call in HBAR over
 * x402; the facilitator verifies and settles on Hedera, and each settled payment is booked as
 * service revenue. Listed in the facilitator's discovery directory (bazaar) so agents can find it.
 */
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { paymentMiddleware } from "@x402/hono";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import type { MiddlewareHandler } from "hono";
import { deskAccountId } from "../config.js";
import { recordPnlRevenue } from "../dealer/pnl.js";
import { SYMBOLS } from "../market/reference.js";
import { HBAR_ASSET, TINYBARS, X402_NETWORK, x402Settings } from "./config.js";
import { hbarUsd } from "./hbar.js";

export interface Sale { at: string; payer: string; tinybars: string; txId: string; resource: string }
const sales: Sale[] = [];
export const recentSales = () => sales.slice(-20).reverse();

export const SIGNAL_EXAMPLE = {
  symbol: "AAPL",
  at: "2026-12-04T02:30:00.000Z",
  session: { cashOpen: false, nextChange: { at: "2026-12-04T14:30:00.000Z", opens: true } },
  reference: { price: 346.85, ageSec: 18000, source: "pyth" },
  desk: { bid: 341.46, ask: 352.66, fairValue: 346.85, halfSpreadBps: 161, mode: "widened", inventoryTokens: 1.56 },
  analyst: { risk: "low", extraBps: 0, pause: false, reason: "No scheduled events before the open." },
};

/** Null when x402 can't run here (no facilitator for this network, or no desk account). */
export function signalPaywall(): MiddlewareHandler | null {
  const { facilitatorUrl, signalTinybars } = x402Settings();
  const payTo = deskAccountId();
  if (!facilitatorUrl || !payTo) return null;

  const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl }))
    .register(X402_NETWORK, new ExactHederaScheme())
    .registerExtension(bazaarResourceServerExtension)
    .onAfterSettle(async ({ result, requirements, paymentPayload }) => {
      if (!result.success) return;
      const tinybars = result.amount ?? requirements.amount;
      const resource = paymentPayload.resource?.url ?? "/api/x402/signal";
      const sale: Sale = { at: new Date().toISOString(), payer: result.payer ?? "unknown", tinybars, txId: result.transaction, resource };
      sales.push(sale);
      const price = await hbarUsd().catch(() => null);
      recordPnlRevenue({
        id: result.transaction, kind: "x402", usd: price ? (Number(tinybars) / TINYBARS) * price.usd : 0,
        amount: tinybars, asset: HBAR_ASSET, payer: sale.payer, resource,
      });
    });

  return paymentMiddleware(
    {
      "GET /api/x402/signal/:symbol": {
        accepts: { scheme: "exact", network: X402_NETWORK, payTo, price: { amount: signalTinybars.toString(), asset: HBAR_ASSET }, maxTimeoutSeconds: 120 },
        description: "ClosedBell desk signal: live two-sided quote, fair value, price staleness and AI event risk for a tokenized US stock",
        mimeType: "application/json",
        serviceName: "ClosedBell",
        tags: ["market-data", "stocks", "tokenized-stocks", "market-maker", "hedera"],
        extensions: declareDiscoveryExtension({
          pathParams: { symbol: "AAPL" },
          pathParamsSchema: { type: "object", properties: { symbol: { type: "string", enum: [...SYMBOLS] } }, required: ["symbol"] },
          output: { example: SIGNAL_EXAMPLE },
        }),
      },
    },
    server,
  );
}
