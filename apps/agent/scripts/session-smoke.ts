import { sessionReport } from "../src/market/clocks.js";
for (const s of ["AAPL", "NVDA"] as const) {
  const r = await sessionReport(s);
  console.log(`\n${s} @ ${r.reference.price} (${r.reference.source}, age ${r.reference.ageSec}s) cashOpen=${r.cashOpen} fresh=${r.referenceFresh} next=${JSON.stringify(r.nextCashChange)}`);
  for (const c of r.clocks) console.log(`  ${c.name.padEnd(20)} ${c.state.padEnd(9)} ${c.detail}`);
}
// Weekend check: Saturday 2026-12-05 15:00 UTC
const sat = await sessionReport("AAPL", true, new Date("2026-12-05T15:00:00Z"));
console.log(`\nSat 2026-12-05 15:00Z cashOpen=${sat.cashOpen} next=${JSON.stringify(sat.nextCashChange)}`);
const fri = await sessionReport("AAPL", true, new Date("2026-11-27T17:30:00Z"));
console.log(`Fri 2026-11-27 12:30 ET (half day) cashOpen=${fri.cashOpen} halfDay=${fri.halfDay} next=${JSON.stringify(fri.nextCashChange)}`);
