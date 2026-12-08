# ETHGlobal Agentic Markets: submission

Text ready to paste into the submission form, the evidence for each Hedera prize, and what is still open.
Figures are live readings from Dec 8, 2026; refresh them from `/api/pnl` and `/books` on the day you submit.

## Links

| | |
|---|---|
| Live app | https://closedbell-desk.vercel.app |
| Source | https://github.com/argenestel/closedbell |
| Demo video (2 min 37 s) | `docs/media/closedbell-demo.mp4` (upload it to the form, or to YouTube unlisted) |
| Books (revenue and costs) | https://closedbell-desk.vercel.app/books |
| How it works | https://closedbell-desk.vercel.app/how |
| Agent card / guide for agents | `/.well-known/agent.json`, `/llms.txt` |

## Project name

ClosedBell

## Short description

An AI dealer that keeps tokenized US stocks trading on Hedera when the exchange is closed.

## Description

Robinhood stock tokens already exist on Hedera mainnet, about $188k of NVDA, AAPL, TSLA and SPY, but the only pool that trades any of them holds about $26 and sits well off the real price. A pool can't follow a stock that isn't trading: every time the exchange reopens at a new price, the first trader takes the difference from whoever provided liquidity, so nobody provides it. Nasdaq now trades 23 hours on weekdays, yet nothing trades from Friday 8 PM to Sunday 9 PM or on holidays, and none of it trades on Hedera.

ClosedBell is the dealer for those hours. It quotes firm buy and sell prices for eight stock tokens around the last real price, widening the spread with the time since that price, events ahead and size, and pausing before the open. You see your break-even and the odds of reaching it before you confirm, and the trade settles both sides in one Hedera transaction from your own wallet. The other side is a vault anyone can deposit into: it keeps the spread.

Three agents run the desk. A risk loop revalues the book every 30 seconds and enforces a daily loss stop. A panel of four AI models reads earnings dates and headlines every 30 minutes and rates each stock's event risk; the desk acts on what at least half of them back. A position agent decides every 15 minutes what share of the vault to hold in each stock, and trades toward it through the issuer, inside limits set in code and with a person approving large raises. At every open the desk grades its own spread and calls against the real opening gap. Every decision, and an hourly revenue and cost ledger, is written to Hedera Consensus Service. It sells its risk signal to other agents and buys its price data, both over x402.

## How it's made

TypeScript monorepo. The desk agent (`apps/agent`) is a Node service using the Hedera SDK: HTS tokens for cbUSD, eight test stock tokens and the cbLP vault share; atomic TransferTransactions for fills (the user's leg is an approved transfer capped by an ERC-20 `approve` from MetaMask, Rabby or any EVM wallet, plus a min-out); HCS topics for the decision tape, the hourly ledger and the HCS-14 agent profile; and a Solidity contract, `ClosedBellMarks`, that publishes each stock's mark and uncertainty band for other contracts (verified on Sourcify). Prices come from Pyth schedules and live market feeds; the closed-market spread is calibrated against two years of opening gaps. The AI panel (DeepSeek, Qwen, GLM, Grok) and the position agent call OpenAI-compatible endpoints, with every call's token cost booked to the ledger and a fallback provider. x402 runs both ways through the Blocky402 facilitator. Mainnet is read-only unless `ALLOW_MAINNET_EXECUTION=true`. The web app (`apps/web`) is React and Vite on Vercel, forwarding `/api` to the desk on an always-on host; the paintings were generated with an image model for this project. CI runs the agent, web and contract tests on every push.

## Prize: Hedera, Most Profitable Agent

| Requirement | Evidence |
|---|---|
| Agent has its own Hedera account | Vault and desk account `0.0.11684059`, HCS-14 profile on topic `0.0.11722150` |
| Receives payment for work | Spread on every fill (50 fills, $94.81 kept so far) and x402 signal sales (0.05 HBAR a call) |
| Pays for at least one of its own inputs | Hedera network fees ($0.42), issuer mint and redeem fees ($0.98), AI inference ($0.42, booked per call), x402 price data (see open items) |
| Revenue and cost ledger, txs on HashScan | `/books`, and hourly entries on HCS topic `0.0.11722149`; each fill links to its transaction |
| Revenue from counterparties other than the builder | **Not met yet: see open items** |
| Public repo, README with setup, architecture, economic model | README sections Run, How it works, Economic model |
| Demo video of earning and spending, 5 min or less | `docs/media/closedbell-demo.mp4`, 2 min 37 s |

Extra points it covers: ledger on HCS, HCS-14 identity, discoverable through the agent card and `llms.txt`.

Books on Dec 8: operating result about +$93 (spread $94.81 plus signal sales, less $1.82 of costs); net P&L −$182.78 because the stock the vault holds fell (about −$276). Say both; judges will see the net figure on `/books`.

## Prize: Hedera, Smartest DeFi Agent

| Requirement | Evidence |
|---|---|
| Decides and executes at least one DeFi action on Hedera | The position agent's mint and redeem trades with the issuer (each with its reason and HashScan link on the landing page and `/activity`); the desk's quotes and fills; deposits and withdrawals for the vault |
| Public repo, README with setup, architecture, how the agent decides | README How it works; `/how` part 7 |
| Demo video of a decision and an action | The demo shows a fill and a deposit; consider adding a position-agent decision (see open items) |

Extra points it covers: live data (market feeds, headlines, earnings dates, the real opening gap); guardrails (12.5% per stock and 60% total caps in code, 2% daily loss stop, pause before the open, raises over $400 wait for a person); decision audit trail on HCS topic `0.0.11684073`; multi-agent (a four-model panel with majority rule, plus the risk loop and position agent); pays for its own data over x402; HCS-14 identity.

## Before the event

If the form asks about prior work: groundwork started on Dec 1 and 2 (the pricing engine, the testnet setup and a first web app); everything else was built during the event. The README says the same.

## Open items before submitting

1. **Outside counterparties.** Every fill in the books comes from the four team-run test traders or the demo wallet, and the one x402 signal sale was paid by the team's test account `0.0.11684061`. The Most Profitable Agent track asks for revenue from counterparties other than the builder. Get at least one outside person or another team's agent to trade, deposit or buy the signal, and keep the README's labelling of team accounts.
2. **x402 price data is failing.** The HBAR-USD seller at `oracle7-production.up.railway.app` has answered 404 since at least Dec 7, 21:04 UTC, so the desk has paid nothing for data since and falls back to the network exchange rate. Either the seller comes back, or point the desk at another x402 data seller, so "pays for its own data" is true on the day judges look.
3. **Screenshots and video show the earlier design.** `docs/media` and the README image were captured before the painted edition. Retake the screenshots; re-recording the video is optional, but showing one position-agent decision with its HCS entry would strengthen the Smartest DeFi Agent entry.
4. **Deploy the latest web build** (hero time-lapse, painted Trade and Earn) to production before the video or screenshots.
