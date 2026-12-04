# ClosedBell

A paid, session-aware execution desk for tokenized stocks on Hedera.

Stock tokens trade 24/7. The stock market doesn't. When the exchange is closed, a token that "looks 4% cheap" is usually being compared against a stale last close. ClosedBell is an agent that other agents hire to handle stock-token orders. It knows which of the four clocks are running, buys evidence only when that evidence could change its answer, and then **fills, partly fills, waits, or refuses**. Hard rails enforce every decision, which is signed, published to HCS, and accounted in two separate books.

Built for ETHGlobal Agentic Markets (Dec 3–10, 2026). Hedera tracks: Smartest DeFi Agent and Most Profitable Agent.

## How it works

1. **Hire.** A customer agent `POST`s a mandate to `/api/assess`. Without payment it gets `402` with instructions (pay X HBAR to the desk account). With `X-Payment-Tx`, the desk verifies the transfer on the mirror node. Self-payments and reused transactions are rejected.
2. **See.** The desk builds a market view across four clocks:
   - token transfer: HTS, always on
   - DEX execution: SaucerSwap
   - cash reference: US venue session, read from Pyth's published schedule, so holidays and half-days are handled
   - issuer mint/redeem
3. **Decide.** The rule policy enumerates every candidate (refuse, fill, partial fill, wait with a contingent plan, buy evidence) and checks each against the rails: premium cap, expiry, cash reserve, unit integrity. Claude Opus 5.5 picks among the *allowed* candidates and writes the public rationale. Payment never relaxes a rail.
4. **Evidence.** The value-of-information gate decides when to buy more data. If the reference is stale while the market is open, a live price could unlock a fill. If there's a split-like move, the corporate-action notice is needed to fix the units. The desk never buys data just to explain a refusal that a hard rule already forces.
5. **Record.** Each decision goes to the HCS topic and is signed with the desk key. The operating book holds only real, settled HBAR. Simulated fills on mock tokens live in a separate strategy book.

## Layout

- `apps/agent`: the desk. Contains the Hono API, decision engine (`src/desk`), market clocks (`src/market`), Hedera/HCS (`src/hedera`), books (`src/ledger`) and SaucerSwap V2 (`src/saucerswap`). The SaucerSwap module reads live mainnet pools, quotes via QuoterV2 with a local fallback, and has a guarded swap builder.
- `apps/web`: the public desk board. Shows the week strip of the four clocks, the decision tape, scenario runner, books and mainnet pools.
- `docs/`: hackathon brief, Codex and Grok brainstorms, the debate, and the decision record.

## Setup

```bash
pnpm install
pnpm --filter @closedbell/agent account:create   # generates the desk key + EVM alias (writes apps/agent/.env)
# fund the EVM alias with testnet HBAR (portal.hedera.com faucet), then:
pnpm --filter @closedbell/agent account:status   # records the 0.0.x account id
pnpm --filter @closedbell/agent setup:topic      # HCS decision tape
pnpm --filter @closedbell/agent setup:tokens     # mock mAAPL / mNVDA on testnet
pnpm dev:agent    # http://localhost:8787
pnpm dev:web      # http://localhost:5173
```

Optional keys go in `apps/agent/.env` (see `.env.example`): `PYTH_API_KEY` (otherwise an unofficial Yahoo feed is used, and labelled), `ANTHROPIC_API_KEY` (otherwise the rule policy decides alone).

## Checks

```bash
pnpm --filter @closedbell/agent typecheck
pnpm --filter @closedbell/agent test               # SaucerSwap unit tests
pnpm --filter @closedbell/agent saucerswap:smoke   # live mainnet pools + quote, read-only
```

## Safety notes

- Mainnet swaps are refused unless `ALLOW_MAINNET_EXECUTION=true`. The desk never broadcasts in tests.
- Mock stock tokens are testnet-only, clearly named, with no backing or redemption.
- Staged scenarios are labelled as replays on the tape and never touch the operating book.
