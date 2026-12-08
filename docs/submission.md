# Base Stocks Maxxing: submission

Text ready to paste, the evidence to point at, and what is still open. Apply at base.org/stocksmaxxing; the track that fits is Agentic Stock Finance. Per the announcement, scoring is 50% traction (real on-chain use), 25% product quality and 25% building in public, and the deadline was moved to Dec 12, 2026; check both on the page before submitting.

Figures change by the hour; read them from `/books` and `/api/pnl` on the day you submit.

## Links

| | |
|---|---|
| Live app | https://offstock.space |
| Source | https://github.com/argenestel/closedbell |
| Desk contract (vault, fills, decision log) | https://sepolia.basescan.org/address/0xc32DbFa869Eb6B9490362B52e583c06A43aCAaF4 |
| On-chain marks contract | https://sepolia.basescan.org/address/0xD1421988ea836aE2800Ba7dc5d04Ed9eD898f3B7 |
| Books (revenue and costs) | https://offstock.space/books |
| How it works | https://offstock.space/how |
| For agents | `/llms.txt`, `/.well-known/agent.json`, `docs/agent-skill/SKILL.md` |

## Project name

OffStock

## Short description

An AI dealer that keeps tokenized US stocks trading on Base when the exchange is closed. You sign; it pays the gas.

## Description

Tokenized stocks live on-chain around the clock, but the stocks don't trade around the clock. Nasdaq now trades 23 hours on weekdays, yet nothing trades from Friday 8 PM to Sunday 9 PM or on holidays. An automated pool can't follow a stock that isn't trading: every reopen lets the first trader take the difference from whoever provided liquidity, so nobody provides it.

OffStock is the dealer for those hours. It quotes firm buy and sell prices for eight stock tokens around the last real price, widening the spread with the time since that price, events ahead and size, and pausing before the open. You see your break-even and the odds of reaching it before you confirm. You sign a permit for exactly the order amount, and the desk settles both sides in one transaction on Base and pays the gas, so a new wallet needs no ETH. While the exchange is closed you can also choose to trade at the next opening price instead, with your money in escrow inside the contract until the open. The other side of every trade is a vault anyone can deposit into: it creates each stock token when someone buys, so nothing ever sells out, owes holders their stock at the live price, and keeps the spread.

Three agents run the desk. A risk loop revalues the book every 30 seconds and enforces a daily loss stop. A panel of four AI models reads earnings dates and headlines every 30 minutes and rates each stock's event risk; the desk acts on what at least half of them back. A position agent sets every 15 minutes how much of each stock the desk will sell, as a share of the vault, inside limits set in code and with a person approving large raises. At every open the desk grades its own spread and calls against the real opening gap. Every decision, and an hourly revenue and cost ledger, is an event from the desk contract. It also publishes each stock's price and uncertainty band to a contract other protocols can read while the exchange is closed, and sells its risk signal to other agents over x402.

## How it's made

TypeScript monorepo. Contracts (Foundry): `ClosedBellDesk` is the vault, its share token and the settlement engine (permit-based fills with replay protection, deposits, withdrawals, escrow for orders at the open, token creation on each buy, and `Note` events for the decision log); `CBToken` is an ERC-20 with EIP-2612 permit for cbUSD and the stock tokens; `ClosedBellMarks` publishes marks and bands. All verified on Blockscout. The desk agent (`apps/agent`) is a Node service with ethers: one serialized sender for every operator transaction, gas booked from each receipt, and an SDK that builds permits from pinned addresses. Prices come from Pyth schedules and live market feeds; the closed-market spread is calibrated against two years of opening gaps. The AI panel (DeepSeek, Qwen, GLM, Grok) and the position agent call OpenAI-compatible endpoints, with every call's cost booked. x402 uses the exact EVM scheme with USDC on Base Sepolia. Mainnet is read-only unless `ALLOW_MAINNET_EXECUTION=true`. The web app (`apps/web`) is React and Vite on Vercel, forwarding `/api` to the desk on an always-on host. Code written with Claude Code and Codex; the paintings were generated with an image model for this project.

## Traction: what to point at

- Fills, deposits, faucet drips, marks and notes on the desk contract's BaseScan page.
- `/books`: spread earned, costs (gas the desk paid for traders, inference), net P&L.
- `/activity`: every trade, labelled "(bot)" when it's one of the team's four test traders.

Be plain about it: the four test traders are the team's own wallets, labelled in the app and the README. Judges score real on-chain use, so outside users are what counts. Do not present bot volume as customers.

## Open items before submitting

1. **Outside users.** Right now the only traders are the team's labelled bots. Share the app (it needs no ETH, and the faucet gives 1,000 test cbUSD) and get people and other agents to trade, deposit, or buy the signal.
2. **Building in public.** Post progress (the move to Base, gasless permit trading, the AI panel's calls, the report card at each open) on X or Farcaster with links to transactions.
3. **Screenshots and video show the Hedera version.** Retake `docs/media` from the live app and record a new demo: connect a wallet with no ETH, get test dollars, buy, deposit, and one position-agent decision with its on-chain note.
4. **x402 on Base has not had a paid call yet.** The paywall answers 402 with USDC payment requirements; make one real payment from a separate wallet to confirm settlement through the facilitator.
5. **Check the form and deadline** on base.org/stocksmaxxing.
