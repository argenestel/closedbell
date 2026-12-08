# ClosedBell

An AI dealer that keeps tokenized-stock markets on Hedera open and honest around the clock.

Robinhood stock tokens already exist on Hedera mainnet (about $188k of NVDA, AAPL, TSLA and SPY, read live at `/api/hedera-stocks`), but the only pool that trades any of them, SaucerSwap V1 HBAR/NVDA, holds about $26 and sits well off the real price. The reason: a pool can't follow a stock that isn't trading. Since Dec 6, 2026 Nasdaq trades US stocks 23 hours a day on weekdays (Sunday 9 PM to Friday 8 PM New York time, with a one-hour pause each evening), but nothing trades from Friday 8 PM to Sunday 9 PM or on holidays, and none of it trades on Hedera; every reopen lets the first trader take the difference from whoever provided liquidity, so nobody provides it.

ClosedBell is the dealer for those hours: firm two-sided prices that widen with the time since the last real price, a pause before the open, an AI analyst that reads the news, a position agent that decides how much stock to carry through each closure, and atomic settlement on Hedera, so the side providing liquidity earns the spread instead of losing it.

## Live on Hedera testnet

![The landing page: the stall at night beside the closed exchange, a live quote and the price tape](docs/media/01-landing.png)

![Trading mGOOGL during the overnight session](docs/media/02-trade-GOOGL.png)

Demo video (2.5 min, narrated, a real wallet on testnet: get test dollars, buy, deposit into the vault): [`docs/media/closedbell-demo.mp4`](docs/media/closedbell-demo.mp4). More screenshots in [`docs/media`](docs/media).

App and API: https://closedbell-desk.vercel.app (web app on Vercel; the desk agent runs on an always-on host and Vercel forwards `/api` to it) (agent card at `/.well-known/agent.json`, plain-text guide at `/llms.txt`).
| | id |
|---|---|
| Vault (dealer book, cbLP treasury) | `0.0.11684059` |
| Issuer / treasury (test mint & redeem window) | `0.0.8385085` |
| cbUSD (test dollar) | `0.0.11684063` |
| Stock tokens mAAPL · mNVDA · mTSLA · mSPY · mQQQ · mMSFT · mGOOGL · mAMZN | `0.0.11684064` – `0.0.11684071` |
| cbLP (vault share) | `0.0.11684072` |
| HCS decision tape | `0.0.11684073` |
| HCS revenue and cost ledger (hourly) | `0.0.11722149` |
| HCS agent profile (HCS-14 UAID) | `0.0.11722150` |
| Escrow for orders filling at the open | `0.0.11754680` |
| ClosedBellMarks (on-chain stock marks, source verified on Sourcify) | `0.0.11753911` (`0x…b359b7`) |

Test traders: `0.0.11773124`, `0.0.11773126`, `0.0.11773127` and `0.0.11773128` are accounts the team runs, and `0.0.11774428` is the wallet used to record the demo video. They trade against the desk through the public SDK every 20 to 60 minutes so the books see steady flow between outside users, and the app shows each under a first name marked "(bot)" (Maya, Theo, Priya, Jonas; the demo wallet is Lena). Each also deposits $2,500 of cbUSD into the vault through the same memo flow the app uses, and adds $100 to $500 now and then, so part of the vault's cbLP is held by the team. The other takers are outside users and the two end-to-end test accounts.

All ids: `apps/agent/config/testnet.json`. On testnet the stock tokens are test assets priced from live markets, with no backing and no redemption.

## Before and during Agentic Markets

The event runs Dec 3 to Dec 10, 2026. Work started on Dec 1: the GitHub repo and the testnet accounts below were created that day, and the vault's books start on Dec 1.

**Existed before the event (Dec 1 and 2):** the session clock engine, the quote engine with the closed-market spread, the testnet deployment (vault, cbUSD, eight stock tokens, cbLP, HCS decision tape), atomic fills, the LP vault, the risk loop and issuer rebalancing, the DeepSeek event-risk analyst, the MCP server, the spread calibration against two years of gaps, and a first web app.

**Built during the event (Dec 3 onward):**
- **x402 on Hedera, both ways.** The desk sells its after-hours risk signal per call (verified and settled through the Blocky402 facilitator) and pays an x402 price oracle for its HBAR-USD price.
- **HCS-14 identity** for the desk (a UAID with its profile on HCS) and an **hourly revenue and cost ledger published to HCS**.
- **Books:** what the desk earned (spread, signal sales) and spent (network fees, market data, inference, issuer fees), per period, with the HCS entries.
- **Inference cost accounting:** each analyst call books its token cost; a second provider takes over if the first fails.
- **One mainnet gate:** everything that signs or moves money checks `ALLOW_MAINNET_EXECUTION`; mainnet is read-only without it.
- **Trade and earn from your own wallet:** connect MetaMask, Rabby or any browser wallet on Hedera's EVM side, sign in with a free signature, approve exactly what the order pays, and the desk settles both sides in one Hedera transaction. The Earn page shows the vault's fee yield, share price history, an income estimate by daily volume, and deposit/withdraw by the same approve flow.
- **The web app, rebuilt:** a landing page with the live quote board, real URLs per page and stock, orders in dollars or tokens, balances, chart ranges, a fill receipt, Activity filters, and a code-split bundle.
- **AI panel:** four models (DeepSeek, Qwen, GLM, Grok) rate each stock, and the desk acts only on what at least half of them back. Each model's rating and reason is shown per stock and published to HCS.
- **Position agent:** an LLM decides what share of the vault to hold in each stock (no fixed target), from news risk, hours to the open, each stock's trading (customers and bots apart) and where the P&L comes from, inside code-enforced limits, with operator approval for raises above $400.
- **Orders for the open:** buy or sell at the next opening price instead of the after-hours quote, held in escrow until the open.
- **Report card at every open:** the desk grades its own spread, stance and the analyst's rating against the real opening gap, publishes the card to HCS and feeds it back to the position agent.
- **On-chain marks:** `ClosedBellMarks`, a contract other contracts can read for a stock's price and uncertainty band while the exchange is closed, with its source verified on Sourcify.
- **Activity and Earn redesigned:** charts by day and by stock, a 24-hour timeline of when each agent ran, the AI's view per stock, and a three-step "how you earn" example.
- **CI:** GitHub Actions runs the agent, web and contract tests and the web build on every push.
- **Running in production:** the web app on Vercel, the agent on an always-on host behind Tailscale Funnel, rootless deploy scripts, mirror reads that fall back to a backup provider when the public mirror is throttled, and fixes from running it (risk-lock recovery, memory caps, cached read views).

New here? `docs/try-it.md` walks through a first trade and deposit in about two minutes.

## How it works
1. **Quote** — `POST /api/quote` returns a signed, expiring price. Half-spread = desk edge + possible drift since the last real print (volatility × √time) + pre-open width + size impact; mid skews with inventory. Paused 5 min before the open, on split-like moves, at the 2% daily loss stop.
2. **Fill** — from a browser wallet: the user signs a free sign-in message, approves the vault for exactly the order's cbUSD (buy) or stock tokens (sell) with one ERC-20 `approve`, and `POST /api/wallet/trade` settles both legs in one TransferTransaction the vault pays for (the user's leg is an approved transfer, capped by the approval and a min-out limit). Agents can still use `POST /api/fill/prepare` + `/api/fill/submit` with the SDK (byte-exact tamper checks, one fill per quote).
3. **AI panel** — every 30 min four LLMs (DeepSeek V4.1 Flash, Qwen 4 Max and GLM 5.3 on the Alibaba token plan, plus Grok 4.6 on xAI; any OpenAI-compatible endpoint) read the same upcoming earnings (Nasdaq) and fresh headlines (Google News) and each rates event risk per stock. The desk acts on the highest rating at least half of the models that answered back (with two answers the more cautious, with three the middle), the median extra width of those models, and a pause only if half ask for it, so no single model can move a price. Each model's call and reason is kept, shown per stock in Activity (tap a stock) and published to HCS with the decision. Code-enforced guardrails: it can only widen (capped per risk level) or pause (high risk only), views expire on their own, and every change is published to HCS with the model's reason. `GET /api/analyst`.
4. **Position agent** — every 15 min an LLM (DeepSeek, falling back to Grok 4.6 if it fails) chooses what share of the vault to hold in each stock, 0% to 12.5%. Nothing is fixed: it reads the vault's size and cash, each stock's holding, price, hours to the next open, typical daily move, the analyst panel's risk view, the last 24 hours of trading in that stock (outside customers and the team's bots counted apart), how the last open played out, and the vault's P&L split into spread earned, gains and losses on stock held, and costs. The risk loop trades toward those targets through the issuer while it's open. Code-enforced guardrails: 12.5% per stock and 60% across all; a high-risk or paused stock is capped at 3%; more than an even split (6.25%) only while the exchange is open and the analyst sees little or no risk; past half the daily loss limit no target may go up; cuts apply at once, while a raise worth more than `POSITION_AUTO_USD` ($400) waits for an operator's approval (`POST /api/agent/approvals/:id` with the `ADMIN_TOKEN`, or the approval box on the Activity page), and raises stop at `POSITION_DAILY_USD` ($2,000) a day. Every target change, approval request and decision is published to HCS with the model's reason. `GET /api/agent`.
5. **Hours** — the desk counts a stock as open while its price feed has a live price: 4:00–20:00 New York on trading days with the Yahoo feed (`PRICE_HOURS=extended`; `regular` for a 9:30–16:00 feed, `23x5` for one that covers Nasdaq's overnight session). Overnight it quotes as on weekends, widened for the drift since the last price it saw. Trading days, holidays and early closes come from Pyth's published schedule; the exchange's own 23/5 hours (`VENUE_HOURS`) are shown to users and the AI panel. `GET /api/market` gives both (`cashOpen`, `venue.open`).
6. **Risk loop** — every 30s: marks the book to market, publishes state changes to HCS, enforces limits, and trades through the issuer mint/redeem window toward the position agent's targets, only while the exchange is open (a decision made overnight executes at the next open).
7. **Vault** — deposit cbUSD for cbLP shares at NAV; withdraw at NAV minus a 10 bps exit fee (cash, or pro-rata in kind). Both use the same approve-then-settle flow (`POST /api/wallet/deposit`, `/api/wallet/withdraw`). `GET /api/vault/earnings` gives fee yield (spread + signal revenue − costs, annualised), share price history (every 30 min, rebuilt from the HCS ledger before that), volume and stock exposure.
8. **Books** — P&L split into spread earned, x402 service revenue, inventory gains/losses, and costs (Hedera fees from the mirror node, x402 data, inference, issuer fees). Deposits never count as profit.
9. **Paid signal (x402)** — `GET /api/x402/signal/:symbol` answers `402 Payment Required`; other agents pay 0.05 HBAR per call over x402 (Blocky402 facilitator, which pays the network fee) and get the desk's live bid/ask, fair value, price staleness and AI event risk. Listed in the facilitator's discovery directory.
10. **Pays for its own data** — the desk buys the HBAR-USD price it uses to value HBAR income and fees from another agent's x402 oracle, capped at 0.02 HBAR per payment and 1 HBAR per day, and falls back to the network exchange rate if the purchase fails or the price is more than 50% off.
11. **Orders for the open** — while the exchange is closed, a trader can buy or sell at the next opening price instead of the after-hours quote, so neither side carries the overnight gap. Placing the order moves the trader's cbUSD (or stock) into a separate escrow account the vault's key controls (`0.0.11754680`, never counted as vault value); at the first live price after the open, one atomic transfer pays the vault from escrow and delivers at the opening price ± 0.15%, or refunds if the trader's limit isn't met, the stock moved like a split, or no live price came within an hour. Cancel until 2 minutes before the open. Every step writes its transaction id first and reconciles against the mirror node after a restart. `POST /api/wallet/open-orders`, `GET /api/open-orders`; live check: `pnpm --filter @closedbell/agent e2e:open-order`.
12. **Report card at every open** — while the exchange is closed the desk notes, per stock, what it carries into the open: last price, after-hours half-spread, drift band, the position agent's stance, holding against normal and the analyst's rating. At the first live price it grades each one (did the spread cover the gap, how many bands it moved, what holding more or less than normal made or saved, whether the analyst's rating fit the move), publishes the card to HCS and feeds each stock's result back into the position agent's next prompt. Quotes also lean toward the position agent's target, so a "hold none" stance sells inventory after hours through the spread, not only through the issuer at the open. `GET /api/report-card`.
13. **On-chain marks** — the desk writes each stock's price, an uncertainty band and whether the exchange is open to `ClosedBellMarks` (`contracts/src/ClosedBellMarks.sol`), so other contracts can value stock tokens while the exchange is closed. The band is the same uncertainty the desk charges for in its spread: one standard deviation of the drift since the last print, plus the analyst's event risk. Contracts call `latestOf("NVDA")`, or `lowerBound("NVDA", 6 hours, 200)` for price minus two bands, which reverts on a stale or paused mark. A stock is rewritten when its price moves 0.5%, its band changes by a quarter, its status flips, or its heartbeat runs out (30 min open, 6 h closed); rewriting all eight costs about 0.2 HBAR in gas (about $0.01; the first write, which creates the storage, cost 0.75), paid by the vault and counted in the books. One signer, the desk, which also trades on these prices: it is the desk's signed mark, not a neutral oracle. `GET /api/oracle`, `/api/oracle/:symbol/history`, Activity › Prices on-chain.
14. **Identity and ledger on HCS** — an HCS-14 UAID (`uaid:aid:…`, SHA-384 of the canonical agent data) in a profile on its own topic, served at `/api/identity` and `/.well-known/agent.json`. Every hour the desk publishes what it earned and spent in that period, with running totals, to the ledger topic.

## Economic model
| | Source | Recorded as |
|---|---|---|
| Earns | Spread on every fill: the distance between the fill price and fair value at fill time, paid by takers | spread, per fill |
| Earns | x402 signal sales to other agents, 0.05 HBAR each, valued at the HBAR-USD price the desk bought | service revenue, per settlement |
| Spends | Hedera fees for settlement, HCS messages and rebalances, read from the mirror node | cost (off-book, paid in HBAR) |
| Spends | HBAR-USD from an x402 oracle, 0.01 HBAR per purchase, at most every 30 min | data cost, per payment |
| Spends | LLM inference for the event-risk analyst | inference cost |
| Spends | Issuer mint/redeem fee when rebalancing (10 bps) | book cost |

Inventory is marked to market separately: it is risk the vault carries, not income. Deposits and withdrawals move the book but never count as profit. All income comes from accounts other than the desk; self-payments are rejected. Books page and `GET /api/pnl` show the split; the hourly HCS entries are the public copy.

## For agents
- `GET /llms.txt` — how to trade with the desk, in plain text.
- `GET /.well-known/agent.json` — agent card; `did` is the desk's HCS-14 UAID.
- On-chain marks: read `ClosedBellMarks` at `0x0000000000000000000000000000000000b359b7` (testnet) from any contract or `eth_call`; the ABI is in `apps/agent/src/oracle/ClosedBellMarks.json`.
- Paid signal: `pnpm --filter @closedbell/agent x402:buy AAPL` pays for one signal over x402 as any outside agent would (set `BUYER_ACCOUNT_ID` / `BUYER_PRIVATE_KEY`).
- MCP server (stdio): `CLOSEDBELL_URL=https://<host> pnpm --filter @closedbell/agent mcp` — tools `closedbell_markets`, `closedbell_quote`, `closedbell_trade`, `closedbell_vault`, `closedbell_analyst`, `closedbell_faucet`.
- Agent skill: `docs/agent-skill/SKILL.md`. SDK: `apps/agent/src/sdk/client.ts`.

## Design
After hours is the look: blue-slate in the evening, cool paper by day, the desk's quote in cerulean and amber only for "widened". Four alternate looks remain behind `?look=tape|note|mono|harbor` for side-by-side review. Palettes live in `apps/web/design/palettes.json`; `pnpm --filter @closedbell/web theme` regenerates `src/theme.css` and refuses to write it if any text or status colour misses WCAG AA wherever it is drawn.

## Calibration
Closed-market spreads are fitted to 2 years of real close→open gaps: the gap beats the quoted half-spread at most 9.8% of the time for any symbol (was up to 46.6%). `pnpm --filter @closedbell/agent backtest:gaps`, details in `docs/calibration.md`.

## Layout
- `apps/agent` — Hono API: `src/dealer` (quote, fill, risk, pnl, issuer), `src/vault`, `src/market` (session clocks from Pyth schedules, reference prices), `src/saucerswap` (mainnet pool reads), `src/sdk/client.ts` (taker SDK for other agents).
- `contracts` — `ClosedBellMarks.sol` and its Foundry tests (`forge test`); `pnpm --filter @closedbell/agent setup:oracle` deploys it from the vault account. Verify a deployment with `forge verify-contract --verifier sourcify --chain-id 296 <address> src/ClosedBellMarks.sol:ClosedBellMarks` (HashScan reads Sourcify).
- `apps/web` — the app: Trade, Vault, Activity, Pools, Books. Theme and component catalog in `docs/ui-components.json`.
- `docs/` — strategy, build briefs, research.

## Run
```bash
pnpm install
# repo-root .env: PRIVATE_KEY (funded testnet ECDSA key), PYTH_API_KEY (optional)
pnpm --filter @closedbell/agent setup:testnet   # idempotent: accounts, tokens, seed, HCS
pnpm --filter @closedbell/agent setup:identity  # ledger + profile topics, publishes the HCS-14 profile
pnpm --filter @closedbell/agent setup:oracle    # deploys ClosedBellMarks from the vault
pnpm --filter @closedbell/agent start          # API + risk loop on :8787
pnpm dev:web                                    # app on :5173
```
Models: any OpenAI-compatible endpoint. Set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` in `apps/agent/.env`; `LLM_PANEL_MODELS` adds more models on the same provider to the analyst panel (e.g. `qwen4-max,glm-5.3`), and `XAI_API_KEY` (or `GROK_API_KEY` in the root `.env`) adds Grok 4.6, which is also the position agent's last fallback. An optional `LLM_FALLBACK_*` provider is tried before Grok. Grok is booked at its list price (`XAI_USD_PER_MTOK_IN` / `_OUT`, $2 / $6). Each call's tokens are booked as inference cost at `LLM_USD_PER_MTOK_IN` / `LLM_USD_PER_MTOK_OUT` (DeepSeek V4.1 Flash list price by default, also when a prepaid plan covers it). Without a key the desk runs on the quote model alone.
Wallets: any EIP-1193 browser wallet; the app adds Hedera's EVM network (chain 296 testnet, 295 mainnet) on first connect. On testnet a new wallet can claim 1,000 cbUSD plus HBAR for fees once a day (`POST /api/wallet/fund`), which also creates its Hedera account.
x402: `X402_FACILITATOR_URL`, `X402_SIGNAL_TINYBARS`, `X402_HBAR_ORACLE_URL` (`off` to disable), `X402_MAX_PER_PAYMENT_TINYBARS`, `X402_MAX_DAILY_TINYBARS`. Defaults are the testnet values above.

## Deploy
`DEPLOY_HOST=user@host DEPLOY_KEY=~/.ssh/key ./deploy/deploy.sh` builds the web app, syncs to `/opt/closedbell`, and runs it under systemd (`deploy/closedbell.service`); the agent serves the web app and API on one port, with Caddy (`deploy/Caddyfile`) for HTTPS. The first run also installs Node 22 and Caddy from their official releases and sets the SELinux label Node needs under systemd. Run exactly one desk process per vault.

Web app on Vercel, agent elsewhere: `DESK_URL=https://<agent host> ./deploy/deploy-vercel.sh` publishes the static web app and rewrites `/api`, `/.well-known` and `/llms.txt` to the agent, so both share one origin. Set `PUBLIC_URL` in the agent's `.env` to the Vercel address so the agent card and x402 listings point there. The agent itself can't run on Vercel: it holds a 30-second risk loop, hourly HCS publishing and file-based books.

No sudo on the host (a Raspberry Pi, a home server)? `DEPLOY_HOST=ubuntu@<pi> DEPLOY_KEY=~/.ssh/key ./deploy/deploy-rootless.sh` installs Node and Tailscale in the user's home, runs the desk as a systemd user service that starts at boot, and publishes it over HTTPS with Tailscale Funnel. The first run prints a Tailscale login link; run it again after logging in to turn on Funnel.

### Docker
`compose.yaml` runs the desk in one locked-down container (read-only filesystem, no Linux capabilities, non-root, memory cap) on a private Docker network: it publishes no ports on the host or the LAN. Tailscale Funnel reaches it as `http://desk:8787` and serves it at a fixed `https://closedbell.<tailnet>.ts.net`, which the Vercel site forwards `/api` to. Secrets stay out of the image: the two `.env` files are mounted read-only and the books live on the `closedbell_desk-data` volume.
```
TS_AUTHKEY=tskey-auth-... docker compose up -d   # first run; the login is kept in the tailscale-state volume
docker compose up -d                             # after that
./deploy/deploy-vercel.sh                        # the site forwards to https://closedbell.tail1be00b.ts.net by default
```
Test traders: `(cd apps/agent && npx tsx scripts/setup-bots.ts 4 10000)` creates four testnet accounts funded with HBAR and $10,000 cbUSD each, writes their keys to `apps/agent/.env.traders` and lists them in the network config; `docker compose --profile traders up -d traders` runs them in their own container, which gets only those keys. Re-running the script tops each back up to $10,000.

No Tailscale? `docker compose --profile cloudflare up -d tunnel` publishes a random trycloudflare.com URL instead; `deploy/docker/publish.sh` points the site at it. Run one desk per vault: stop any other host first and copy its `apps/agent/data` into the volume.

## Checks
GitHub Actions runs the typecheck, both test suites, the web build, the contract build and tests, and checks that the agent's copy of the contract ABI and bytecode matches the source, on every push.
```bash
cd apps/agent
pnpm test            # 137 unit tests
pnpm --filter @closedbell/web test   # 7 tests: the order card math and deep links
(cd ../../contracts && forge test)   # 6 contract tests
pnpm e2e:fill        # live testnet: taker buys and sells against the vault
pnpm e2e:vault       # live testnet: deposit then withdraw
pnpm risk:smoke      # one risk tick against the live vault
pnpm e2e:open-order  # live testnet: place an order for the open through the API, then cancel it (--keep to leave it)
```

## Moving to mainnet
Every path that signs or moves value (fills, vault payouts, issuer swaps, the risk loop) goes through one gate, `executionBlocked()` in `apps/agent/src/config.ts`: the network config must match `HEDERA_NETWORK`, and mainnet needs `ALLOW_MAINNET_EXECUTION=true` exactly. Until then a mainnet process serves quotes and books read-only. The full checklist is in `docs/mainnet.md`.

## Notes
- Stock prices use Pyth when the key is entitled to US equities for every symbol (probed once at start, so a process never mixes sources); otherwise an unofficial Yahoo feed (labelled).
- Run vault settlements from a single process (they're serialised in-process).

## License
MIT, see `LICENSE`.
