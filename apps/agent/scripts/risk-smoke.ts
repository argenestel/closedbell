/**
 * One risk tick against the live testnet vault: marks the book, snapshots P&L, publishes any
 * per-symbol state change to HCS, and rebalances through the issuer window only if the exchange
 * is open and a symbol has drifted beyond ±35% of target. Safe to re-run: unchanged states are
 * not republished, a lock file prevents concurrent ticks, and nothing trades while closed.
 *
 *   cd apps/agent && npx tsx scripts/risk-smoke.ts
 */
import { env, networkConfig } from "../src/config.js";
import { runRiskTick } from "../src/dealer/risk.js";
import { SYMBOLS } from "../src/market/reference.js";

const usd = (x: number) => `${x <= -0.005 ? "-" : ""}$${Math.abs(x).toFixed(2)}`;

async function main() {
  const cfg = networkConfig();
  if (env.HEDERA_NETWORK !== "testnet" || cfg?.network !== "testnet") throw new Error("risk smoke is testnet only");
  console.log(`vault ${cfg.vault} on testnet, HCS topic ${cfg.hcsTopic}`);

  const r = await runRiskTick();
  const { book } = r;
  console.log(`\nbook (${book.source}) at ${r.at}`);
  console.log(`  value ${usd(r.bookValueUsd)}  cash ${usd(book.cashUsd)}  daily P&L ${usd(book.dailyPnlUsd)}  loss limit ${usd(book.dailyLossLimitUsd)}`);
  const target = r.bookValueUsd / (2 * SYMBOLS.length);
  for (const s of r.symbols) {
    const tokens = book.tokens[s.symbol] ?? 0;
    console.log(`  ${s.symbol.padEnd(6)} ${tokens.toFixed(6).padStart(12)} tok  ${s.mode.padEnd(8)} blocked=[${s.blockedSides.join(",")}]  ${s.reason}`);
  }
  console.log(`  target per symbol ${usd(target)}`);

  console.log(`\nrebalances: ${r.rebalances.length ? "" : "none"}`);
  for (const x of r.rebalances) {
    console.log(`  ${x.side} ${x.tokens} ${x.symbol} for ${usd(x.cashUsd)} (fee ${usd(x.feeUsd)}) ${x.hashscan}`);
  }
  for (const e of r.errors) console.log(`  error${e.symbol ? ` ${e.symbol}` : ""}: ${e.reason}`);

  const p = r.pnl;
  console.log(`\nP&L since ${p.since}`);
  console.log(`  book ${usd(p.bookValueUsd)}  spread ${usd(p.spreadEarnedUsd)}  inventory ${usd(p.inventoryPnlUsd)}  costs $${p.costsUsd.toFixed(6)}  net ${usd(p.netPnlUsd)}  daily ${usd(p.dailyPnlUsd)}  LP flows ${usd(p.flowsUsd)}`);
  console.log(`  fills recorded ${p.fills.length}, snapshots ${p.snapshots.length}`);
  const last = p.snapshots.at(-1);
  if (last) console.log(`  last snapshot ${last.at}: inventory ${usd(last.inventoryPnlUsd)} spread ${usd(last.spreadUsd)} flows ${usd(last.flowsUsd)}`);
}

main().then(() => process.exit(0), (err) => {
  console.error(`risk smoke failed: ${err instanceof Error ? err.message : "unknown error"}`);
  process.exit(1);
});
