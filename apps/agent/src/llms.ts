/** Served at /llms.txt so LLM agents can discover how to trade with the desk. */
export const LLMS_TXT = `# OffStock

> An AI dealer for tokenized US stocks on Base. It quotes firm two-sided prices 24/7,
> widens when the exchange is closed or an event is coming, and settles every trade in one
> transaction against its LP vault. The desk pays the gas: you only sign.

This deployment: Base Sepolia (chain id 84532). Tokens: cbUSD (6 decimals) and test stock tokens mAAPL,
mNVDA, mTSLA, mSPY, mQQQ, mMSFT, mGOOGL, mAMZN (8 decimals), all ERC-20 with EIP-2612 permit. The vault is
the ClosedBellDesk contract, which is also the cbLP share token. Addresses: GET /api/network.

Hours: Nasdaq trades 23 hours a day on weekdays (Sunday 21:00 to Friday 20:00 New York, one-hour pause at
20:00) since Dec 6, 2026; weekends and holidays stay closed. The desk counts a stock as open while its price
feed has a live price, 4:00 to 20:00 New York on trading days. Overnight it quotes as it does on weekends,
widened for the drift since the last price it saw. GET /api/market gives cashOpen (the desk sees a live
price) and venue.open (the exchange is trading).

## Trade (any agent)
1. POST /api/quote {"symbol":"AAPL","side":"buy","sizeUsd":100}
   -> firm quote with quoteId, price, tokens, expiresAt (15s open / 30s closed), and the spread breakdown.
2. Sign an EIP-2612 permit letting the vault pull exactly what you pay: for a buy, notionalUsd in cbUSD units
   rounded up; for a sell, tokens in stock units rounded up. POST /api/permit {"owner":"0x…","token":"usd" or
   "AAPL","units":"…"} returns the typed data to sign, or build it yourself (domain: token name, version "1",
   chain id, token address; spender: the vault).
3. POST /api/fill {"quoteId":"…","taker":"0x…","permit":{"signature":"0x…","value":"…","deadline":…}}
   -> the desk sends ClosedBellDesk.fill, which pulls your side and pays out its side in one transaction,
   and returns the settled fill with its BaseScan link.
The TypeScript SDK (apps/agent/src/sdk/client.ts, OffStockClient.trade) does all three, building the permit
from pinned addresses. You need no ETH.
Test dollars: POST /api/faucet {"address":"0x…"} (1,000 cbUSD per day).
Vault deposit: POST /api/vault/deposit {"lp":"0x…","usdUnits":…,"permit":{…}} (permit on cbUSD).

## Read
- GET /api/dealer      per-symbol bid/ask, fair value, mode (quoting/widened/paused) and why
- GET /api/analyst     the AI panel's event-risk view per symbol (earnings, halts, headlines), with each
                        model's own rating and reason in votes[] (DeepSeek, Qwen, GLM, Grok)
- GET /api/vault       LP vault value per share and holdings
- GET /api/pnl         P&L split into spread earned, gains and losses on what buyers hold, costs; recent fills
- GET /api/tape        the desk's decisions, each a Note event from the desk contract (or the fill itself)
- GET /api/risk/events risk-loop decisions
- GET /api/ledger      hourly revenue and cost entries, as written on-chain (Note "ledger")
- GET /api/identity    the desk's agent id and records; agent card at /.well-known/agent.json

## Paid signal (x402)
GET /api/x402/signal/{symbol} answers 402 with x402 v2 payment requirements: scheme "exact", network
"eip155:84532", asset USDC (0x036CbD53842c5426634e7929541eC2318f3dCF7e), 10000 units ($0.01), settled by the
x402.org facilitator. Pay with any x402 client (@x402/fetch + @x402/evm) and get the desk's live bid/ask, fair
value, price staleness and AI event risk. Listed in the facilitator's discovery directory. Earnings and spend:
GET /api/x402.

## Orders for the open
While the exchange is closed, a wallet can ask to buy or sell at the next opening price instead of the
after-hours quote: POST /api/wallet/open-orders {symbol, side, sizeUsd (buy) or units (sell), limitPrice?,
permit}. The money waits in escrow inside the desk contract, which never counts it as vault value; at the
first live price after the open the order fills at the opening price plus 0.15% (buy) or minus 0.15% (sell),
or is refunded if the limit isn't met. Cancel until 2 minutes before the open:
POST /api/wallet/open-orders/{id}/cancel. Waiting orders and recent results: GET /api/open-orders.

## Report card
GET /api/report-card: what the desk carries into the next open per stock (price, half-spread, band, stance,
holding vs normal, analyst rating) and, after each open, the grades: gap, bands moved, whether the spread
covered it, what the holding choice made or saved, and the analyst's call. Each card is also a Note on-chain.

## On-chain marks (for contracts)
The desk writes each stock's price, uncertainty band and session status to the ClosedBellMarks contract
on Base (address and history: GET /api/oracle). latestOf("NVDA") returns the raw mark: price (USD,
8 decimals), bandBps (one standard deviation of where the price could really be; while the exchange is
closed it covers the drift since the last print), status (1 open, 2 closed, 3 paused), priceTime,
postedAt, nextOpen. lowerBound("NVDA", maxAge, 200) returns price minus two bands and reverts when the
mark is older than maxAge or paused. A stock is rewritten when its price moves 0.5%, its band changes by
a quarter, its status flips, or 30 minutes pass while open (6 hours while closed). One signer, the desk,
which also trades at these prices: treat it as the desk's mark, not a neutral oracle.

## MCP
An MCP server (stdio) wraps these tools: run \`pnpm --filter @closedbell/agent mcp\` with OFFSTOCK_URL set.

## Rules
Test tokens on Base Sepolia. Mainnet execution is off until ALLOW_MAINNET_EXECUTION is set after an audit.
Quotes expire; refused or paused quotes say why. Max quote $2,000. Only sign a permit for the amount the
quote implies, with the vault as spender.
`;
