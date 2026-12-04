# Debate outcome — Codex vs Grok, round 1

Sources: brainstorm-codex.md, brainstorm-grok.md, debate-r1-codex.md, debate-r1-grok.md.

## Where they converged
- Product: a **paid, session-aware stock-token execution desk** on Hedera. Other agents/people pay per job → agent buys its own evidence → decides → SaucerSwap testnet trade on mock HTS equities (mAAPL, mNVDA) → HCS decision log.
- Two books: real operating P&L (fees − inference − data − tx − hosting) vs labeled simulated strategy P&L. Founder top-ups never count as revenue.
- Deterministic rails (assets, size caps, quote TTL, cash reserve, min output); LLM picks from a closed action set and never holds raw keys.
- Corporate-action unit check (Robinhood multiplier) as a guardrail, not a second product.
- Native HBAR invoice fallback for real revenue (Blocky402 mainnet "coming soon"); x402 on testnet.
- Cut: market making, lending/Bonzo, cross-chain arb, mainnet Robinhood routing on critical path.
- ENS: yes, real resolution only, after the core loop works, ≤ half day. Uniswap: skip unless published rules fit.
- Demand is the real risk. If no non-builder payer by Mon Dec 7, compete on Smartest DeFi only.

## Disagreements and calls
| Issue | Codex | Grok | Call |
|---|---|---|---|
| Framing | General execution desk | Weekend/after-hours specialist | Session-aware execution desk; weekend is the launch + demo story, but it must earn on weekdays too |
| Refusal | Necessary, not sufficient | Not sufficient alone | Agreed — decision must transform the order |
| Killer decision | Partial fill ($25 of $100) under a premium cap after reconciling split units | Sat: buy evidence, convert to contingent open plan; Mon: first slice fills, abort rest + refund | Merge: Sat → contingent plan on HCS; Mon → partial fill within cap, remainder deferred/aborted with refund. Split-units catch as a 20-sec guardrail clip |
| Buying evidence | Only when it can flip the decision | Buy news to justify refusal | Codex: value-of-information gate — never pay just to explain a hard-rule refusal |
| "Pay for after-hours mode" | Payment can't fix stale data | Proposed it | Codex is right; drop it. Mandate can change limits, never evidence requirements |
| Name | Bellwether | ClosedBell | User's call (note: "bellwether stock" is a real market term, contrary to Grok's jab) |

## Revenue plan (non-builder counterparties)
1. **Be other teams' paid vendor** — paying for data via x402 is *their* Smartest-DeFi extra point; our earning from other agents is *our* Most-Profitable extra point. One-curl integration, signed result + HCS id. Target 3 teams by Fri, 1 repeat by Mon.
2. **Public pay-per-snapshot tape** — signed {cash last, token quote, age, session, confidence} for anyone with a wallet; weekend "is this discount real?" board in Hedera/ETHGlobal channels.
3. **Outside bot operator** — small prepaid 48h monitoring contract (session/freshness/unit-change alerts).
4. Optional: embed a "Check this order" button in another team's portfolio dashboard.

## Pre-event note
Hackathon starts Thu Dec 3. Check ETHGlobal rules on pre-written code; use Dec 1–2 for research, accounts, outreach lists, and verifying oracle/SaucerSwap testnet access rather than product code.
