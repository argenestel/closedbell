# Task: on-chain inventory, P&L ledger, risk loop (Codex B)

Read docs/build/brief.md first.

## You own (create/edit only these)
- apps/agent/src/dealer/desk.ts          (replace the simulated book with the live vault book)
- apps/agent/src/dealer/pnl.ts           (new)
- apps/agent/src/dealer/risk.ts          (new)
- apps/agent/src/dealer/issuer.ts        (new: testnet issuer mint/redeem window)
- apps/agent/src/dealer/*.test.ts for the files above (not quote.test.ts / fill.test.ts)
- apps/agent/scripts/risk-smoke.ts

## Build
1. **Live book** in desk.ts: `currentBook()` reads the vault with `balancesOf(networkConfig().vault)` → `{ source: "testnet", cashUsd, tokens: {SYM: n}, dailyPnlUsd, dailyLossLimitUsd }`. Keep the simulated book only as a fallback when no network config exists. Daily P&L and loss limit come from pnl.ts. Keep `liveQuote`, `issuedQuote`, `deskStatus` signatures stable (fill.ts depends on them). `deskStatus` should also return book value and mode per symbol.
2. **P&L ledger** (pnl.ts), persisted to apps/agent/data/pnl.json:
   - Subscribe to `bus` "fill". For each fill record spread captured = |price − fairValue| × tokens (the desk's edge at fill time).
   - Mark-to-market snapshots (every risk tick): book value = cbUSD + Σ tokens × live fair value. Inventory P&L = change in book value not explained by spread, deposits, or withdrawals (subscribe to "deposit"/"withdraw" too).
   - Costs: Hedera fees paid by the vault (read from mirror node transactions for the vault account, or estimate per tx type) and any recorded data/inference costs.
   - Expose `pnlSummary()` → { since, bookValueUsd, spreadEarnedUsd, inventoryPnlUsd, costsUsd, netPnlUsd, dailyPnlUsd, fills: last 50, snapshots: last 200 }.
3. **Risk loop** (risk.ts): `startRiskLoop({ intervalMs = 30_000 })`, idempotent, returns a stop function.
   Each tick: refresh book, snapshot P&L, compute per-symbol state (quoting / widened / paused + reason) and enforce:
   - daily loss stop (2% of book) → pause all quoting;
   - per-symbol inventory share > 40% → stop quoting the side that adds more;
   - pre-open: already handled in quote.ts, just surface it.
   - **Rebalance**: when the exchange is open and a symbol's token value drifts more than ±35% from its target (half the book split evenly), rebalance toward target through the testnet issuer window (issuer.ts) at fair value plus a small fee (e.g. 5 bps) — this models the real Robinhood/SODAX mint-redeem path. Never rebalance while the exchange is closed.
   - Publish a compact HCS message per state change and per rebalance (`publish("risk", ...)`, keep < 1KB).
   - Keep the last 100 risk events in memory: `riskEvents()`.
4. **Issuer window** (issuer.ts): `issuerSwap({ symbol, side: "mint"|"redeem", tokens })` — only when the exchange is open; one atomic TransferTransaction between issuer and vault at fair value (+fee), signed by both (issuerClient + vault key). Return tx id / HashScan link.
5. `scripts/risk-smoke.ts`: run one risk tick against the live testnet vault, print the book, per-symbol state, P&L summary, and (if the market is open and drift exceeds the band) the rebalance tx. Must be safe to re-run.
6. Tests for P&L math (spread vs inventory attribution, deposits not counted as profit), drift/rebalance decision, loss stop.

Report: files, test results, risk-smoke output, and exact wiring needed in server.ts (routes for `/api/dealer`, `/api/pnl`, `/api/risk/events`, and where to call `startRiskLoop`).
