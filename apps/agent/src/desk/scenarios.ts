/**
 * Staged scenarios for the demo. Each is labelled as a replay on the tape so nobody mistakes
 * it for live market data. Prices are anchored to real AAPL levels from the build week.
 */
import type { Mandate, MarketView } from "./types.js";

export const SCENARIOS = {
  "saturday-discount": {
    title: "Saturday: AAPL token looks 4% cheap",
    view: (): MarketView => ({
      symbol: "AAPL",
      now: "2026-12-05T15:00:00Z",
      cashOpen: false,
      referenceFresh: false,
      referencePrice: 354,
      referenceAgeSec: 151_200,
      referenceSource: "pyth (last close)",
      previousClose: 358.54,
      sharesPerToken: 1,
      nextCashOpen: "2026-12-07T14:30:00Z",
      pendingCorporateAction: null,
      depth: [
        { fraction: 0.25, avgPriceUsd: 339.6 },
        { fraction: 0.5, avgPriceUsd: 340.2 },
        { fraction: 0.75, avgPriceUsd: 340.9 },
        { fraction: 1, avgPriceUsd: 341.7 },
      ],
      replay: "saturday-discount",
    }),
  },
  "monday-open": {
    title: "Monday open: discount was stale, pool is thin",
    view: (): MarketView => ({
      symbol: "AAPL",
      now: "2026-12-07T14:31:00Z",
      cashOpen: true,
      referenceFresh: true,
      referencePrice: 341.2,
      referenceAgeSec: 2,
      referenceSource: "pyth",
      previousClose: 354,
      sharesPerToken: 1,
      nextCashOpen: null,
      pendingCorporateAction: null,
      depth: [
        { fraction: 0.25, avgPriceUsd: 342.6 },
        { fraction: 0.5, avgPriceUsd: 345.9 },
        { fraction: 0.75, avgPriceUsd: 348.4 },
        { fraction: 1, avgPriceUsd: 351.0 },
      ],
      replay: "monday-open",
    }),
  },
  "split-crash": {
    title: "4-for-1 split looks like a 75% crash",
    view: (): MarketView => ({
      symbol: "NVDA",
      now: "2026-12-08T15:00:00Z",
      cashOpen: true,
      referenceFresh: true,
      referencePrice: 38.2,
      referenceAgeSec: 1,
      referenceSource: "pyth",
      previousClose: 152.55,
      sharesPerToken: 1,
      nextCashOpen: null,
      pendingCorporateAction: { kind: "split", ratio: 4, effective: "2026-12-08T00:00:00Z", source: "staged issuer notice" },
      depth: [
        { fraction: 0.25, avgPriceUsd: 152.9 },
        { fraction: 0.5, avgPriceUsd: 153.3 },
        { fraction: 0.75, avgPriceUsd: 153.8 },
        { fraction: 1, avgPriceUsd: 154.4 },
      ],
      replay: "split-crash",
    }),
  },
} as const;

export type ScenarioId = keyof typeof SCENARIOS;

export function scenarioMandate(id: ScenarioId, customer = "demo-replay"): Mandate {
  const symbol = SCENARIOS[id].view().symbol;
  return {
    id: `r_${id}_${Date.now().toString(36)}`,
    customer,
    symbol,
    side: "buy",
    notionalUsd: 100,
    maxPremiumBps: 100,
    evidenceBudgetHbar: 1,
  };
}
