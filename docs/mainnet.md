# Moving ClosedBell to mainnet

ClosedBell runs on Hedera testnet with test stock tokens. The code is network-aware, and every path that signs or moves value is behind one gate, `executionBlocked()` in `apps/agent/src/config.ts`. A mainnet process without `ALLOW_MAINNET_EXECUTION=true` serves quotes, books and the paid signal, but refuses to sign fills, pay out of the vault, rebalance or run the risk loop.

Work through this list in order. Nothing here is optional for real money.

## 1. Audit
- [ ] Independent review of `apps/agent/src/dealer/fill.ts` (prepare, byte-exact verification, one fill per quote, settlement recovery), `src/vault/` (NAV, deposit and withdrawal settlement, journal) and `src/dealer/risk.ts` (limits, loss stop, rebalances).
- [ ] Review the taker SDK `src/sdk/client.ts`: it must reject any prepared transaction that differs from the quote. Mainnet takers pass their own pinned `Deployment`; the default is testnet.
- [ ] Threat model the HTTP API: rate limits per IP and per account in front of `/api/quote` and `/api/fill/*`; `ADMIN_TOKEN` on admin routes.
- [ ] Fix every finding, then re-run `pnpm test` and the live checks (`e2e:fill`, `e2e:vault`, `risk:smoke`) on testnet.

## 2. Assets and the issuer
- [ ] Replace the test stock tokens with real, issuer-backed tokens. `config/mainnet.json` lists their ids (template: `config/mainnet.example.json`).
- [ ] Replace the simulated mint/redeem window (`src/dealer/issuer.ts`, testnet only) with the issuer's real creation and redemption process. Until then, rebalancing is off on mainnet and inventory limits must be tight.
- [ ] Replace cbUSD with a real stablecoin (for example USDC on Hedera) and set its decimals in the config.
- [ ] Legal review: offering quotes in tokenized securities is regulated in most jurisdictions.

## 3. Keys
- [ ] Vault key in an HSM or KMS, not in `.env`. The desk signs only the vault side of each fill.
- [ ] Separate keys for the vault, HCS topics and x402 spending. Fund the x402 spending account with a small HBAR float only.
- [ ] HCS topics created with a submit key so only the desk can publish to its decision, ledger and profile topics.

## 4. Prices
- [ ] Pyth entitlement for US equities on every listed symbol (`PYTH_API_KEY`). The unofficial Yahoo feed is for testnet only.
- [ ] Re-run `pnpm backtest:gaps` and recalibrate closed-market spreads for the listed symbols.

## 5. x402
- [ ] Set `X402_FACILITATOR_URL` to a mainnet facilitator. There is no mainnet default.
- [ ] Choose a market HBAR-USD source for `X402_HBAR_ORACLE_URL` (off by default on mainnet; the network exchange rate is used instead).
- [ ] Review the spending caps `X402_MAX_PER_PAYMENT_TINYBARS` and `X402_MAX_DAILY_TINYBARS`.

## 6. Web app
- [ ] `VITE_HEDERA_NETWORK=mainnet`. Users connect their own browser wallet (chain 295); the test-funds endpoint is testnet only and returns an error on mainnet.
- [ ] Set `SESSION_SECRET` on the agent (otherwise one is generated into `data/session-secret`) and keep it out of backups that others can read.
- [ ] `PUBLIC_URL` on the agent so the agent card and profile carry the public address.

## 7. Turn it on
1. `HEDERA_NETWORK=mainnet`, `config/mainnet.json` in place, keys loaded.
2. `pnpm setup:identity` to create the ledger and profile topics and publish the HCS-14 profile.
3. Start read-only (no `ALLOW_MAINNET_EXECUTION`) and check quotes, books and the signal against the testnet behaviour.
4. Set `ALLOW_MAINNET_EXECUTION=true`, with small vault capital and tight limits first.
