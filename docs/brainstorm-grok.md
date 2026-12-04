# Agentic equities on Hedera — ideation (read-only)

Prepared from `docs/hackathon-brief.md` plus the rest of `/home/arg/projects/agenticfi` (only that brief, `grok-prompt.md`, and an existing `brainstorm-codex.md`). **No code or files were written.** **I do not have live web access in this pass**, so anything about mainnet tokens, Bonzo, Blocky402, Nasdaq hours, or sponsor rules beyond the brief is **unverified**. The sibling note claims some of those were checked against primary sources; I treat that as a hint, not a fact.

**Opinion up front.** Most Profitable is not won by a clever paper P&L on builder-minted `mAAPL`. It is won by a HashScan story a judge can read in 30 seconds: *stranger pays the agent, agent pays a vendor, books still green*. Smartest DeFi is won by a decision that only makes sense because these are **stocks**, not because you wrapped a DCA bot in an LLM. The hackathon calendar is a gift: **Thu Dec 3 → Thu Dec 10 includes a real weekend**. Build the product around that, or you are wasting the only unique property tokenized stocks have versus crypto.

Do **not** bet the farm on Bonzo, live Robinhood inventory, mainnet x402, or Uniswap/ENS rules that are still TBD. Mock HTS equities + real service cash is the honest architecture.

---

## 1. Eight ideas

Prize shorthand: **P** = Most Profitable Agent, **D** = Smartest DeFi Agent. ENS/Uniswap are *possible* stacks, not confirmed qualification. Feasibility is 7-day MVP with a small team (5 = ship it, 1 = research paper).

### 1) ClosedBell — the after-hours specialist that will not pretend stocks are crypto

**Pitch:** A named desk that other agents hire to answer one question: *is this stock-token quote information, or noise from a closed cash market?*

- **Earn / spend / act:** Customer agents pay per mandate (“buy up to X of mAAPL if the print is real”). ClosedBell pays for a session-aware reference (oracle or news), inference, and HCS. It **executes, slices, defers, or refuses**. Refusal is a first-class product: Saturday 4% “cheap” AAPL is usually a stale last close, not a gift.
- **Hedera:** HTS mocks, Agent Kit, SaucerSwap testnet swap as the DeFi action, HCS decision tape, x402/Blocky402 (or native HBAR invoice fallback), optional HCS-14/ERC-8004 identity.
- **Tracks:** **P + D**. ENS: `aapl.closedbell.eth` as the desk. Uniswap: later, a v4 hook that consumes the same session attestation.
- **External revenue:** Other hackathon teams / independent bots pay the assessment fee. Not the builder. Not “spread” on a pool you seeded yourself.
- **Killer demo:** Saturday quote looks 4% cheap → agent **pays for a news check, refuses, posts the reason on HCS**. Monday cash open → same mandate **fills on SaucerSwap**. Dashboard: weekend refusal vs Monday fill, plus real fee revenue.
- **Feasibility:** **5/5** if you freeze two tickers, one venue, one paid endpoint.
- **Risk:** Treating last NYSE print as NAV. Also: if Nasdaq really does something 23/5 during the week (unverified rumor), a naive “weekend = closed” switch will look stupid on camera.

This is the one I would bet the week on. The calendar *is* the demo.

### 2) Soft-Dollar Desk — Wall Street’s oldest bundling trick, on HashScan

**Pitch:** Research is not free; execution pays for it. The agent buys its own alpha and recoups via commission.

- **Earn / spend / act:** Client pays a disclosed commission for a bounded order. The agent **spends that HBAR** on news/x402 research and inference *only when the extra evidence could change the order*. Then it routes a SaucerSwap fill (or stands down). Classic soft-dollar loop, except the ledger is public.
- **Hedera:** HTS, Agent Kit, SaucerSwap, HCS research+fill linkage, Blocky402 both as income and as research checkout, identity optional.
- **Tracks:** **P + D**. ENS as the broker name. Uniswap only if residual flow actually hits a v4 pool.
- **External revenue:** Commissions from independent traders/agents. Subcontracting other teams’ research agents is extra-point catnip (“subcontracting agent” is literally in the brief).
- **Killer demo:** Agent receives 2 HBAR commission → immediately pays 0.3 HBAR to another team’s news agent and 0.2 to a feed → then **does not trade** because the 8-K is stale rumor. Judges see spending without a revenge trade.
- **Feasibility:** **4/5**. The economics are easy; getting a second team to be your research vendor in 48 hours is social, not technical.
- **Risk:** Looking like a chatbot with a swap at the end. If research never changes the trade, you lose D.

### 3) ADR Desk — “NVDA on Hedera is an ADR; trade the premium, not the ticker”

**Pitch:** Tokenized stock vs cash print is the oldest EM trade (ADR premium/discount). The agent’s whole brain is *units, timestamps, and whether you can actually close it*.

- **Earn / spend / act:** Computes token mid vs cash reference **in matching economic units** (shares-per-token, FX if any, fees, staleness). Executes a testnet convergence only when two *executable* venues disagree. Sells the premium/discount snapshot over x402 to other agents who should not have to rebuild that math.
- **Hedera:** Two HTS pools or SaucerSwap routes, oracles, HCS “opportunity vs rejection” log, Agent Kit. SODAX/mainnet only if day-one recon proves a real second venue (I could not verify).
- **Tracks:** **D** solid; **P** if the snapshot API has paying users. Uniswap if one leg is a real v4 pool, not “SaucerSwap is Uniswap-like.”
- **External revenue:** Paid NAV/premium API. Do **not** call mock-pool arb “profit.”
- **Killer demo:** Apparent 5% discount → agent shows the reference used pre-split units → **rejects**. Then a real two-pool discrepancy → **one testnet trade**, with all-in fees on screen.
- **Feasibility:** **4/5** labeled sandbox; **2/5** if you promise real Robinhood arb.
- **Risk:** No redemption, no short, no second venue = you are just staring at an oracle.

### 4) Tape402 — HCS as the consolidated tape; the agent is CTA, not a trader

**Pitch:** Crypto has Twitter. Equities have a tape. Publish signed, session-labeled prints and fair values; charge for the firehose.

- **Earn / spend / act:** Agent pays oracles/news, normalizes session (open / auction / closed / weekend / halt), writes `{ticker, executable bid/ask, cash last, age, confidence}` to HCS, sells snapshots and streams via x402. A thin execution arm does one SaucerSwap trade so you qualify for D.
- **Hedera:** HCS is the product, HTS+SaucerSwap for the one trade, Blocky402, Agent Kit, HCS-14 identity so the tape has a signer people can trust.
- **Tracks:** **P** first (this is a data business). **D** via the execution stub. ENS: `tape.eth` / ticker subnames. Uniswap: weak unless a hook *consumes* the tape.
- **External revenue:** Other teams’ agents subscribe because they do not want to run session logic. This is the most plausible “earn from other teams’ agents” extra-point play besides ClosedBell.
- **Killer demo:** Live HashScan topic updating as you toggle “cash open” vs “Sunday.” A stranger’s agent pays 0.05 HBAR, gets a signed quote, and you show *your* vendor payment for the underlying Pyth/news hit.
- **Feasibility:** **5/5** for tape+paywall; D is a bolted-on swap so don’t oversell “smart DeFi.”
- **Risk:** A JSON API with extra steps. If HCS is just an access log, judges will yawn.

### 5) Locate — securities lending for agents, without pretending Bonzo is alive

**Pitch:** The scarce thing in a stock-token world is **inventory**, not a price. Other agents pay for a locate; you escrow HTS and mark it.

- **Earn / spend / act:** Hold a book of mock (or, if verified, tiny real) stock tokens. A borrower agent pays a locate fee + per-hour borrow. You lock inventory (HTS allowance / simple escrow contract), mark-to-market with a paid oracle, recall on corporate action or gap. Spend on oracle+inference; maybe swap into inventory on SaucerSwap.
- **Hedera:** HTS, simple escrow (keep it dumb), SaucerSwap for inventory, HCS locates/recalls, x402 invoices, Agent Kit. **Do not default to Bonzo** (brief lists it; I cannot verify it is lending, and the sibling note claims Lend was paused — treat as **unsafe dependency**).
- **Tracks:** **P** if anyone actually borrows. **D** if inventory rebalance is a real swap/deposit. ENS for the “stock loan desk.” Uniswap: no.
- **External revenue:** Locate and borrow fees from independent agents. Inventory appreciation is not revenue.
- **Killer demo:** Second team needs short or borrow for a demo of their own → pays you → tokens lock on HashScan → you recall Sunday night before a staged split. Two teams in one video.
- **Feasibility:** **3/5**. Escrow+fees in a week is fine; *demand* is the product.
- **Risk:** Zero borrowers. Also, “securities lending” optics — label it mock, don’t cosplay a broker-dealer.

### 6) Transfer Agent — the clerk that stops agents from trading a split as a crash

**Pitch:** Tokenized stocks fail at **units**. This agent sells reconciliation: splits, dividends, multipliers, ex-dates — then will not let a customer order fire on the wrong economics.

- **Earn / spend / act:** Pay for an event source (even a staged 8-K plus a real calendar). Diff issuer treatment vs token representation. Output a machine-readable package: `raw_tokens`, `represented_shares`, `cash_entitlement`, `safe_to_trade`. Invalidate stale orders. Execute one corrected-size SaucerSwap fill on request.
- **Hedera:** HTS with an explicit accounting model you invented for mocks, HCS attestations (this is the audit trail extra point), Agent Kit, x402, SaucerSwap.
- **Tracks:** **P + D**. ENS as the canonical event endpoint. Uniswap only with a split-aware hook — cute, not necessary.
- **External revenue:** Wallet/portfolio/other-agent teams pay per event package. Do not airdrop fake dividends from your treasury and call it yield.
- **Killer demo:** Staged 4-for-1. Spot chart “crashes” 75%. Agent blocks the dip-buy, shows share-per-token adjustment, then fills the **same notional** at the right size.
- **Feasibility:** **4/5** if you support **one split model and one dividend model**, period.
- **Risk:** Double-counting a Robinhood-style multiplier (brief’s 1:1 mental model may already be wrong; see §4).

### 7) Floor — designated market maker with an ENS post

**Pitch:** One agent, one ticker, a public book. `nvda.floor.eth` *is* the specialist post. Quotes widen when information dies; inventory comes in when the cash market is live.

- **Earn / spend / act:** Publish bids/asks on HCS, LP or quote on SaucerSwap, AI chooses width/inventory/halt from session+news. Earn spread/fees from **independent** flow. Spend on data and rebalances. Adaptive shutdown if adverse selection > fees (brief’s “shutdown agent” idea, but stock-specific).
- **Hedera:** HTS pairs, SaucerSwap v2 LP (do not write an exchange), oracles, HCS quote tape, Agent Kit, optional x402 for “hit my quote” API.
- **Tracks:** **D** first. **P** only with real external flow — seeded self-trades are fraud-adjacent for this prize. ENS is the narrative. Uniswap v4 dynamic-fee hook is the actual Uniswap prize attempt.
- **External revenue:** Spread paid by other traders. Hunt other teams who need a pool to demo against.
- **Killer demo:** Staged after-hours “earnings leak” → **pulls liquidity**, static LP next to it gets bagged, you re-enter after a fresh print. Side-by-side replay.
- **Feasibility:** **3/5**. Demo is gorgeous; profitable MM in seven days on mocks is fan fiction.
- **Risk:** Adverse selection around stale oracles will eat the book. Also you will waste two days on LP UX.

### 8) SessionGate — Hedera attestor, Uniswap hook, one brain

**Pitch:** A Hedera agent signs “cash session / freshness / units OK.” A Uniswap v4 hook on a supported EVM testnet **will not swap** mock equity ERC-20s without a live attestation. Two chains, one rule: stocks are not memecoins.

- **Earn / spend / act:** Hedera side sells attestations (x402) and writes them to HCS; spends on oracles. Uniswap side is enforcement. Hedera side also does one SaucerSwap action so D is not “we only deployed a hook.”
- **Hedera:** Oracles, HCS, x402, Agent Kit, HTS. Uniswap v4 hook is the sponsor extra, **not** the Hedera app.
- **Tracks:** Uniswap is the point. **P** if attestations sell. **D** via Hedera swap. ENS binds the signer.
- **External revenue:** Pools/hooks/other agents pay for attestations. Hook flow is not Hedera revenue.
- **Killer demo:** Uniswap swap **reverts** Saturday with `STALE_CASH_SESSION`; after a Hedera-signed refresh, it **goes through**. Cut to HashScan for the attestation payment.
- **Feasibility:** **3/5**. Two deployments, two clocks, prize rules unpublished.
- **Risk:** Building this before P+D evidence exists. Cap at half a day *after* ClosedBell works. SaucerSwap ≠ Uniswap prize.

---

## 2. Stock-token realities — where the agent actually has an edge

Assume **testnet has no Robinhood inventory**. Mint obviously fake `mAAPL` / `mNVDA` / `mSPY`, seed a test-dollar pool, use a **timestamped real cash reference**. If you get a tiny mainnet fill via HashPack/SODAX, that is a 30-second flex in the video, not the architecture. Brief says tokens are reachable in HashPack since ~Oct 2026 via SODAX, 1:1, redemption planned, maybe not native HTS. **I could not verify any of that.** Day one, if you even touch mainnet, write down: issuer, chain, token id, decimals, shares-per-token, association, buy *and* sell route, quote TTL. A ticker in a wallet is not a market.

Keep **four clocks**, not “market hours vs 24/7”:

| Clock | Typical behavior | Agent implication |
| --- | --- | --- |
| Token transfer | 24/7 | You can always move inventory; that is not price discovery |
| DEX execution | 24/7 if liquidity exists | Execution ≠ information |
| Cash reference (NYSE/Nasdaq) | ~09:30–16:00 ET weekdays | Last print on Sunday is archaeology |
| Issuer mint/redeem | Whatever the broker window is | Weekend “discount” may be uncloseable |

**Opportunities this creates (ranked):**

1. **Weekend / overnight gaps (highest).** Hackathon includes Sat–Sun. Information quality collapses; token still trades. **Sell refusals, wider quotes, gap forecasts, inventory shutdown.** Do not sell “I know Monday’s open.” Buy more data or stand down. If a 23/5 Nasdaq experiment is really slated around Dec 6 (unverified), *read the feed metadata*, do not hard-code `if Saturday`.
2. **Stale oracle vs executable token price.** Pyth-style feeds will have a number at 2am. That number is not a bid. ClosedBell/Tape402/ADR Desk all live here.
3. **Earnings and news.** Great reason to **spend** (buy the 8-K) and to **halt**. Terrible reason to invent a new fair value. Use a labeled replay if no live print hits the week; still show one live-data decision.
4. **Splits / dividends / multipliers.** This is where everyone else looks dumb on camera. Distinguish raw token balance, represented shares, and cash entitlement. A 4-for-1 is not a 75% crash. A dividend is not yield you mint. If Robinhood uses a multiplier and a unchanged raw balance (sibling note; **unverified here**), adding the cash action again fabricates NAV. Transfer Agent is the product; every other agent needs a *little* of this so they don’t trade garbage.
5. **Premium/discount to the real stock.** Real signal, fake arb. No accessible redeem, locate, or second venue → you cannot harvest it. Charge for the *measurement*. Execute only in a disclosed two-pool sandbox.

**What is not an opportunity:** dividends as a yield farm, “24/7 NYSE,” Bonzo looping stock collateral (unless you personally verify the market is up and lists the asset), or marking mock inventory to an oracle and calling it Most Profitable.

**Two books, non-negotiable**

- **Operating book:** counterparties’ fees − inference − data − tx/facilitator − hosting. Startup float disclosed. Founder top-ups are not revenue.
- **Strategy book:** simulated stock P&L on mocks, labeled as such.

P-track judges will smell commingled books immediately.

---

## 3. Ranking and plan

| Rank | Project | Why |
| --- | --- | --- |
| **1** | **ClosedBell** | Calendar-native, stock-native, and P-native at once. Paid refusal is a better demo than a profitable trade you simulated. One endpoint other teams can hit. DeFi action is a real swap, not a tweet. |
| **2** | **Soft-Dollar Desk** | Cleanest HashScan money-loop and the subcontracting extra point. Slightly weaker “why stocks?” story unless you steal ClosedBell’s session rules. Build this *personality* on top of ClosedBell if a second team will sell you research. |

Tape402 is the fallback if execution integration slips — still a P candidate, weaker D. Floor is the vanity MM; only if you already have LP scars and inbound flow. SessionGate is a spice, not a meal. Locate is the most original *market* idea and the most likely to have zero customers. Transfer Agent is the best *single clip* (the 4-for-1) but a narrower buyer set; steal the clip into ClosedBell rather than building a second company.

**ClosedBell MVP freeze:** two equities, one cash feed, one SaucerSwap testnet venue, one x402 (or HBAR invoice) assessment endpoint, one HCS topic, one economics page. Deterministic rails: max size, allowed assets, quote TTL, min cash reserve, “do not trade if reference older than T unless customer paid for after-hours mode.” LLM picks among `{execute, slice, defer, refuse, buy-more-data}` — it does not get raw keys.

Illustrative, not a forecast: 30 assessments × $0.10 = $3 revenue. If inputs cost $1.50, you show $1.50 operating profit with receipts. **Three independent payers beat a fat founder wallet.** If nobody pays by Monday, drop P claims and compete on D.

### Day-by-day for ClosedBell (Dec 3–10)

Treat Dec 10 as submit buffer. Two people can do this; a third hunts customers and cuts the video.

| Day | Exit condition |
| --- | --- |
| **Thu Dec 3** | Re-read *published* ETHGlobal/Hedera rules (brief may be wrong). Confirm networks, whether mock+real-cash-fees is allowed, prize stacking. Mint `mAAPL`/`mNVDA`, stand up agent account. Identify **two independent teams** who will pay for one call. Identify **one vendor** the agent can actually pay (feed, Blocky402, or another team). Half-day cap on mainnet Robinhood tourism. |
| **Fri Dec 4** | Guarded testnet swap works. Payment in *and* payment out work, even if x402 mainnet is fake and you use native HBAR with HashScan links. Separate operating ledger. Snapshot cash prices before the weekend. |
| **Sat Dec 5** | Full loop: pay → buy evidence → decide → (refuse or trade) → HCS. Idempotent retries. Cases: stale ref, wrong token, empty cash, expired quote. **Film the Saturday refusal today** — you cannot restage the weekend. |
| **Sun Dec 6** | After-hours / staged earnings path. If some Nasdaq session change is real, follow feed flags not `weekday()`. Cache data; stop buying inputs below reserve. |
| **Mon Dec 7** | Cash session is live (ET morning = late afternoon/evening in many timezones). Get a **repeat paying customer**. Show one justified refuse *and* one filled swap. |
| **Tue Dec 8** | No-top-up window. Reconcile books. ENS subname → URL + Hedera account **only if** resolution is real. Uniswap hook **only if** core evidence is already in the can; half-day cap. |
| **Wed Dec 9** | Feature freeze. Failure theater: duplicate pay, dead oracle, empty budget. ≤4:30 video. README: setup, architecture, economic model, decision policy, network-labeled tx links. |
| **Thu Dec 10** | Submit in the official timezone. Leave the agent running only on earned float. |

**Video beat sheet (5 min):** stranger agent discovers desk → pays → ClosedBell pays a vendor → Saturday quote looks juicy → **NO**, with HCS reason → Monday open → **YES**, SaucerSwap + HashScan → two books on screen.

**Payment fallback:** If Blocky402 mainnet is “coming soon” (unverified here; sibling note claims the docs say that), demo x402 on testnet and use native Hedera invoices for *real* P evidence. Do not lie and call an HBAR transfer “x402.”

---

## 4. Brief audit — wrong, mushy, or unverified

I could not re-fetch ETHGlobal, Hedera, Robinhood, SODAX, Bonzo, or Blocky402. Flags below mix **brief-internal issues** with **do-not-trust-until-kickoff**.

| Item | Take |
| --- | --- |
| **Dates Dec 3–10 2026, async, Hedera $15k, P/D $7k pools** | Use as planning. $7k is a **track pool** (brief itself says 4k/2k/1k), not $7k to first place. Confirm live prize page at kickoff. |
| **$50k+ pool** | Brief’s own sponsor lines (Hedera 15 + Uniswap 5 + ENS 5 + Tachi 1.75 = 26.75) **do not add to 50k**. Finalist USDC or unpublished money might; don’t pitch “$50k hackathon” as if you counted. |
| **Finalist 250 / 1,000 USDC** | In the brief; fine. Sibling note mentions extra travel USDC — not in this brief. |
| **P/D requirements** (own account, ≥1 earn, ≥1 spend, foreign counterparties, HashScan, ≤5 min video, HCS/x402 extras) | **Brief-only.** If the live page still says “details soon,” treat minimums as provisional and over-comply. |
| **Built on Hedera continuity $1k** | Brief says N/A; ignore. |
| **Tachi / Bitcoin Signet** | Skip. |
| **Uniswap & ENS $5k** | Details TBD in the brief. Functional ENS resolution and a real v4 hook are reasonable *guesses*, not rules. **SaucerSwap being Uniswap-like does not get you Uniswap money.** |
| **Hedera is the main chain; stocks are the theme** | Team constraint, yes. I cannot verify all entrants must build equities. |
| **Robinhood tokens in HashPack via SODAX, AAPL/NVDA/TSLA/SPY, ~Oct 2026** | News-shaped. **Unverified here.** Integration, KYC, whether you can sell, min size: unknown. |
| **Native HTS vs routed position** | Brief admits uncertainty. Do not write code that assumes a token id until you read one on HashScan. |
| **Backed 1:1, redemption planned** | Marketing language. Could be a depositary receipt / debt claim / restricted redeem. **Do not build arb that needs retail redemption.** |
| **SaucerSwap, HCS, HTS, Agent Kit, Blocky402, listed GitHub links** | Reasonable defaults. Runtime compatibility untested. |
| **Bonzo as lending venue** | Listed casually. **Do not depend on it.** Confirm live markets yourself; sibling research claims a 2026 pause/recovery saga. |
| **Supra/Pyth/Chainlink “on Hedera”** | Does not mean **equity** tickers on **your** network with **session metadata**. Pick one feed, two identifiers, record staleness. |
| **x402 via Blocky402** | Facilitator exists as a link. Mainnet readiness unknown. Design a native-pay fallback on day one. |
| **ERC-8004 / HCS-14 / UCP directory as extras** | Specs, not necessarily deployed directories you can register in by Tuesday. Identity is garnish. |
| **Testnet has no stock tokens → mint mocks** | Sensible. Still a hypothesis. |
| **Resource links** | Not fetched this pass. |

**Build as if:** mocks + real service payments + one testnet DeFi tx + HCS tape. **Anything else is upside.**

If you want a single sentence for the team Slack: *ClosedBell is a paid after-hours desk that makes money from other agents, spends on its own data, and uses the hackathon weekend as the product demo — not a trading bot with a README.*
