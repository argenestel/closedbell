/** Prints the desk's AAPL quotes across a trading week, with each spread component. */
import { quote, type MarketState } from "../src/dealer/quote.js";

const inv = { tokens: 0.6, cashUsd: 500, bookValueUsd: 1000, dailyPnlUsd: 0, dailyLossLimitUsd: 20 };
const base = { symbol: "AAPL", referencePrice: 354, sharesPerToken: 1, unitAnomaly: false };
const cases: [string, MarketState][] = [
  ["Wed 11:00 ET, open, fresh", { ...base, now: new Date("2026-12-02T16:00:00Z"), referenceTime: new Date("2026-12-02T15:59:59Z"), cashOpen: true, nextOpen: null }],
  ["Wed 21:00 ET, overnight", { ...base, now: new Date("2026-12-03T02:00:00Z"), referenceTime: new Date("2026-12-02T21:00:00Z"), cashOpen: false, nextOpen: new Date("2026-12-03T14:30:00Z") }],
  ["Sat 10:00 ET, weekend", { ...base, now: new Date("2026-12-05T15:00:00Z"), referenceTime: new Date("2026-12-04T21:00:00Z"), cashOpen: false, nextOpen: new Date("2026-12-07T14:30:00Z") }],
  ["Mon 09:00 ET, 30 min to open", { ...base, now: new Date("2026-12-07T14:00:00Z"), referenceTime: new Date("2026-12-04T21:00:00Z"), cashOpen: false, nextOpen: new Date("2026-12-07T14:30:00Z") }],
  ["Mon 09:27 ET, 3 min to open", { ...base, now: new Date("2026-12-07T14:27:00Z"), referenceTime: new Date("2026-12-04T21:00:00Z"), cashOpen: false, nextOpen: new Date("2026-12-07T14:30:00Z") }],
];

for (const [label, m] of cases) {
  const q = quote(m, inv, { side: "buy", sizeUsd: 100 });
  if (!q.ok) {
    console.log(label.padEnd(30), q.mode.toUpperCase(), "-", q.reasons.join("; "));
    continue;
  }
  const c = q.components;
  console.log(
    label.padEnd(30),
    `bid ${q.bid.toFixed(2)}  ask ${q.ask.toFixed(2)}  ±${(c.halfSpreadBps / 100).toFixed(2)}%`,
    `(base ${c.baseBps}, stale ${c.stalenessBps}, event ${c.eventBps}, size ${c.sizeBps}, skew ${c.skewBps} bps)`,
  );
}
