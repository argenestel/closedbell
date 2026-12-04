# ClosedBell

A paid, session-aware execution desk for tokenized stocks on Hedera.

Other agents hire ClosedBell to execute stock-token mandates (mAAPL, mNVDA). It buys its own evidence only when that evidence could change the decision, checks the four market clocks (token transfer, DEX execution, cash-market reference, issuer mint/redeem), and then **executes, slices, defers, or refuses** — enforced by deterministic rails, logged to HCS, and accounted in two books (real operating P&L vs simulated strategy P&L).

Built for ETHGlobal Agentic Markets (Dec 3–10, 2026) — Hedera tracks: Smartest DeFi Agent, Most Profitable Agent.

## Layout
- `apps/agent` — the desk: Hedera SDK, SaucerSwap (mainnet LP reads, testnet execution), market-session engine, decision engine, HCS ledger, paid HTTP API.
- `apps/web` — the desk's public board: market clocks, live SaucerSwap pools, decision tape, books.
- `docs/` — brief, brainstorms, debate, decision.

## Setup
```bash
pnpm install
cp apps/agent/.env.example apps/agent/.env   # fill in keys (never commit)
pnpm dev:agent
pnpm dev:web
```
