# Agentic equities on Hedera: hackathon shortlist

**Recommendation: build Bellwether, a paid equity execution and risk agent.** Sell useful decisions to independent agents, pay for inputs from the agent's own account, and demonstrate guarded equity trades on Hedera testnet. Real service revenue gives a stronger Most Profitable story than appreciation in builder-minted stock tokens.

Prepared December 1, 2026. Read `hackathon-brief.md` first and skimmed `grok-prompt.md`. This is ideation only. **Internet access was available through web tools**, so the audit below uses primary sources; some ETHGlobal details were accessible only through indexed official pages. Published documentation is distinguished from a working integration: no transactions or endpoint compatibility tests were performed.

## 1. Seven distinct project ideas

**Prize shorthand:** **P** = the brief's Most Profitable Agent; **D** = its Smartest DeFi Agent. Their detailed rules remain provisional; see section 4. **ENS** and **Uniswap** mean potential additional submissions after their actual requirements are published, not established qualification. Scores measure a bounded seven-day MVP: 5 = highly feasible, 1 = research project.

For every P entry, the minimum economic evidence should be an independent customer payment and an actual input purchase from the agent's own Hedera account. For every D entry, show a completed Hedera DeFi action; a recommendation, refusal, or HCS message alone is insufficient under the brief. Budget for a public repo, explanatory README, and a video under five minutes. None of these concepts targets the brief's prior-project continuity track or Tachi's Bitcoin Signet track.

### 1) Bellwether — paid equity execution and risk controller

**Pitch:** Other agents hire Bellwether to decide whether, when, and how to execute a stock-token order without trading against stale or misleading information.

- **Agent loop:** Accept a bounded customer mandate; inspect executable quotes, reference-price freshness, market session, inventory, and relevant news. Decide to execute, slice, defer, or reject. Buy additional information only when it could change the decision. Execute an allowed equity swap from a capped testnet account.
- **External revenue:** Independent portfolio or trading teams pay an illustrative $0.10 per assessment. The paid output includes current equity-risk evidence usable in their own application; the mock trade demonstrates execution. Customers use their own funds, without reimbursement or reciprocal purchases.
- **Spending:** Price/news procurement, inference, Hedera transactions, HCS records, and hosting. Cache shared inputs across customers and stop buying inputs when the operating reserve is reached.
- **Hedera services:** HTS mock equities; Hedera Agent Kit with restricted execution tools; SaucerSwap testnet; HCS decision/payment references; Blocky402 x402 on testnet. Use verified native Hedera payments for real fees if mainnet facilitation remains unavailable. HCS-14 identity is optional.
- **Tracks:** P + D are the primary targets. ENS can provide actual service discovery. Uniswap is conditional on a working v4 execution guard on a supported EVM testnet.
- **Winning demo:** Another team's agent pays; Bellwether purchases an input, rejects an apparent discount based on a stale reference, then executes a valid testnet equity trade. Finish with real operating profit and its receipts.
- **Feasibility:** **5/5**, with two equities, one venue, and one paid endpoint.
- **Main technical risk:** Confusing a reference stock price with the executable token price, especially after session or corporate-action adjustments.

### 2) GapMaker — market-session-aware equity liquidity agent

**Pitch:** An equity market maker that changes liquidity and inventory policy when the underlying market's information quality changes.

- **Agent loop:** Classify the session and incoming events; choose liquidity range, inventory limits, and whether to withdraw liquidity. Spend on fresh data and rebalance only when the expected benefit exceeds costs. Use SaucerSwap V2 liquidity management for the MVP rather than building an exchange.
- **External revenue:** Fees or spread from independent traders using the agent's liquidity. Real profitability requires real, independently demanded trades in verified assets. Builder swaps and mock-token fees demonstrate mechanics but do not establish cash profit.
- **Spending:** Oracle updates, inference, rebalancing fees, and inventory losses. Report adverse selection and mark-to-market inventory changes alongside earned fees.
- **Hedera services:** HTS equity pairs, SaucerSwap, Agent Kit, price feeds, HCS inventory/risk decisions. Optional Blocky402 data purchases and HCS-14 identity.
- **Tracks:** D first; P only with genuine external economic flow. ENS can identify the maker. Uniswap has a natural optional extension through a session-sensitive v4 fee hook.
- **Winning demo:** A staged after-hours earnings shock arrives. The agent reduces exposed liquidity before accepting further flow, then re-enters after fresh prices arrive. Compare against a static LP using the same disclosed replay.
- **Feasibility:** **3/5**; real profitable stock liquidity is substantially harder than the testnet demonstration.
- **Main technical risk:** Adverse selection during stale-price periods can overwhelm spread income.

### 3) NAV Scout — executable premium/discount convergence agent

**Pitch:** An agent that distinguishes a tradable stock-token mispricing from an attractive-looking number that cannot be monetized.

- **Agent loop:** Normalize stock exposure per token; compare executable bids and asks across two routes; account for fees, settlement time, inventory, and any accessible redemption or hedge. Execute only when the net opportunity survives those checks. Start with the same mock HTS claim in two testnet pools.
- **External revenue:** Realized spread against independent liquidity providers offering different executable prices. A mainnet version needs actual compatible venues and inventory; a profitable loop between builder-seeded mock pools remains simulated.
- **Spending:** Quotes, reference data, inference, transaction fees, and inventory financing where applicable.
- **Hedera services:** HTS, SaucerSwap pools/routing, HCS opportunity-versus-rejection records, Agent Kit, oracle/reference data. SODAX is an optional mainnet route after verification.
- **Tracks:** D; P conditionally. ENS can identify route providers. Uniswap requires an actual compatible Uniswap execution leg; a price comparison alone is a weak submission.
- **Winning demo:** Reject a supposed 5% discount because the reference uses the wrong share multiplier, then execute a real testnet convergence trade across two pools with matching claims.
- **Feasibility:** **2/5** for a credible real-market version; **4/5** for a clearly labeled two-pool sandbox.
- **Main technical risk:** No accessible convergence mechanism: nonfungible claims, restricted redemption, unavailable shorting, or slow cross-network settlement.

### 4) SplitKeeper — corporate-action reconciliation agent

**Pitch:** A paid operations agent that keeps stock-token portfolios and trading instructions correct through splits, dividends, and issuer-specific accounting changes.

- **Agent loop:** Retrieve an authoritative event and the token issuer's treatment; extract effective dates and economic adjustments; compare them with portfolio/order state. Flag ambiguity, invalidate unsafe pending intents, and size an independently requested testnet order using the corrected economic units.
- **External revenue:** Wallet teams, portfolio tools, or other agents pay an illustrative $0.50 for an event reconciliation and machine-readable evidence package. This is an independently useful service even before production trading integration.
- **Spending:** Event data, document extraction/inference, network fees, and HCS attestations. Do not fund supposed customer dividends from the agent's treasury and call them yield.
- **Hedera services:** HTS demonstration tokens; HCS event provenance and decisions; Agent Kit; SaucerSwap for the resulting trade; x402 procurement where supported. Optional HCS-14 identity.
- **Tracks:** P + D if paid reconciliation and a completed trade are both shown. ENS can resolve the reconciler and signed event endpoint. Uniswap is conditional on a substantive split-aware execution hook.
- **Winning demo:** A staged 4-for-1 underlying split creates an apparent 75% reference-price crash. The agent identifies the exposure adjustment, prevents a bogus dip-buy, then fills a customer order using the corrected share-to-token conversion. The split itself does not justify rebalancing.
- **Feasibility:** **4/5**, restricted to one split treatment and one dividend treatment.
- **Main technical risk:** Applying the underlying corporate action twice, or assuming an issuer's adjustment automatically propagates into its Hedera representation.

### 5) EquityShield — stock-collateral risk and repayment agent

**Pitch:** A borrower-paid guardian that reduces equity-backed debt before stale prices or opening gaps create liquidation risk.

- **Agent loop:** Monitor collateral, debt, oracle freshness, event exposure, and cash reserves. Choose to repay, reduce exposure, or request more collateral within a predefined mandate. The bounded demonstration uses a disclosed testnet lending sandbox if no usable equity market exists.
- **External revenue:** Independent borrowers or lending teams pay a monitoring subscription and a disclosed intervention fee. Their posted collateral and debt repayments are not agent revenue.
- **Spending:** Monitoring/data, inference, execution fees, and any keeper transactions.
- **Hedera services:** HTS equity collateral, HCS risk decisions, Agent Kit, oracle feeds, and SaucerSwap for conversions. Bonzo is conditional on proving that the required market is operating and accepts the asset; current published incident information makes it unsuitable as a default dependency.
- **Tracks:** D; P with paying customers. ENS can identify borrower mandates. No strong Uniswap fit in the MVP.
- **Winning demo:** A staged overnight gap threatens a sandbox loan. The guardian uses a preauthorized reserve to repay on Hedera and restores the displayed health factor, with before/after transaction evidence.
- **Feasibility:** **2/5** because lending infrastructure and supported collateral are unresolved.
- **Main technical risk:** No accessible lending market for the stock token, compounded by unsafe or stale collateral valuation.

### 6) Opening Bell — agent-to-agent equity order auction

**Pitch:** An execution agent crosses compatible equity orders from independent agents and routes remaining demand to a DEX.

- **Agent loop:** Collect expiring, signed orders; compare net execution from crossing versus a DEX; select compatible fills; settle under price and size constraints. AI handles mandate interpretation and route selection; settlement checks remain deterministic.
- **External revenue:** Independent traders pay a disclosed solver fee for useful aggregation/execution. With mock settlement, charge real money only for the real routing service and label simulated trading savings separately.
- **Spending:** Price discovery, order evaluation, settlement, and any independently provided quote service.
- **Hedera services:** HTS equities, Hedera settlement transactions/contracts, HCS auction receipts, Agent Kit, and SaucerSwap residual execution. Optional Blocky402 service billing and HCS-14 identities for participants.
- **Tracks:** D + conditional P. ENS is particularly natural for resolving counterparties and quote endpoints. Uniswap is conditional on executing residual demand through genuine Uniswap infrastructure in a separately labeled EVM demonstration.
- **Winning demo:** Two outside teams submit opposing equity orders. The agent crosses compatible volume, routes the remainder, and shows net execution against a contemporaneous executable benchmark.
- **Feasibility:** **3/5**, limited to two counterparties, one equity, and expiring orders.
- **Main technical risk:** Preventing stale-order fills and partial-settlement failures while obtaining enough opposing demand.

### 7) BasketPilot — mandate-driven equity treasury agent

**Pitch:** A paid portfolio agent that translates an equity mandate into bounded rebalances and maintains cash for expenses and market gaps.

- **Agent loop:** Interpret a mandate, check issuer exposure and economic units, compare turnover costs with allocation drift, and execute only justified rebalances. Use AAPL, NVDA, and cash for the MVP; exclude leverage.
- **External revenue:** Independent portfolio owners or other teams pay a small subscription for live mandate monitoring and rebalancing plans. Custodial deposits and investment gains belong to the customer and are excluded from service revenue.
- **Spending:** Data, inference, transaction fees, and periodic portfolio reconciliation.
- **Hedera services:** HTS portfolio assets, SaucerSwap, Agent Kit, HCS mandate/decision history, and reference feeds. Optional x402 inputs and HCS-14 identity.
- **Tracks:** D + P with independent subscriptions. ENS can resolve a portfolio mandate and agent endpoint. Uniswap requires a substantive additional execution integration, so it is a lower-priority fit.
- **Winning demo:** A customer changes the mandate to cap NVDA exposure. The agent explains the cheapest compliant rebalance, executes it on Hedera testnet, and reconciles the resulting holdings and cash reserve.
- **Feasibility:** **4/5**.
- **Main technical risk:** Incorrect exposure normalization or excessive turnover caused by treating noisy prices as meaningful allocation drift.

## 2. What stock tokens can honestly demonstrate

### Use mock equities plus a real service business as the default

| Approach | What to demonstrate | Limitation / decision |
| --- | --- | --- |
| **Mock HTS equities on Hedera testnet** | Mint clearly named `mAAPL` and `mNVDA`, obtain timestamped real reference data, seed a test-dollar pair, and complete genuine on-chain DeFi transactions. | These have no stock backing or cash redemption. Their strategy P&L is simulated. Recommended default for D, subject to final rules. |
| **Real Hedera service payments alongside the mock market** | Independent customers buy useful live equity-risk or corporate-action work; the agent purchases an actual input and pays operating expenses. | Report cash economics separately from testnet trades. This is the recommended P route, subject to confirmation that the final rules permit this combination. |
| **Small mainnet equity position** | After eligibility, identifiers, and routing are verified, demonstrate one tightly capped buy and sell, for example within a $5–$25 position budget if minimums permit. | A quote or wallet balance is insufficient. Require successful settlement, actual sellability, all-in costs, and correct issuer exposure. Optional, not on the critical path. |

HashPack's October 8 announcement confirms live stock trading through SODAX for AAPL, NVDA, TSLA, and SPY. SODAX separately describes HTS representations with ERC-20 compatibility. That supports a mainnet exploration path; it does not prove that your chosen token, account, SDK, or SaucerSwap pool will work. [HashPack launch](https://www.hashpack.app/post/hashpack-stock-trading-goes-live-through-sodax-with-tokenized-aapl-nvda-tsla-and-spy), [SODAX/SaucerSwap announcement](https://www.sodax.com/news/sodax-and-saucerswap-partner-for-cross-network-swaps-and-robinhood-stocks).

**Day-one asset checks:** Record issuer, chain, HTS ID/EVM address, decimals, exposure multiplier, token-association requirements, permissions, and actual buy/sell routes. Check route API access and quote expiry. A newly minted HTS ticker is not an authentic Robinhood asset. No verified stock-token testnet inventory was established in this research; plan to create demonstration assets.

For testnet execution, existing SaucerSwap integrations document both testnet routers and token/quote tools. Still verify pool creation, liquidity access, and quoting for your tokens during the first day. If the public API cannot discover a new pool, direct supported contract interaction may be necessary. [Hedera SaucerSwap plugin](https://github.com/hedera-dev/hak-saucerswap-plugin).

**Data fallback:** Select one provider and two exact equity identifiers. Confirm the feed's network, update costs, timestamps, confidence, and session coverage. If an on-chain equity feed cannot be integrated promptly, use an explicitly identified off-chain source and record its evidence hash on HCS. HCS proves when evidence was recorded; it does not authenticate an arbitrary publisher's price.

### Market hours are the product opportunity

Track four separate states: **token transfers, DEX execution, reference-market price availability, and issuer mint/burn or redemption access**. They need not share a calendar. Robinhood documents a separate tokenization window and per-asset trading capabilities; end-user on-chain trading can continue outside that window. [Robinhood stock-token documentation](https://docs.robinhood.com/chain/stock-tokens/).

Regular U.S. price discovery remains centered on 09:30–16:00 ET. In December that is 20:00–02:30 IST, crossing midnight. There is also a timely complication: Nasdaq describes a planned December 6, 2026 transition toward 23/5 trading, subject to readiness and approvals. Recheck actual activation and feed support; avoid hard-coding a simplistic weekday/weekend switch. [NYSE hours](https://www.nyse.com/trade/hours-calendars), [Nasdaq session plan](https://www.nasdaq.com/articles/data/nasdaqs-global-and-us-trading-sessions).

The useful agent behavior is choosing whether information is good enough for a particular action. During an unsupported session, label the reference as last close or last valid update, widen uncertainty, shrink exposure, defer execution, or buy additional evidence. Pyth explicitly warns that current prices are not guaranteed and that session, freshness, and confidence require checks. [Pyth best practices](https://docs.pyth.network/pro/best-practices).

Earnings and weekend news are excellent inputs for buying more information or reducing risk. They are insufficient evidence for a precise new fair value. Use clearly labeled historical replays or staged scenarios when no relevant live event occurs during the week; retain at least one live-data decision and actual Hedera action.

### Corporate actions require issuer-specific economic units

Distinguish raw token balance, represented shares, and cash entitlements. Robinhood's current documentation describes a multiplier for splits and dividends while raw balances remain unchanged; its oracle incorporates that adjustment. Confirm how the Hedera representation carries those economics. [Issuer multiplier documentation](https://docs.robinhood.com/chain/stock-tokens/).

For the mock market, explicitly define one accounting model. A 4-for-1 split can turn one $400 share into four $100 shares, or update shares-per-token while preserving raw token balance. Neither creates profit. For dividends, distinguish declaration, ex-date, record date, and payment date; model the issuer's actual treatment rather than assuming a cash payout. Any test-dollar distribution needs a disclosed demonstration reserve.

Where pricing starts from an underlying-share feed, use:

**Reference value per token = represented shares per token × underlying reference price + transferable cash entitlement attached to the token.**

Apply adjustments once. If the issuer's token-price feed already includes a multiplier or reinvested distribution, adding it again fabricates value. A dividend owed separately to a prior holder belongs in that holder's portfolio receivables, not the token's current value. SplitKeeper's advantage is detecting these mismatches before another agent trades.

### NAV premium/discount is a signal, not automatically arbitrage

Calculate premium or discount using matching economic units, timestamp, and dollar conversion. An oracle midpoint is a reference estimate; executable NAV capture requires accessible redemption, a hedge, or a buy-cheap/sell-rich path for equivalent claims.

Require expected proceeds to exceed acquisition cost, both spreads, network/route fees, financing, and a settlement-risk buffer. Restricted minting, an inaccessible broker short, or a weekend last-close reference can leave an unhedged position. A two-pool mock arbitrage illustrates execution; it does not prove a real equity-token profit opportunity.

### Keep two books

**Real service operating profit = external customer fees − refunds − inference − data − transaction/facilitator fees − hosting and other incurred operating costs.**

Disclose startup capital separately. Exclude founder top-ups, grants, faucet tokens, customer deposits, and mock appreciation from revenue. Show free credits or sponsored expenses separately, with an unsubsidized cost estimate. If receipts are in HBAR, record the valuation timestamp and separate currency gains from service margin.

The second book contains **simulated equity strategy performance**, including fees, inventory valuation, and baseline comparisons. Label every transaction's network. A finite period without top-ups supports a measured operating claim, not a promise of indefinite profitability.

## 3. Top two and build plan

| Rank | Choice | Why it has the best odds |
| --- | --- | --- |
| **1** | **Bellwether** | Combines a reachable paid-service business with a substantive equity decision and Hedera execution. Other teams can consume one endpoint. Its operating economics can be demonstrated without requiring profitable market exposure or issuer redemption. |
| **2** | **SplitKeeper** | More distinctive equity-specific reasoning and a highly legible demo. Issuer terms plus corporate-action evidence provide meaningful AI work. Its weakness is a narrower buyer population and event/accounting integration risk. |

Bellwether should absorb only enough corporate-action awareness to avoid obvious unit errors. SplitKeeper remains a distinct alternative business selling reconciliation evidence. GapMaker is the better alternative if the team already has liquidity-management experience and verified outside trading flow; otherwise inventory and infrastructure dilute the seven-day effort.

**Bellwether scope:** Two equities, one reference provider, one Hedera execution venue, one paid assessment endpoint, one HCS audit topic, and one economics dashboard. Let AI select among bounded actions and decide when further evidence is worth buying. Enforce permitted assets, size caps, allowances, minimum output, quote expiry, and cash reserves deterministically.

Illustrative target, not a forecast: **30 useful assessments × $0.10 = $3 revenue**. If measured data, inference, chain, and hosting costs total $1.50 for the same interval, report $1.50 operating profit. Show actual receipts and all costs. Three independent paying teams and a repeat customer are more persuasive than a large founder-funded balance. If no independent buyer materializes, prioritize D and describe P as unqualified.

The strongest evidence includes a short rationale, the alternatives considered, and the resulting action. Compare against a simple last-reference execution policy on disclosed scenarios, including cases where Bellwether correctly trades and cases where it correctly waits. Do not report a hypothetical avoided loss as realized revenue.

### December 3–10

December 3–10 spans seven elapsed days and eight labeled dates. Treat December 3–9 as build days and December 10 as submission buffer. Assign one person to Hedera/execution, one to data/decisions, and one to product/economics/customer integration; a fourth owns integration QA, sponsor additions, and demo production.

| Date | Work and concrete exit condition |
| --- | --- |
| **Thu Dec 3** | Confirm published rules, submission timezone, allowed networks/assets, and track stacking. Find two independent teams with a concrete need for the paid output. Verify data access, mock-token/pool path, and payment method. Identify an actual input supplier that can accept payment from the agent. Spend at most half a day investigating real stock routing before committing to mocks. |
| **Fri Dec 4** | Complete a guarded mock-equity swap on Hedera testnet. Establish the agent's accounts and separate operating ledger. Demonstrate an external service receipt and an actual paid input, using native mainnet payments if necessary. Capture fresh market data before the weekend. Exit: settlement and procurement work independently. |
| **Sat Dec 5** | Connect the full earning → purchasing evidence → deciding → executing → recording loop. Add stale-price, wrong-token, insufficient-cash, and expired-quote cases. Record HCS references linking jobs, inputs, and execution receipts. Exit: one end-to-end job survives a retry without duplicate billing or trading. |
| **Sun Dec 6** | Rehearse a labeled news/stale-reference scenario and an ordinary successful trade. Check whether the announced Nasdaq session change actually activates and whether the chosen feed supports it. Add caching and evidence-purchase budgeting. Exit: session handling follows observed metadata rather than an assumed schedule. |
| **Mon Dec 7** | Run live regular-session jobs and obtain repeat external usage. Show both a justified refusal and a completed equity trade. Check exposure, slippage, and resulting balances against the mandate. Exit: real economic receipts and usable decision evidence across multiple jobs. |
| **Tue Dec 8** | Reconcile all expenses and establish a no-top-up observation window. Add functional ENS discovery if sponsor rules support it. Consider a Uniswap extension only once the core evidence is complete; cap that experiment at half a day. Exit: economics dashboard matches receipts, and optional work has not broken the Hedera flow. |
| **Wed Dec 9** | Freeze features. Exercise failure recovery, duplicate requests, stale inputs, and exhausted budgets. Record a roughly 4½-minute demo; finish the public README, architecture, economic model, decision policy, and network-labeled transaction links. Exit: an outsider can understand and reproduce the submission. |
| **Thu Dec 10** | Submit ahead of the official deadline in its stated timezone. Verify public repo/video links and prize selections. Preserve the final ledger and let the agent continue only within its earned operating budget. Exit: submitted artifacts and verifiable evidence remain available. |

**Payment fallback:** Blocky402's current API reference documents x402 v2 testnet support while listing mainnet as coming soon. Use its supported testnet flow for the protocol demonstration. For real receipts and input purchases, a receipt-verified native Hedera invoice is a practical fallback; describe it accurately rather than calling it mainnet Blocky402. If no input supplier can actually be paid, the intended P evidence remains incomplete. [Blocky402 API reference](https://blocky402.com/docs/api-reference/).

**ENS extension:** Resolve an agent subname to its service URL, signing key, and chain-qualified Hedera account through actual ENS records. Another team's client should discover the endpoint through resolution, then verify the signed response. This creates a functional dependency on ENS; writing an `.eth` string in the UI does not. Use the currently supported resolver/network, since ENS documentation now distinguishes ENSv1 and ENSv2. [ENS resolution](https://docs.ens.domains/resolution/), [ENS text records](https://docs.ens.domains/web/records/).

**Uniswap extension:** Reuse a signed, expiring Bellwether risk snapshot in a genuine v4 hook on a supported EVM testnet, with mock ERC-20 equities. Demonstrate enforcement against stale or disallowed-session execution and an accepted swap after a valid update. Bind snapshots to the chain, pool, asset units, signer, and expiry. This is a separate test deployment; no bridge or equivalence with an HTS balance is implied. The hook's trusted signer and availability assumptions must be visible. Confirm that this meets the eventual prize rules before spending build time. [Uniswap hooks](https://developers.uniswap.org/docs/protocols/v4/concepts/hooks), [official deployments](https://developers.uniswap.org/docs/protocols/v4/deployments).

**Five-minute demo sequence:** independent agent discovers and pays → Bellwether pays for evidence → identifies a misleading equity quote → makes a bounded decision → executes a valid Hedera equity trade → shows HCS rationale, HashScan receipts, and separately labeled real service profit and simulated portfolio results.

## 4. Brief audit: verified, provisional, and outdated claims

**Labels:** **Externally verified** means supported by a primary source retrieved in this review, not tested operationally. **Verified-from-brief-only** means a supplied planning assumption without independent confirmation. **Outdated/incomplete** means newer information changes the implementation decision. Absence of published detail is not proof the brief is false.

| Claim | Status and implication |
| --- | --- |
| **December 3–10, 2026; async/build from anywhere** | **Externally verified.** ETHGlobal lists an async event and Hedera's calendar explicitly gives these 2026 dates and a virtual format. No basis to change the year. [ETHGlobal events](https://ethglobal.com/events), [Hedera events](https://hedera.com/events/). |
| **$50k+ overall; listed sponsor pools** | **Partly externally verified.** The official prize page lists Hedera $15,000, ENS $5,000, Uniswap Foundation $5,000, and Tachi $1,750: **$26,750** in sponsor pools. The brief's $50k+ headline is not reconciled by that subtotal; finalist awards or other funding could explain the difference. [Official prizes](https://ethglobal.com/events/agenticmarkets/prizes). |
| **Named Hedera tracks, $7k/$7k/$1k, requirements, bonuses, and continuity restriction** | **Verified-from-brief-only.** The retrieved official prize listing still says details are coming soon. Treat the named categories, payment/action minimums, five-minute limit, and allocation as provisional until confirmed. Also, the brief's $7k is a track pool: its proposed first prize is $4k, not $7k per winner. [Hedera prize page](https://ethglobal.com/events/agenticmarkets/prizes/hedera). |
| **Finalist payments** | **Externally verified; brief incomplete.** Official top-ten terms give per-person cash of 250 USDC for solo/duo and 1,000 USDC for teams of 3–5. Travel support is additionally 250 USDC per duo member or 500 per member of a 3–5-person team, for an eligible later ETHGlobal event. [Finalist table](https://ethglobal.com/events/agenticmarkets/prizes). |
| **Stack Hedera, ENS, and Uniswap; possibly both Hedera tracks** | **Verified-from-brief-only for this event.** Another official 2026 ETHGlobal rule set permits three partner selections, with multiple tracks under one partner counting as one. That supports the proposed selection pattern, not eligibility here or guaranteed multiple payouts. [General comparison: New York rules](https://ethglobal.com/events/newyork2026/info/details). |
| **ENS identity and unspecified Uniswap integration qualify** | **Unverified.** Their event pages still have unpublished details. Functional name resolution is a sensible ENS proposal; a real Uniswap hook is a sensible technical proposal. Neither is a confirmed prize requirement. SaucerSwap's Uniswap-derived design does not establish Uniswap prize eligibility. [ENS prize page](https://ethglobal.com/events/agenticmarkets/prizes/ens), [Uniswap prize page](https://ethglobal.com/events/agenticmarkets/prizes/uniswap-foundation). |
| **Hedera is the main chain and stocks are the event's mandatory theme** | **Verified-from-brief-only as an event-wide claim.** Use these as this team's project constraints. The retrieved event information does not establish a requirement that all entrants build equities on Hedera. |
| **Robinhood stock tokens reachable through HashPack since October** | **Externally verified as a published launch claim.** HashPack gives October 8 and the four listed tickers. Its announcement does not supply all integration details or prove present account eligibility. [HashPack launch](https://www.hashpack.app/post/hashpack-stock-trading-goes-live-through-sodax-with-tokenized-aapl-nvda-tsla-and-spy). |
| **Unclear whether Hedera stock representations are HTS** | **Outdated/incomplete.** SODAX's September announcement explicitly describes HTS assets with ERC-20 compatibility. Actual identifiers, permissions, multiplier propagation, and usable liquidity still need verification. [SODAX/SaucerSwap](https://www.sodax.com/news/sodax-and-saucerswap-partner-for-cross-network-swaps-and-robinhood-stocks). |
| **Backed 1:1; redemption planned** | **Oversimplified/unverified.** Current issuer documentation describes RHJ debt securities giving economic exposure rather than shareholder rights, and restricted primary issuance. Do not infer universal one-token/one-share accounting or user-accessible redemption. Custody/backing and exact redemption terms require the applicable issuer documents. [Robinhood documentation](https://docs.robinhood.com/chain/stock-tokens/). |
| **Bonzo is an immediately usable lending dependency** | **Outdated/incomplete.** Bonzo's July 11, 2026 incident report states Lend was paused; its November 12 update describes a recovery portal. Recovery does not establish reopened lending or equity collateral support. Verify current state before selecting it. [Incident report](https://bonzo.finance/blog/bonzo-lend-incident-report-oracle-provider-exploit), [November recovery update](https://bonzo.finance/blog/bonzo-lend-recovery-portal-launch). |
| **Blocky402 implies ready mainnet x402** | **Unverified; documentation cautions otherwise.** The current API reference lists mainnet as coming soon and documents a v2 wire format. Pin compatible releases and verify supported networks rather than copying older v1 examples. [Blocky402 API reference](https://blocky402.com/docs/api-reference/). |
| **Supra/Pyth/Chainlink “on Hedera” guarantees equity feeds on the chosen network** | **Partly verified, overly broad.** Pyth documents Hedera support; Supra lists Hedera deployments; Chainlink's changelog lists Hedera Data Streams. Exact product, ticker, testnet/mainnet coverage, session, freshness, and pricing remain separate checks. [Pyth Hedera announcement](https://www.pyth.network/blog/pyth-price-feeds-launch-on-hedera), [Supra networks](https://docs.supra.com/oracles/data-feeds/pull-oracle/networks), [Chainlink changelog](https://docs.chain.link/changelog). |
| **Simple market-hours-versus-24/7 story remains sufficient** | **Outdated/incomplete.** Nasdaq's planned December 6 session expansion falls inside the build week and is explicitly conditional. Observe actual venue/feed state. A supported overnight session still does not guarantee weekend minting or redemption. [Nasdaq plan](https://www.nasdaq.com/articles/data/nasdaqs-global-and-us-trading-sessions). |
| **ERC-8004 / HCS-14 are interchangeable ready-made identity services** | **Incomplete.** ERC-8004 defines registries; HCS-14 defines interoperable agent identification. Verify deployed registries and resolution tooling separately. Neither an identifier nor an HCS ledger proves commercial demand or profitable economics. UCP/directory availability is also unverified. [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004), [HCS-14 specification](https://github.com/hiero-ledger/hiero-consensus-specifications/blob/main/docs/standards/hcs-14/index.md). |
| **Resource links are usable and current** | **Landing pages/repositories verified, runtime compatibility untested.** The Agent Kit repo, Scaffold HBAR documentation, Hedera Skills repo, code snippets repo, and Blocky402 docs were reachable through web tools. Freeze compatible versions only after a working smoke test during the build. [Agent Kit](https://github.com/hashgraph/hedera-agent-kit-js), [Scaffold HBAR](https://docs.hedera.com/solutions/tools/scaffold-hbar), [Hedera Skills](https://github.com/hedera-dev/hedera-skills), [code snippets](https://github.com/hedera-dev/hedera-code-snippets). |

Several direct ETHGlobal page requests returned access errors, so the prize audit uses indexed official content where necessary. Recheck the event's published details at kickoff; build and revenue claims should follow those rules rather than this provisional brief.
