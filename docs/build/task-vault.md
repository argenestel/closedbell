# Task: LP vault — deposits, withdrawals, NAV, shares (pi / gpt-6-astra)

Read docs/build/brief.md first.

## You own (create/edit only these)
- apps/agent/src/vault/nav.ts
- apps/agent/src/vault/deposit.ts
- apps/agent/src/vault/withdraw.ts
- apps/agent/src/vault/index.ts
- apps/agent/src/vault/vault.test.ts
- apps/agent/scripts/e2e-vault.ts

## Build
1. **NAV** (nav.ts): `vaultNav()` → { bookValueUsd, sharesOutstanding, navPerShare, cashUsd, positions: [{symbol, tokens, fairValue, valueUsd}], at }.
   - Book = vault cbUSD + Σ stock tokens × live fair value (use `getReference(symbol)` from src/market/reference.ts × sharesPerToken from src/desk/corporate.ts).
   - Shares outstanding = cbLP total supply (mirror node `/api/v1/tokens/<id>`) minus cbLP held by the vault itself (treasury).
   - navPerShare = bookValue / shares (1.0 if no shares).
2. **Deposit** (deposit.ts), two-step, cbUSD only:
   - `depositInstructions(account)` → { payTo: vault, tokenId: cbUSD, memo: `closedbell:deposit:<nonce>`, minUsd: 10 }.
   - `confirmDeposit(txId)`: verify on the mirror node: SUCCESS CRYPTOTRANSFER, credits the vault with ≥ 10 cbUSD, memo starts with `closedbell:deposit:`, payer ≠ vault, ≤ 15 min old, not already processed (persist processed tx ids in apps/agent/data/vault.json). Shares = usd / navPerShare (computed from NAV *before* the deposit, i.e. subtract the deposit from book value), rounded down. Transfer cbLP from the vault treasury to the depositor (mint first if the treasury lacks enough). Emit `bus.emitTyped("deposit", ...)`, `invalidateBalances()`, `publish("deposit", ...)` to HCS.
3. **Withdraw** (withdraw.ts):
   - `withdrawInstructions(account)` → send cbLP to the vault with memo `closedbell:withdraw:<nonce>`.
   - `confirmWithdraw(txId)`: verify like deposits (cbLP credit to vault). Payout USD = shares × navPerShare (NAV before burn), rounded down, minus a 10 bps exit fee that stays in the vault. Pay in cbUSD if the vault has enough cash; otherwise pay cbUSD for what it can and the remainder pro-rata in stock tokens at fair value (batch ≤10 token entries per tx). Burn the received cbLP (TokenBurnTransaction, vault supply key). Emit `withdraw`, invalidate balances, publish to HCS. Persist processed ids.
4. `index.ts` re-exports the public API.
5. `scripts/e2e-vault.ts`: live testnet. Taker beta deposits 200 cbUSD (beta signs the transfer with its key from env, memo from `depositInstructions`), then `confirmDeposit`; print NAV and beta's cbLP. Then beta withdraws half its cbLP the same way and `confirmWithdraw`; print payout, NAV before/after, HashScan links. NAV per share must not move by more than rounding + the exit fee.
6. Unit tests (no network): share math at different NAVs, rounding direction (never in the depositor's favour beyond 1 unit), exit fee, pro-rata in-kind split, duplicate tx rejection, memo/age validation.

Report: files, test results, e2e output with HashScan links, and wiring needed in server.ts (`GET /api/vault`, `GET /api/vault/deposit?account=`, `POST /api/vault/deposit/confirm {txId}`, `GET /api/vault/withdraw?account=`, `POST /api/vault/withdraw/confirm {txId}`).
