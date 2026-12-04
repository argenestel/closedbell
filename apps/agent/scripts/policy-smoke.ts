import { decideByPolicy } from "../src/desk/policy.js";
import { Mandate, type MarketView } from "../src/desk/types.js";

const m = Mandate.parse({ customer: "0.0.1234", symbol: "AAPL", side: "buy", notionalUsd: 100, maxPremiumBps: 100 });
const base: MarketView = {
  symbol: "AAPL", now: "2026-12-05T15:00:00Z", cashOpen: false, referenceFresh: false,
  referencePrice: 354, referenceAgeSec: 150000, referenceSource: "pyth", previousClose: 358.54,
  sharesPerToken: 1, nextCashOpen: "2026-12-07T14:30:00Z", pendingCorporateAction: null,
  depth: [{ fraction: 0.25, avgPriceUsd: 339.8 }, { fraction: 0.5, avgPriceUsd: 340.5 }, { fraction: 1, avgPriceUsd: 342 }],
};
const show = (label: string, v: MarketView) => {
  const d = decideByPolicy(m, v, 50);
  console.log(`\n== ${label}: ${d.chosen.kind} (${Math.round(d.chosen.fraction * 100)}%) — ${d.rationale}`);
  for (const c of d.considered) console.log(`   ${c.allowed ? "✓" : "✗"} ${c.kind.padEnd(13)} ${c.reason}`);
};
show("Saturday 4% 'discount'", base);
show("Monday open, thin pool", { ...base, now: "2026-12-07T14:31:00Z", cashOpen: true, referenceFresh: true, referenceAgeSec: 3, referencePrice: 341,
  depth: [{ fraction: 0.25, avgPriceUsd: 342.5 }, { fraction: 0.5, avgPriceUsd: 345.9 }, { fraction: 1, avgPriceUsd: 351 }] });
show("4-for-1 split looks like a crash", { ...base, now: "2026-12-08T15:00:00Z", cashOpen: true, referenceFresh: true, referenceAgeSec: 2, referencePrice: 88.6, previousClose: 354 });
show("open but stale fallback", { ...base, now: "2026-12-08T15:00:00Z", cashOpen: true, referenceFresh: false, referenceAgeSec: 900, referenceSource: "yahoo-unofficial" });
