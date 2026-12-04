---
name: closedbell-dealer
description: Use when an agent needs to inspect or trade tokenized stocks through the ClosedBell testnet dealer desk — firm quotes, atomic Hedera settlement, vault NAV, event-risk views and test cbUSD funding.
---

# ClosedBell dealer

ClosedBell is an AI market maker for tokenized stocks on Hedera. Stock tokens trade 24/7 but their
reference prices only move during US market hours, so passive liquidity gets picked off around the
close and open. The desk quotes firm two-sided prices around fair value, widens when the reference is
stale or an event is near, pauses before the open, and settles each fill atomically on Hedera testnet.

Symbols: `AAPL NVDA TSLA SPY QQQ MSFT GOOGL AMZN` (mock stock tokens priced from real markets).
Desk API: `http://localhost:8787` by default (`CLOSEDBELL_URL` overrides it).

## How pricing works

1. Mid is the live reference price (Pyth, or a labelled Yahoo fallback), skewed by the desk's inventory.
2. Half-spread = desk edge + drift since the last real print (volatility × √time) + pre-open width + size impact.
3. Quotes are firm for 15–30 seconds, signed, single-use, and sized in cbUSD (test dollars), max $10,000.
4. The desk pauses about 5 minutes before the open, on split-like moves, and at its 2% daily loss stop.
5. Read `mode` and `reasons` from `/api/dealer`: `quoting` is normal, `widened` costs more, `paused` refuses.

## HTTP API

The fill flow is quote → prepare → sign → submit. The desk builds one atomic `TransferTransaction`
(taker pays cbUSD, vault delivers stock, taker pays the fee); the taker co-signs and submits it.

```bash
# Market data: bid/ask/fair/mode/reasons, inventory, book value
curl -s http://localhost:8787/api/dealer

# 1. Firm quote (does not trade)
curl -s -X POST http://localhost:8787/api/quote \
  -H 'content-type: application/json' \
  -d '{"symbol":"AAPL","side":"buy","sizeUsd":100}'
# -> { ok, quoteId, symbol, side, price, tokens, notionalUsd, expiresAt, signature, ... }

# 2. Prepare the atomic transfer for this quote
curl -s -X POST http://localhost:8787/api/fill/prepare \
  -H 'content-type: application/json' \
  -d '{"quoteId":"<quoteId>","taker":"0.0.12345"}'
# -> { ok, txBase64, expiresAt, summary }

# 3. Verify and sign txBase64 locally with the taker key, then submit
curl -s -X POST http://localhost:8787/api/fill/submit \
  -H 'content-type: application/json' \
  -d '{"quoteId":"<quoteId>","signedTx":"<base64>"}'
# -> { ok, fill: { txId, price, tokens, notionalUsd, consensusAt, ... }, hashscan }

# Other read-only endpoints
curl -s http://localhost:8787/api/vault      # NAV per share, holdings, book value
curl -s http://localhost:8787/api/analyst    # event-risk view per symbol (404 on older builds)

# Test cbUSD (one drip per account per 24h)
curl -s -X POST http://localhost:8787/api/faucet \
  -H 'content-type: application/json' \
  -d '{"account":"0.0.12345"}'
```

## SDK

`apps/agent/src/sdk/client.ts` verifies, signs and submits in one call. It checks the prepared transfer
against the quote (token ids, amounts, memo, taker, node list, validity, fee) and refuses mismatches.

```ts
import { ClosedBellClient } from "./apps/agent/src/sdk/client.js";

const desk = new ClosedBellClient({
  baseUrl: "http://localhost:8787",
  accountId: process.env.CLOSEDBELL_ACCOUNT_ID!, // e.g. 0.0.12345 (testnet)
  privateKey: process.env.CLOSEDBELL_PRIVATE_KEY!, // testnet ECDSA key — never commit it
});

const result = await desk.trade("AAPL", "buy", 100);
if (!result.ok) throw new Error(result.reason);
console.log(result.fill.txId, result.hashscan);

// Or keep the steps explicit:
const quote = await desk.quote("NVDA", "sell", 50);
if (quote.ok) {
  const fill = await desk.fill(quote);
  console.log(fill.ok ? fill.fill.price : fill.reason);
}
```

## MCP server

`pnpm --filter @closedbell/agent mcp` serves `closedbell_markets`, `closedbell_quote`,
`closedbell_trade`, `closedbell_vault`, `closedbell_analyst` and `closedbell_faucet` over stdio.
`closedbell_trade` needs `CLOSEDBELL_ACCOUNT_ID` and `CLOSEDBELL_PRIVATE_KEY`; without them it explains
how to create and fund a testnet account.

Claude Desktop / Claude Code config (`claude_desktop_config.json` or `.mcp.json`):

```json
{
  "mcpServers": {
    "closedbell": {
      "command": "pnpm",
      "args": ["--dir", "/absolute/path/to/agenticfi/apps/agent", "mcp"],
      "env": {
        "CLOSEDBELL_URL": "http://localhost:8787",
        "CLOSEDBELL_ACCOUNT_ID": "0.0.12345",
        "CLOSEDBELL_PRIVATE_KEY": "<testnet ECDSA private key>"
      }
    }
  }
}
```

Omit the two taker variables for read-only market access. The key stays in the MCP server process and
is never logged.

## Safety

- **Testnet only.** The tokens are mocks with no backing or redemption. Never point this at a mainnet key.
- **Quotes expire in 15–30 seconds** and are single-use. Re-quote rather than retrying an expired fill.
- **Verify before signing.** The SDK compares the prepared transaction byte-for-byte with the quote and
  rejects anything that differs. Do not sign `txBase64` from a desk you do not trust without that check.
- **The faucet is rate-limited** to one drip per account per 24 hours.
- Keep `CLOSEDBELL_PRIVATE_KEY` in the environment or an untracked file — never in source, prompts or logs.
