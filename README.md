# ClosedBell

An AI dealer that keeps tokenized-stock markets on Hedera open and honest around the clock.

Stock tokens trade 24/7; stock prices only update ~6.5 hours a weekday. Passive liquidity in a stock token loses money every time the market closes (the price goes stale and whoever learns the next open trades against it), which is why native Hedera liquidity for Robinhood stock tokens is close to zero (see `docs/strategy.md`). ClosedBell quotes firm two-sided prices, widens with staleness, pauses before the open, rebalances after, and settles every trade atomically on Hedera — so liquidity providers earn the spread instead of donating it.

## Live on Hedera testnet
| | id |
|---|---|
| Vault (dealer book, cbLP treasury) | `0.0.11684059` |
| Issuer / treasury (test mint & redeem window) | `0.0.8385085` |
| cbUSD (test dollar) | `0.0.11684063` |
| Stock tokens mAAPL · mNVDA · mTSLA · mSPY · mQQQ · mMSFT · mGOOGL · mAMZN | `0.0.11684064` – `0.0.11684071` |
| cbLP (vault share) | `0.0.11684072` |
| HCS decision tape | `0.0.11684073` |

All ids: `apps/agent/config/testnet.json`. Stock tokens are mocks priced from real markets; no backing, no redemption.

## How it works
1. **Quote** — `POST /api/quote` returns a signed, expiring price. Half-spread = desk edge + possible drift since the last real print (volatility × √time) + pre-open width + size impact; mid skews with inventory. Paused 5 min before the open, on split-like moves, at the 2% daily loss stop.
2. **Fill** — `POST /api/fill/prepare` builds one atomic TransferTransaction (taker pays, vault delivers, taker pays the fee) co-signed by the vault; the taker signs (HashPack via WalletConnect, or the SDK) and `POST /api/fill/submit` settles it. Byte-exact tamper checks, one fill per quote.
3. **Risk loop** — every 30s: marks the book to market, publishes state changes to HCS, enforces limits, and rebalances through the issuer mint/redeem window only while the exchange is open.
4. **Vault** — deposit cbUSD for cbLP shares at NAV; withdraw at NAV minus a 10 bps exit fee (cash, or pro-rata in kind).
5. **Books** — P&L split into spread earned, inventory gains/losses, and costs (Hedera fees from the mirror node). Deposits never count as profit.

## Layout
- `apps/agent` — Hono API: `src/dealer` (quote, fill, risk, pnl, issuer), `src/vault`, `src/market` (session clocks from Pyth schedules, reference prices), `src/saucerswap` (mainnet pool reads), `src/sdk/client.ts` (taker SDK for other agents).
- `apps/web` — the app: Trade, Vault, Activity, Pools, Books. Theme and component catalog in `docs/ui-components.json`.
- `docs/` — strategy, build briefs, research.

## Run
```bash
pnpm install
# repo-root .env: PRIVATE_KEY (funded testnet ECDSA key), PYTH_API_KEY (optional)
pnpm --filter @closedbell/agent setup:testnet   # idempotent: accounts, tokens, seed, HCS
pnpm --filter @closedbell/agent start          # API + risk loop on :8787
pnpm dev:web                                    # app on :5173
```
Optional: `VITE_WALLETCONNECT_PROJECT_ID` in `apps/web/.env` enables HashPack; without it the app trades through a labelled testnet demo agent.

## Checks
```bash
cd apps/agent
pnpm test            # 64 unit tests
pnpm e2e:fill        # live testnet: taker buys and sells against the vault
pnpm e2e:vault       # live testnet: deposit then withdraw
pnpm risk:smoke      # one risk tick against the live vault
```

## Notes
- Stock prices use Pyth when the key is entitled to US equities; otherwise an unofficial Yahoo feed (labelled).
- Mainnet execution is refused unless `ALLOW_MAINNET_EXECUTION=true`.
- Run vault settlements from a single process (they're serialised in-process).
