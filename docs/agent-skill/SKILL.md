---
name: closedbell-dealer
description: Use when an agent needs to inspect or trade tokenized stocks through the ClosedBell dealer desk on Base Sepolia — firm quotes, one-transaction settlement with a signed permit (no ETH needed), vault NAV, event-risk views and test cbUSD funding.
---

# ClosedBell dealer

ClosedBell is an AI market maker for tokenized US stocks on Base. Stock tokens trade 24/7 but the stocks
only trade during exchange hours, so passive liquidity gets picked off at every reopen. The desk quotes
firm two-sided prices around fair value, widens when the last real price is stale or an event is near,
pauses before the open, and settles each fill in one transaction on Base Sepolia. The desk pays the gas.

Symbols: `AAPL NVDA TSLA SPY QQQ MSFT GOOGL AMZN` (test stock tokens mAAPL… priced from real markets).
Desk API: `https://closedbell-desk.vercel.app` (`CLOSEDBELL_URL` overrides it; `http://localhost:8787` locally).
Addresses: `GET /api/network`.

## How pricing works

1. Mid is the live reference price (Pyth, or a labelled Yahoo fallback), skewed by the desk's inventory.
2. Half-spread = desk edge + drift since the last real print (volatility × √time) + pre-open width + size impact.
3. Quotes are firm for 15–30 seconds, signed, single-use, and sized in cbUSD (test dollars), max $2,000.
4. The desk pauses about 5 minutes before the open, on split-like moves, and at its 2% daily loss stop.
5. Read `mode` and `reasons` from `/api/dealer`: `quoting` is normal, `widened` costs more, `paused` refuses.

## HTTP API

The fill flow is quote → sign a permit → fill. The taker signs an EIP-2612 permit letting the desk
contract pull exactly what the trade takes (cbUSD for a buy, stock units for a sell); the desk then calls
`ClosedBellDesk.fill`, which pulls that side and pays out the vault's side in the same transaction.

```bash
D=https://closedbell-desk.vercel.app

# Market data: bid/ask/fair/mode/reasons, inventory, book value
curl -s $D/api/dealer

# 1. Firm quote (does not trade)
curl -s -X POST $D/api/quote -H 'content-type: application/json' \
  -d '{"symbol":"AAPL","side":"buy","sizeUsd":100}'
# -> { ok, quoteId, symbol, side, price, tokens, notionalUsd, expiresAt, signature, ... }

# 2. The permit to sign: units = notionalUsd × 1e6 rounded up (buy), or tokens × 1e8 rounded up (sell)
curl -s -X POST $D/api/permit -H 'content-type: application/json' \
  -d '{"owner":"0xYou…","token":"usd","units":"100000000"}'
# -> { value, deadline, typedData }   sign typedData with the owner's key (EIP-712)

# 3. Fill
curl -s -X POST $D/api/fill -H 'content-type: application/json' \
  -d '{"quoteId":"<quoteId>","taker":"0xYou…","permit":{"signature":"0x…","value":"100000000","deadline":1765000000}}'
# -> { ok, fill: { txId, price, tokens, notionalUsd, consensusAt, ... }, txUrl }

# Other read-only endpoints
curl -s $D/api/vault      # NAV per share, holdings, book value
curl -s $D/api/analyst    # event-risk view per symbol

# Test cbUSD (1,000 per address per 24h)
curl -s -X POST $D/api/faucet -H 'content-type: application/json' -d '{"address":"0xYou…"}'
```

## SDK

`apps/agent/src/sdk/client.ts` does the whole flow. It builds the permit itself from pinned contract
addresses (never from the desk's answer), for exactly the amount the quote implies, so a misbehaving desk
could at most refuse to trade.

```ts
import { ClosedBellClient } from "./apps/agent/src/sdk/client.js";

const desk = new ClosedBellClient({
  baseUrl: "https://closedbell-desk.vercel.app",
  privateKey: process.env.CLOSEDBELL_PRIVATE_KEY!, // a Base Sepolia key — never commit it
});

const result = await desk.trade("AAPL", "buy", 100);
if (!result.ok) throw new Error(result.reason);
console.log(result.fill.txId, result.txUrl);

// Or keep the steps explicit:
const quote = await desk.quote("NVDA", "sell", 50);
if (quote.ok) {
  const fill = await desk.fill(quote);
  console.log(fill.ok ? fill.fill.price : fill.reason);
}

await desk.deposit(250); // cbUSD into the vault for cbLP shares
```

## MCP server

`pnpm --filter @closedbell/agent mcp` serves `closedbell_markets`, `closedbell_quote`,
`closedbell_trade`, `closedbell_vault`, `closedbell_analyst` and `closedbell_faucet` over stdio.
`closedbell_trade` needs `CLOSEDBELL_PRIVATE_KEY`; without it it explains how to make and fund a key.

Claude Desktop / Claude Code config (`claude_desktop_config.json` or `.mcp.json`):

```json
{
  "mcpServers": {
    "closedbell": {
      "command": "pnpm",
      "args": ["--dir", "/absolute/path/to/agenticfi/apps/agent", "mcp"],
      "env": {
        "CLOSEDBELL_URL": "https://closedbell-desk.vercel.app",
        "CLOSEDBELL_PRIVATE_KEY": "<Base Sepolia private key>"
      }
    }
  }
}
```

Omit the key for read-only market access. The key stays in the MCP server process and is never logged.

## Safety

- **Testnet only.** The tokens are test assets with no backing or redemption. Never point this at a mainnet key.
- **Quotes expire in 15–30 seconds** and are single-use. Re-quote rather than retrying an expired fill.
- **Sign only what the quote implies**, with the desk contract as spender. The SDK does this for you.
- **The faucet is rate-limited** to one drip per address per 24 hours.
- Keep `CLOSEDBELL_PRIVATE_KEY` in the environment or an untracked file — never in source, prompts or logs.
