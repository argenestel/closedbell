# ETHGlobal Agentic Markets — Brief

- Dates: 2026-12-03 → 2026-12-10, async / build-from-anywhere. $50k+ pool.
- Finalists (top 10): 250 USDC/person (solo, duo) or 1,000 USDC/person (3–5).
- Main chain: **Hedera**. Theme focus: **stocks on Hedera**.

## Hedera — $15,000

### 💰 Most Profitable Agent — $7,000 (4k / 2k / 1k)
Agent on Hedera that pays its own way: earns from real counterparties, pays for its own inference/data/compute, keeps running without top-ups. Healthiest books wins.
Ideas: x402 service agent, subcontracting agent, HTS market-maker funded by spread, adaptive pricing/shutdown agent.

Requirements:
- Agent has its own Hedera account; receives ≥1 payment for work AND pays for ≥1 of its own inputs.
- Revenue + cost ledger for demo period, txs viewable on HashScan.
- Revenue from counterparties other than the builder.
- Public GitHub repo, README: setup, architecture, economic model.
- Demo video ≤ 5 min showing earning and spending.

Extra points: mainnet real revenue; earning from other teams' agents; ledger on HCS; discoverable via UCP/directory; on-chain identity (ERC-8004 / HCS-14).

### 🧠 Smartest DeFi Agent — $7,000 (4k / 2k / 1k)
AI agent that makes decisions on Hedera DeFi. Judged on smartness/usefulness, not profit.
Ideas: news trader on prediction market, liquidation guardian, smart DCA, limit-order manager on SaucerSwap, treasury agent proposing to multisig.

Requirements:
- Decides and executes ≥1 DeFi action (trade/order/deposit/repay/vote) on Hedera testnet or mainnet.
- Public repo, README: setup, architecture, how agent decides.
- Demo video ≤ 5 min showing decision + action.

Extra points: live data (oracles/news/onchain events); guardrails (spend limits, human approval); decision audit trail on HCS; multi-agent coordination/competition; pays for its own data via x402; ERC-8004 / HCS-14 identity.

### ♻️ Built on Hedera — $1,000 (Continuity track only, prior project). Not applicable.

## Other sponsors
- Uniswap Foundation $5,000 — details TBD.
- ENS $5,000 — details TBD; agent naming/identity/reputation via ENS (subnames for agents).
- Tachi $1,750 — EVM apps on Bitcoin Signet (likely skip).

## Resources
- Hedera Agent Kit: https://github.com/hashgraph/hedera-agent-kit-js
- Scaffold HBAR: https://docs.hedera.com/solutions/tools/scaffold-hbar
- Hedera Skills: https://github.com/hedera-dev/hedera-skills
- Blocky402 facilitator (x402 on Hedera): https://blocky402.com/
- Hedera code snippets: https://github.com/hedera-dev/hedera-code-snippets

## Stocks on Hedera context (Dec 2026, from news; verify)
- Robinhood-issued stock tokens (AAPL, NVDA, TSLA, SPY at launch) reachable in HashPack since ~Oct 2026, liquidity/routing via SODAX. Issued on Robinhood Chain; unclear whether they're native HTS tokens or routed positions. Backed 1:1, redemption planned.
- Hedera DeFi: SaucerSwap (DEX, Uniswap v2/v3-style), Bonzo Finance (lending), HCS for audit logs, HTS for native tokens, Supra/Pyth/Chainlink oracles on Hedera.
- Testnet likely has no real stock tokens → expect to mint mock HTS stock tokens priced by a real-price oracle/feed for the demo.
