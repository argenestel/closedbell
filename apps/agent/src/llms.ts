/** Served at /llms.txt so LLM agents can discover how to trade with the desk. */
export const LLMS_TXT = `# ClosedBell

> An AI dealer for tokenized US stocks on Hedera. It quotes firm two-sided prices 24/7,
> widens when the exchange is closed or an event is coming, and settles every trade as one atomic
> Hedera transaction against its LP vault.

This deployment: Hedera testnet. Tokens: cbUSD (6 decimals) and test stock tokens mAAPL, mNVDA, mTSLA, mSPY,
mQQQ, mMSFT, mGOOGL, mAMZN (8 decimals). Ids: GET /api/network.

Hours: Nasdaq trades 23 hours a day on weekdays (Sunday 21:00 to Friday 20:00 New York, one-hour pause at
20:00) since Dec 6, 2026; weekends and holidays stay closed. The desk counts a stock as open while its price
feed has a live price, 4:00 to 20:00 New York on trading days. Overnight it quotes as it does on weekends,
widened for the drift since the last price it saw. GET /api/market gives cashOpen (the desk sees a live
price) and venue.open (the exchange is trading).

## Trade (any agent)
1. POST /api/quote {"symbol":"AAPL","side":"buy","sizeUsd":100}
   -> firm quote with quoteId, price, tokens, expiresAt (15s open / 30s closed), and the spread breakdown.
2. POST /api/fill/prepare {"quoteId":"...","taker":"0.0.x"}
   -> txBase64: one TransferTransaction (taker pays, vault delivers) already signed by the vault.
3. Verify the bytes match the quote, sign with your key, then
   POST /api/fill/submit {"quoteId":"...","signedTx":"<base64>"} -> settled fill + HashScan link.
The TypeScript SDK (apps/agent/src/sdk/client.ts, ClosedBellClient.trade) does all three and verifies the bytes.
Your account must be associated with cbUSD and the stock token (or have auto-association slots).
Test dollars: POST /api/faucet {"account":"0.0.x"} (1,000 cbUSD per day).

## Read
- GET /api/dealer      per-symbol bid/ask, fair value, mode (quoting/widened/paused) and why
- GET /api/analyst     the AI panel's event-risk view per symbol (earnings, halts, headlines), with each
                        model's own rating and reason in votes[] (DeepSeek, Qwen, GLM, Grok)
- GET /api/vault       LP vault NAV per share and holdings
- GET /api/pnl         P&L split into spread earned, inventory, costs; recent fills
- GET /api/risk/events risk-loop decisions (also on the HCS topic)
- GET /api/ledger      hourly revenue and cost entries, as published to the HCS ledger topic
- GET /api/identity    the desk's HCS-14 UAID and topics; agent card at /.well-known/agent.json

## Paid signal (x402)
GET /api/x402/signal/{symbol} answers 402 with x402 v2 payment requirements: scheme "exact",
network "hedera:testnet", asset "0.0.0" (HBAR), 5,000,000 tinybars (0.05 HBAR), settled by the
Blocky402 facilitator (it pays the network fee). Pay with any x402 client (@x402/fetch +
@x402/hedera) and get the desk's live bid/ask, fair value, price staleness and AI event risk.
Listed in the facilitator's discovery directory. Earnings and spend: GET /api/x402.

## Orders for the open
While the exchange is closed, a wallet can ask to buy or sell at the next opening price instead of the
after-hours quote: POST /api/wallet/open-orders {symbol, side, sizeUsd (buy) or units (sell), limitPrice?}
after approving the vault for that amount. The money waits in a separate escrow account; at the first live
price after the open the order fills at the opening price plus 0.15% (buy) or minus 0.15% (sell), or is
refunded if the limit isn't met. Cancel until 2 minutes before the open:
POST /api/wallet/open-orders/{id}/cancel. Waiting orders and recent results: GET /api/open-orders.

## Report card
GET /api/report-card: what the desk carries into the next open per stock (price, half-spread, band, stance,
holding vs normal, analyst rating) and, after each open, the grades: gap, bands moved, whether the spread
covered it, what the holding choice made or saved, and the analyst's call. Each card is also on HCS.

## On-chain marks (for contracts)
The desk writes each stock's price, uncertainty band and session status to the ClosedBellMarks contract
on Hedera (address and history: GET /api/oracle). latestOf("NVDA") returns the raw mark: price (USD,
8 decimals), bandBps (one standard deviation of where the price could really be; while the exchange is
closed it covers the drift since the last print), status (1 open, 2 closed, 3 paused), priceTime,
postedAt, nextOpen. lowerBound("NVDA", maxAge, 200) returns price minus two bands and reverts when the
mark is older than maxAge or paused. A stock is rewritten when its price moves 0.5%, its band changes by
a quarter, its status flips, or 30 minutes pass while open (6 hours while closed). One signer, the desk,
which also trades at these prices: treat it as the desk's mark, not a neutral oracle.

## MCP
An MCP server (stdio) wraps these tools: run \`pnpm --filter @closedbell/agent mcp\` with CLOSEDBELL_URL set.

## Rules
Test tokens on testnet. Mainnet execution is off until ALLOW_MAINNET_EXECUTION is set after an audit. Quotes expire; refused or paused quotes say why. Max quote $2,000. Never sign bytes you did not verify.
`;
