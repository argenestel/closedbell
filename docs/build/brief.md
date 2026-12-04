# ClosedBell production-testnet build brief (shared by all build agents)

Read first: README.md, docs/strategy.md, apps/agent/config/testnet.json, apps/agent/src/config.ts,
apps/agent/src/hedera/client.ts, apps/agent/src/chain/balances.ts, apps/agent/src/dealer/{quote,desk,events}.ts.

## What exists (live on Hedera testnet)
- Issuer/treasury `0.0.8385085` (mints test tokens; plays the stock issuer's mint/redeem window).
- Vault `0.0.11684059` — the dealer's book. Takers trade against it. Holds $5k cbUSD + ~$625 of each stock token.
- Takers `alpha 0.0.11684061`, `beta 0.0.11684062` — test agents with 2,000 cbUSD + some mAAPL/mNVDA.
- Tokens: cbUSD `0.0.11684063` (6 dp), stocks mAAPL..mAMZN `0.0.11684064`–`0.0.11684071` (8 dp), cbLP `0.0.11684072` (6 dp, vault is treasury + supply key). All accounts have unlimited auto-association.
- HCS topic `0.0.11684073` (vault holds the submit key). `publish()` in src/hedera/hcs.ts.
- Keys are in apps/agent/.env: VAULT_PRIVATE_KEY, TAKER_ALPHA_PRIVATE_KEY, TAKER_BETA_PRIVATE_KEY; issuer key = PRIVATE_KEY in the repo-root .env. config.ts loads both. Use `parseKey()` from src/hedera/client.ts.
- `deskClient()` = vault operator client; `issuerClient()` = issuer client; `networkConfig()` = ids above.
- `balancesOf(account)` returns cbUSD / cbLP / stock balances in whole units (mirror node, 4s cache, `invalidateBalances()` after you move funds).
- `liveQuote(symbol, side, sizeUsd)` returns a signed, expiring quote; `issuedQuote(quoteId)` looks it up.
- `bus` (src/dealer/events.ts): emit `fill` after a swap settles; emit `deposit` / `withdraw` from the vault.
- Stock reference prices: Yahoo fallback (Pyth key is valid but not entitled to equities).

## Hard rules
- TESTNET ONLY. Never send anything on mainnet.
- Never print, log, commit, or echo private keys or .env contents. Never edit .env files.
- Do NOT run git. The main session commits.
- Only create/edit the files you own (listed in your task). If you need a change elsewhere, describe it in your final report instead.
- Do NOT edit src/server.ts. Export functions; the main session wires routes.
- TypeScript ESM (NodeNext, `.js` import suffixes), Node 22, strict. Run `pnpm --filter @closedbell/agent typecheck` and your tests before finishing.
- Hedera limits: max 10 token-transfer entries per TransferTransaction; transactionValidDuration ≤ 180s.
- Amounts on-chain are integer units (10^decimals). Round in the desk's favour, never create value.
- Keep functions small, typed, and errors explicit (return a reason string the API can show users).
- Write node:test tests (`*.test.ts`, run with `node --import tsx --test <file>`). Testnet e2e scripts go in apps/agent/scripts/ and must be idempotent-safe to re-run.
