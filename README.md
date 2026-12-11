# OffStock

An AI dealer that keeps tokenized US stocks trading on Base when the exchange is closed.

Tokenized stocks live on-chain around the clock, but the stocks themselves don't trade around the clock. Since Dec 6, 2026 Nasdaq trades 23 hours a day on weekdays (Sunday 9 PM to Friday 8 PM New York time, with a one-hour pause each evening), yet nothing trades from Friday 8 PM to Sunday 9 PM or on holidays. An automated pool can't follow a stock that isn't trading: every reopen lets the first trader take the difference from whoever provided liquidity, so nobody provides it.

OffStock is the dealer for those hours: firm two-sided prices that widen with the time since the last real price, a pause before the open, an AI panel that reads the news, a position agent that decides how much stock to carry through each closure, and settlement in one transaction on Base, so the side providing liquidity earns the spread instead of losing it. Traders only sign: the desk pays the gas.

## Live on Base Sepolia

![The landing page: the stall at night beside the closed exchange, a live quote and the price tape](docs/media/01-landing.png)

![Trading mGOOGL during the overnight session](docs/media/02-trade-GOOGL.png)

App and API: https://offstock.space (web app on Vercel; the desk agent runs on an always-on host and Vercel forwards `/api` to it). Agent card at `/.well-known/agent.json`, plain-text guide at `/llms.txt`.

| | Base Sepolia (chain 84532) |
|---|---|
| ClosedBellDesk: vault, cbLP share token, fills, deposits, withdrawals, issuer window, escrow for orders at the open, decision log | [`0xc32DbFa869Eb6B9490362B52e583c06A43aCAaF4`](https://sepolia.basescan.org/address/0xc32DbFa869Eb6B9490362B52e583c06A43aCAaF4) |
| ClosedBellMarks: on-chain stock marks for other contracts | [`0xD1421988ea836aE2800Ba7dc5d04Ed9eD898f3B7`](https://sepolia.basescan.org/address/0xD1421988ea836aE2800Ba7dc5d04Ed9eD898f3B7) |
| cbUSD (test dollar, 6 decimals) | [`0xC19dBbd1C4372f2E67753411607e0934403b9B30`](https://sepolia.basescan.org/token/0xC19dBbd1C4372f2E67753411607e0934403b9B30) |
| mAAPL · mNVDA · mTSLA · mSPY · mQQQ · mMSFT · mGOOGL · mAMZN (8 decimals) | see `apps/agent/config/base-sepolia.json` |
| Desk agent's wallet (operator: signs settlements, pays gas) | [`0xF1c7b172Ae9920C1187DEC693708198422611805`](https://sepolia.basescan.org/address/0xF1c7b172Ae9920C1187DEC693708198422611805) |

All tokens are ERC-20 with EIP-2612 permit. Contract sources are verified (Blockscout and Sourcify). The stock tokens are test assets priced from live markets, with no backing and no redemption.

Test traders: `0x0544…9E02`, `0x9D09…3afF`, `0x41c1…5131` and `0x3392…016D` are wallets the team runs (listed under `bots` in the network config). They trade against the desk through the public SDK every 20 to 60 minutes so the books see steady flow between outside users, and the app labels each trade "(bot)". Each also deposits into the vault through the same permit flow as the app, so part of the vault's cbLP is held by the team. Every other address is an outside user.

## History

Groundwork started on Dec 1 and 2: the pricing engine, a first testnet setup and a first web app. It ran as ClosedBell on Hedera testnet through ETHGlobal Agentic Markets. On Dec 8 it moved to Base: new contracts (`ClosedBellDesk`, `CBToken`, `ClosedBellMarks`) deployed to Base Sepolia that day, the desk, test traders and app switched over, and the Hedera code was removed. The pricing, AI panel, position agent, risk loop, report card and books carried over unchanged. The same day it was renamed OffStock (offstock.space); the deployed contracts keep their ClosedBell names (`ClosedBellDesk`, `ClosedBellMarks`, the token name "ClosedBell Dollar"), since renaming them means redeploying. The git history has the details.

New here? `docs/try-it.md` walks through a first trade and deposit in about two minutes.

## How it works
1. **Quote** — `POST /api/quote` returns a signed, expiring price. Half-spread = desk edge + possible drift since the last real print (volatility × √time) + pre-open width + size impact; the mid leans up as buyers near the stock's limit, so the vault's exposure pulls back toward zero. Paused 5 min before the open, on split-like moves, at the 2% daily loss stop.
2. **Fill** — the taker signs an EIP-2612 permit for exactly what the trade takes (the quote's cbUSD for a buy, the stock units for a sell), and the desk calls `ClosedBellDesk.fill`, which pulls the taker's side under that permit and pays out the vault's side in one transaction. Stock tokens are created on demand: if a buy needs more than the vault holds (tokens sold back earlier are reused first), the desk creates the shortfall in the vault just before the fill, so a stock never sells out. The vault owes every token outside it at the stock's price; its value is cash minus what holders own. One fill per quote id, enforced by the contract; amounts are integer units rounded in the vault's favour; the desk pays the gas. From a browser wallet: sign in with a free signature, sign the permit, `POST /api/wallet/trade`. From an agent: `POST /api/quote`, then `POST /api/fill` with the permit, or `OffStockClient.trade` in `apps/agent/src/sdk/client.ts`, which builds the permit from pinned addresses.
3. **AI panel** — every 30 min three LLMs (DeepSeek V4.1 Flash, Qwen 4 Max and GLM 5.3 on the Alibaba token plan; Grok 4.6 on xAI joins when `XAI_API_KEY` is set; any OpenAI-compatible endpoint) read the same upcoming earnings (Nasdaq) and fresh headlines (Google News), and each rates event risk per stock. The desk acts on the highest rating at least half of the models that answered back (with two answers the more cautious, with three the middle), the median extra width of those models, and a pause only if half ask for it, so no single model can move a price. Each model's call and reason is kept, shown per stock in Activity, and written on-chain with the decision. Code-enforced guardrails: it can only widen (capped per risk level) or pause (high risk only), and views expire on their own. `GET /api/analyst`.
4. **Position agent** — every 15 min an LLM (DeepSeek, falling back to the other panel models) sets how much of each stock the desk will sell: the most buyers may hold, as a share of the vault, 2% to 12.5%. A buy past the limit is refused until holders sell back or the limit rises. It reads the vault's size and cash, what buyers hold of each stock, price, hours to the next open, typical daily move, the panel's risk view, the last 24 hours of trading in that stock (outside users and the team's bots counted apart), how the last open played out, and the vault's P&L split into spread earned, gains and losses on what buyers hold, and costs. Code-enforced guardrails: at least 2% and at most 12.5% per stock and 60% across all; a high-risk or paused stock is capped at 3%; more than an even split only while the exchange is open and the panel sees little risk; past half the daily loss limit no target may go up; cuts apply at once, while a raise worth more than `POSITION_AUTO_USD` ($400) waits for an operator's approval, and raises stop at `POSITION_DAILY_USD` ($2,000) a day. Every target change and decision is written on-chain with the model's reason. `GET /api/agent`.
5. **Hours** — the desk counts a stock as open while its price feed has a live price: 4:00–20:00 New York on trading days with the Yahoo feed (`PRICE_HOURS=extended`). Overnight it quotes as on weekends, widened for the drift since the last price it saw. Trading days, holidays and early closes come from Pyth's published schedule; the exchange's own 23/5 hours are shown to users and the AI panel. `GET /api/market`.
6. **Risk loop** — every 30s: marks the book to market, writes state changes on-chain, and enforces limits. There is no inventory to restock: `ClosedBellDesk.issuerTrade` (the testnet issuer) is now used only to create tokens for buys. Until Dec 8 the vault held stock bought from the issuer and the risk loop restocked it; `scripts/migrate-positions.ts` switched the live vault over without changing its value.
7. **Vault** — deposit cbUSD for cbLP shares at NAV; withdraw at NAV minus a 10 bps exit fee (cash, or pro-rata in kind). Both use the same sign-a-permit flow (`POST /api/wallet/deposit`, `/api/wallet/withdraw`; agents can use `POST /api/vault/deposit`). NAV counts only what the contract holds outside escrow (`available()`). `GET /api/vault/earnings` gives fee yield, share price history, volume and stock exposure.
8. **Books** — P&L split into spread earned, x402 service revenue, gains and losses on what buyers hold, and costs (gas the desk pays, read from each receipt; data; inference; issuer fees). Deposits never count as profit.
9. **Paid signal (x402)** — `GET /api/x402/signal/:symbol` answers `402 Payment Required`; other agents pay $0.01 in USDC on Base Sepolia per call (x402 exact scheme, x402.org facilitator) and get the desk's live bid/ask, fair value, price staleness and AI event risk.
10. **Orders for the open** — while the exchange is closed, a trader can buy or sell at the next opening price instead of the after-hours quote. Placing the order moves the trader's cbUSD (or stock) into escrow inside the desk contract (`placeOrder`, never counted as vault value); at the first live price after the open, `settleOrder` delivers at the opening price ± 0.15% and refunds whatever isn't used, or `refundOrder` returns it all if the limit isn't met, the stock moved like a split, or no live price came within an hour. Cancel until 2 minutes before the open. `POST /api/wallet/open-orders`, `GET /api/open-orders`.
11. **Report card at every open** — while the exchange is closed the desk notes, per stock, what it carries into the open: last price, after-hours half-spread, drift band, the position agent's stance and the panel's rating. At the first live price it grades each one (did the spread cover the gap, how many bands it moved, what holding more or less than normal made or saved, whether the panel's rating fit the move), writes the card on-chain and feeds it back into the position agent's next prompt. `GET /api/report-card`.
12. **On-chain marks** — the desk writes each stock's price, an uncertainty band and whether the exchange is open to `ClosedBellMarks`, so other contracts can value stock tokens while the exchange is closed. The band is the same uncertainty the desk charges for in its spread. Contracts call `latestOf("NVDA")`, or `lowerBound("NVDA", 6 hours, 200)` for price minus two bands, which reverts on a stale or paused mark. A stock is rewritten when its price moves 0.5%, its band changes by a quarter, its status flips, or its heartbeat runs out (30 min open, 6 h closed). One signer, the desk, which also trades on these prices: it is the desk's mark, not a neutral oracle. `GET /api/oracle`.
13. **Decision log and ledger on-chain** — every decision is a `Note(kind, data)` event from the desk contract (or the fill itself), indexed by the desk with its transaction hash: `GET /api/tape`. Every hour the desk writes what it earned and spent in that period, with running totals, as a `Note("ledger", …)`: `GET /api/ledger`. The agent's id (`uaid:aid:…`, with native id `eip155:84532:<desk contract>`) is served at `/api/identity` and `/.well-known/agent.json`.

## Economic model
| | Source | Recorded as |
|---|---|---|
| Earns | Spread on every fill: the distance between the fill price and fair value at fill time, paid by takers | spread, per fill |
| Earns | x402 signal sales to other agents, $0.01 in USDC each | service revenue, per settlement |
| Spends | Gas for every settlement, deposit, note and mark the desk sends (traders pay none), from each receipt at the ETH price | cost, per transaction |
| Spends | LLM inference for the AI panel and the position agent | inference cost, per call |

What buyers hold is marked to market separately: it is risk the vault carries, not income. Deposits and withdrawals move the book but never count as profit. Self-payments are rejected. The Books page and `GET /api/pnl` show the split; the hourly on-chain ledger entries are the public copy.

## For agents
- `GET /llms.txt` — how to trade with the desk, in plain text.
- `GET /.well-known/agent.json` — agent card.
- SDK: `apps/agent/src/sdk/client.ts` (`OffStockClient`: `trade`, `quote`, `fill`, `deposit`). No ETH needed.
- On-chain marks: read `ClosedBellMarks` at `0xD1421988ea836aE2800Ba7dc5d04Ed9eD898f3B7` from any contract or `eth_call`; the ABI is in `apps/agent/src/base/abi/ClosedBellMarks.json`.
- MCP server (stdio): `OFFSTOCK_URL=https://<host> OFFSTOCK_PRIVATE_KEY=<key> pnpm --filter @closedbell/agent mcp` — tools `offstock_markets`, `offstock_quote`, `offstock_trade`, `offstock_vault`, `offstock_analyst`, `offstock_faucet`.
- Agent skill: `docs/agent-skill/SKILL.md`.

## Calibration
Closed-market spreads are fitted to 2 years of real close→open gaps: the gap beats the quoted half-spread at most 9.8% of the time for any symbol (was up to 46.6%). `pnpm --filter @closedbell/agent backtest:gaps`, details in `docs/calibration.md`.

## Layout
- `apps/agent` — Hono API: `src/dealer` (quote, fill, risk, pnl, issuer, position agent, report card), `src/vault`, `src/market` (session clocks from Pyth schedules, reference prices), `src/base` (chain access, the serialized sender, permits, on-chain notes), `src/sdk/client.ts` (taker SDK for other agents).
- `contracts` — `ClosedBellDesk.sol`, `CBToken.sol`, `ClosedBellMarks.sol` and their Foundry tests (`forge test`).
- `apps/web` — the app: landing, Trade, Earn, Activity, Books, How it works.
- `docs/` — strategy, build briefs, research.

## Run
```bash
pnpm install
(cd contracts && forge build)
# contracts/.env.base: DEPLOYER_PRIVATE_KEY (funded with Base Sepolia ETH), optional BASE_RPC_URLS and BASE_RPC_FALLBACK_URL (also in apps/agent/.env and .env.traders: endpoints are tried in order, then the public one, then the fallback, so a metered key is touched only when the others fail)
pnpm --filter @closedbell/agent base:deploy    # resumable: tokens, desk, marks, listing, $25,000 seed; writes config/base-sepolia.json
pnpm --filter @closedbell/agent start          # API + risk loop + agents on :8787
pnpm dev:web                                   # app on :5173
```
The deployer key is the desk's operator unless `OPERATOR_PRIVATE_KEY` is set. Models: any OpenAI-compatible endpoint (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_PANEL_MODELS`, `XAI_API_KEY`); without a key the desk runs on the quote model alone. Wallets: any EIP-1193 browser wallet; the app adds Base Sepolia on first connect, and a new wallet can claim 1,000 test cbUSD a day (`POST /api/wallet/fund`).

## Deploy
`compose.yaml` runs the desk in one locked-down container (read-only filesystem, no Linux capabilities, non-root, memory cap) on a private Docker network with no ports on the host. Tailscale Funnel serves it at a fixed `https://closedbell.<tailnet>.ts.net`, which the Vercel site forwards `/api` to. Secrets stay out of the image: the `.env` files are mounted read-only and the books live on the `offstock_desk-data` volume.
```
TS_AUTHKEY=tskey-auth-... docker compose up -d     # first run
docker compose up -d                               # after that
docker compose --profile traders up -d traders     # test traders, with only their own keys (apps/agent/.env.traders: TRADER_BOTS=key,key,…)
./deploy/deploy-vercel.sh                          # web app on Vercel
```
Run one desk per operator key: the desk serializes its transactions with its own nonce count. `deploy/deploy.sh` (systemd + Caddy) and `deploy/deploy-rootless.sh` (no sudo, Tailscale in userspace) are alternatives.

## Checks
```bash
pnpm --filter @closedbell/agent test       # agent unit tests
pnpm --filter @closedbell/web test         # order card math and deep links
(cd contracts && forge test)               # desk, token and marks tests
pnpm --filter @closedbell/agent risk:smoke # one risk tick against the live vault
```

## Moving to mainnet
Every path that signs or moves value goes through one gate, `executionBlocked()` in `apps/agent/src/config.ts`: the network config must match `NETWORK`, and Base mainnet needs `ALLOW_MAINNET_EXECUTION=true` exactly. Until then a mainnet process serves quotes and books read-only. The issuer window is a testnet stand-in and refuses to run anywhere but Base Sepolia. The checklist is in `docs/mainnet.md`.

## Notes
- Stock prices use Pyth when the key is entitled to US equities for every symbol (probed once at start, so a process never mixes sources); otherwise an unofficial Yahoo feed (labelled).
- AI tools: the code was written with Claude Code and Codex; the paintings in the app were generated with an image model for this project.

## License
MIT, see `LICENSE`.
