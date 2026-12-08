# Moving ClosedBell to mainnet

ClosedBell runs on Base Sepolia with test stock tokens. The code is network-aware, and every path that signs or moves value is behind one gate, `executionBlocked()` in `apps/agent/src/config.ts`. A Base mainnet process without `ALLOW_MAINNET_EXECUTION=true` serves quotes, books and the paid signal, but refuses to settle fills, pay out of the vault, rebalance or run the risk loop.

Work through this list in order. Nothing here is optional for real money.

## 1. Audit
- [ ] Independent review of `contracts/src/ClosedBellDesk.sol` (fill, deposit, withdraw, escrow, issuer window, replay protection) and `CBToken.sol` (permit).
- [ ] Review `apps/agent/src/dealer/fill.ts` (reservations, one fill per quote, settlement recovery), `src/vault/` (NAV, deposit and withdrawal, journal), `src/dealer/risk.ts` (limits, loss stop, rebalances) and `src/base/chain.ts` (the serialized sender).
- [ ] Review the taker SDK `src/sdk/client.ts`: it must only ever sign a permit for the quote's amount with the desk contract as spender. Mainnet takers pass their own pinned `Deployment`.
- [ ] Threat model the HTTP API: rate limits per IP and per address in front of `/api/quote`, `/api/fill` and `/api/permit`; `ADMIN_TOKEN` on admin routes.
- [ ] Fix every finding, then re-run the tests and `risk:smoke` on Base Sepolia.

## 2. Assets and the issuer
- [ ] Replace the test stock tokens with real, issuer-backed tokens, listed in `config/base.json`.
- [ ] Replace the issuer window (`ClosedBellDesk.issuerTrade` and `src/dealer/issuer.ts`, Base Sepolia only) with the issuer's real creation and redemption process. Until then, rebalancing is off on mainnet and inventory limits must be tight.
- [ ] Replace cbUSD with a real stablecoin (for example USDC on Base) and set its decimals in the config.
- [ ] Legal review: offering quotes in tokenized securities is regulated in most jurisdictions.

## 3. Keys
- [ ] Operator key in an HSM or KMS, not in `.env`. Keep only a small ETH float on it for gas.
- [ ] Contract owner (listing stocks, changing the operator) on a separate key or multisig.
- [ ] A separate key for x402 spending, with a small USDC float only.

## 4. Prices
- [ ] Pyth entitlement for US equities on every listed symbol (`PYTH_API_KEY`). The unofficial Yahoo feed is for testnet only.
- [ ] Re-run `pnpm backtest:gaps` and recalibrate closed-market spreads for the listed symbols.

## 5. x402
- [ ] Set `X402_FACILITATOR_URL` to a mainnet facilitator and the network to `eip155:8453`.
- [ ] Review the spending caps per payment and per day.

## 6. Web app
- [ ] Users connect their own browser wallet on Base (chain 8453); the test-funds endpoint is testnet only.
- [ ] Set `SESSION_SECRET` on the agent (otherwise one is generated into `data/session-secret`) and keep it out of backups that others can read.
- [ ] `PUBLIC_URL` on the agent so the agent card carries the public address.

## 7. Turn it on
1. `NETWORK=base`, `config/base.json` in place, keys loaded.
2. Start read-only (no `ALLOW_MAINNET_EXECUTION`) and check quotes, books and the signal against the testnet behaviour.
3. Set `ALLOW_MAINNET_EXECUTION=true`, with small vault capital and tight limits first.
