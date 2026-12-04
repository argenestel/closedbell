# ClosedBell strategy (2026-12-01)

## One line
An AI dealer that keeps tokenized-stock markets on Hedera open and honest around the clock: it quotes, fills, and manages its own risk, so liquidity providers stop getting picked off when the stock market is closed.

## The real problem (measured on Hedera mainnet, 2026-12-01)
- ~50 Robinhood stock tokens exist on Hedera (SODAX spoke treasury `0.0.10495816`), e.g. NVDA `0.0.10839711`, AAPL `0.0.10840033`, TSLA `0.0.10840034`, SPY `0.0.10840039`.
- Supply is small (NVDA 222, AAPL 154, TSLA 138, SPY 65 tokens), mostly held by SODAX; NVDA has 39 holders.
- The only Hedera DEX pool for any stock token is HBAR/NVDA (SaucerSwap V1 `0.0.10908275`): ~$28 of liquidity, priced ~10% below the real stock, 59 txs since October.
- Trading in HashPack routes cross-chain via SODAX to Robinhood Chain; there is no honest native Hedera liquidity.

**Why liquidity is thin:** passive liquidity in a stock token loses money. Every close the pool price goes stale; whoever learns the next open trades against it (adverse selection). Nobody rational provides it.

## The offering that bootstraps liquidity
1. **Liquidity providers** deposit USDC or stock tokens. The agent quotes around the live reference price, widens or pulls before risky closes and opens, rebalances after, and earns spread instead of donating it to arbitrageurs.
2. **Takers (agents, wallets, people)** get firm 24/7 quotes with Hedera-native 3-second, sub-cent fills, priced honestly for session and staleness.
3. **Existing pools** get re-priced toward fair value by the agent.

Flywheel: LP capital → tighter quotes → more flow → more spread for LPs.

## How it makes money
Spread captured on fills, minus inventory losses from price moves, minus costs (data, inference, Hedera fees). Later: a performance fee on LP vault returns. Books always split: spread earned / inventory P&L / costs.

## Two tracks, one codebase
| | Hackathon (Dec 3–10) | Real path |
|---|---|---|
| Network | Hedera testnet, mock mAAPL/mNVDA, seeded SaucerSwap testnet pool | Hedera mainnet, real Robinhood tokens, small capital |
| Counterparties | Other teams' agents via the free skill + RFQ API | HashPack/SODAX users, agents, the NVDA pool |
| Proof | Spread P&L on HashScan, HCS decision log, Saturday/Monday clips | Real P&L, LP deposits, pool brought to fair value |

## Build order
1. Quote engine: fair value + session/staleness spread + inventory skew + size impact + limits (offline, testable).
2. Fill: atomic HTS swap of taker funds for desk inventory against a signed, expiring quote.
3. Risk loop: pull/widen before opens and events, rebalance via SaucerSwap, mark to market, daily loss stop. Claude decides within rails.
4. Inventory + LP accounting (vault shares later).
5. Free Hedera skill / client: `getQuote` → `fill`.
6. UI: live two-sided quotes, spread meter, LP view, P&L split.

## Guardrails
- Claude (the assistant building this) writes and tests code; it does not place trades or move funds. Live trading is run by the owner.
- Mainnet execution stays off unless `ALLOW_MAINNET_EXECUTION=true`.
- Check jurisdiction: Robinhood tokens are reportedly not offered to US persons; market-making in tokenized securities may be regulated.
