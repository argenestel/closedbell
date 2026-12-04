# Task: atomic fills + taker SDK (Codex A)

Read docs/build/brief.md first.

## You own (create/edit only these)
- apps/agent/src/dealer/fill.ts
- apps/agent/src/dealer/fill.test.ts
- apps/agent/src/sdk/client.ts           (taker SDK other agents use)
- apps/agent/scripts/e2e-fill.ts         (live testnet end-to-end)

## Build
1. `prepareFill(quoteId: string, takerAccountId: string): Promise<{ ok: true; txBase64: string; expiresAt: string; summary } | { ok: false; reason: string }>`
   - Look up the quote with `issuedQuote(quoteId)`; reject if missing, expired, already used, or not `ok`.
   - Re-check vault inventory with `balancesOf(vault, { fresh: true })` (can it still deliver?).
   - Build ONE TransferTransaction that swaps atomically:
     taker BUY:  taker → vault  `notional` cbUSD ; vault → taker `tokens` stock token
     taker SELL: taker → vault  `tokens` stock token ; vault → taker `notional` cbUSD
     Use integer units; round so the desk never pays more than the quote (tokens out rounded down, cbUSD in rounded up).
   - TransactionId payer = the taker (taker pays the network fee). setTransactionValidDuration ≤ quote TTL (≤180s). Set node account ids explicitly (pick 1–3 testnet nodes) so the frozen bytes are submittable.
   - Freeze, sign with the vault key, return base64 bytes. Memo `closedbell:<quoteId>`.
   - Mark the quote as reserved (one fill per quote).
2. `submitFill(quoteId: string, signedTxBase64: string): Promise<{ ok: true; fill: FillEvent; hashscan: string } | { ok: false; reason: string }>`
   - Decode with `Transaction.fromBytes`; verify it is exactly the transaction you prepared for this quote (same transfers, same memo, same tx id) — reject anything else.
   - Execute with the vault client (or `executeWithSigner`-free path), get receipt; on SUCCESS emit `bus.emitTyped("fill", ...)`, `invalidateBalances()`, mark quote consumed, publish a compact HCS message via `publish("fill", {...})`.
   - On failure, release the reservation and return the Hedera status as the reason.
3. Also support takers that prefer to submit themselves: `confirmFill(quoteId, transactionId)` that verifies the settled transaction on the mirror node matches the prepared one, then emits the same events.
4. `src/sdk/client.ts`: a tiny typed client for other agents: `new ClosedBellClient({ baseUrl, accountId, privateKey })` with `quote(symbol, side, sizeUsd)`, `fill(quote)` (calls `/api/fill/prepare`, signs locally with the taker key, posts to `/api/fill/submit`), and `trade(symbol, side, sizeUsd)` that does both. Endpoints the main session will wire: `POST /api/quote {symbol, side, sizeUsd}`, `POST /api/fill/prepare {quoteId, taker}`, `POST /api/fill/submit {quoteId, signedTx}`, `POST /api/fill/confirm {quoteId, transactionId}`. Must not depend on server internals (only fetch + @hashgraph/sdk).
5. `scripts/e2e-fill.ts`: in-process (call your functions directly, no HTTP) — taker alpha BUYs $25 of AAPL, then SELLs $20 of NVDA against the live vault on testnet; print before/after balances for both sides, the quote, the price vs fair value, and HashScan links. Use the alpha key from env.
6. Unit tests for transfer construction, rounding, double-fill rejection, expiry, and tamper detection (no network).

Report: files, what passed (paste e2e output with HashScan links), anything the main session must wire.
