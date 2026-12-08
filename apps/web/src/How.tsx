/**
 * How OffStock works, in seven short parts. Every number on the page is live: the week's trading
 * hours, a real quote, the vault's yield, and the desk agent's own heartbeat.
 */
import { ChevronDown } from "lucide-react";
import { addressLink, txLink } from "./fills";
import { motion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { api, type DealerQuote, type DealerStatus, type NetworkInfo, type PnlSummary, type SessionReport } from "./api";
import { duration } from "./format";
import { ExtLink, money, moveStyle, Pnl } from "./kit";
import { linkProps } from "./route";
import { useLive, useNow } from "./useLive";
import { useOutcome } from "./WhatIf";
import { CUTAWAY_SCENE, Scene, SceneCard } from "./scene";
import { Reveal } from "./reveal";

const ago = (iso: string | undefined, now: number) => {
  if (!iso) return "—";
  const ms = Math.max(0, now - Date.parse(iso));
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s ago` : `${duration(ms)} ago`;
};

/** Paintings that open some parts, each rolling up like the stall's shutter as it scrolls in. */
const PART_SCENES: Record<number, { name: string; alt: string; position: string }> = {
  1: { name: "night", alt: "The robot's stall, the only light on the street late at night", position: "72% 58%" },
  3: { name: "hero", alt: "The robot's lit stall at dusk beside the closed exchange", position: "78% 62%" },
  5: { name: "day", alt: "The robot serves a customer at the stall in daylight", position: "70% 55%" },
  6: { name: "vault", alt: "The robot counts coins into jars in a lamp-lit vault while a cat sleeps", position: "25% 60%" },
  7: { name: "analyst", alt: "The robot reads the night's news under a desk lamp", position: "68% 45%" },
};

const PARTS = ["The weekend gap", "Why liquidity is thin", "Pricing when closed", "Your outcome first", "One transaction", "The vault", "The agents", "The risks"];

function Part({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  const sc = PART_SCENES[n];
  return (
    <section id={`part-${n}`} data-part={n} className="scroll-mt-24 border-t py-12">
      {sc && (
        <Reveal className="dusk shutter relative isolate mb-8 h-[200px] overflow-hidden rounded-[22px] sm:h-[260px]">
          <Scene name={sc.name} alt={sc.alt} position={sc.position} sizes="(min-width: 1024px) 760px, 100vw" className="scene-drift" />
          <div className="grain" aria-hidden="true" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b1024]/55 to-transparent" aria-hidden="true" />
          <span className="glass absolute bottom-4 left-4 inline-flex size-10 items-center justify-center rounded-full text-[15px] font-semibold tabular-nums">{n}</span>
        </Reveal>
      )}
      {!sc && <p className="text-sm font-bold text-move">{n}</p>}
      <h2 className="mt-1 text-[28px] leading-tight font-bold tracking-tight sm:text-[32px]">{title}</h2>
      <div className="mt-5 text-[17px] leading-relaxed text-muted-foreground [&_b]:text-foreground">{children}</div>
    </section>
  );
}

/**
 * The trading week as one bar: the exchange's sessions (Sunday 21:00 to Friday 20:00 New York, with a
 * one-hour pause each evening) and the hours nothing trades, with a marker at now.
 */
function WeekBar({ report, now }: { report: SessionReport; now: number }) {
  const s = Date.parse(report.week.weekStart), e = Date.parse(report.week.weekEnd), span = e - s;
  const H = 3_600_000;
  const at = (t: number) => `${((t - s) / span) * 100}%`;
  const wd = (a: number, b: number) => `${((b - a) / span) * 100}%`;
  const sessions = report.week.windows.map((w) => ({ open: Date.parse(w.start), close: Date.parse(w.end) }));
  const tradingH = sessions.reduce((n, w) => n + (w.close - w.open), 0) / H;
  const closedH = span / H - tradingH;
  // The longest closure: Friday 20:00 to Sunday 21:00 in a normal week.
  const gaps = sessions.slice(1).map((w, i) => (w.open - sessions[i]!.close) / H);
  const weekendH = gaps.length ? Math.max(...gaps) : null;
  const days = Array.from({ length: 7 }, (_, i) => new Date(s + i * 86_400_000 + 12 * H).toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" }));
  return (
    <div className="mt-6 text-foreground">
      <div className="relative h-12 overflow-hidden rounded-xl bg-night/15">
        {sessions.map((w) => (
          <motion.div key={w.open} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.5 }} className="absolute inset-0 origin-bottom">
            <div className="absolute inset-y-0 bg-move" style={{ left: at(w.open), width: wd(w.open, w.close) }} />
          </motion.div>
        ))}
        {now > s && now < e && <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: at(now) }} />}
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-xs text-muted-foreground">{days.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="mt-5 flex flex-wrap gap-x-8 gap-y-2 text-[15px]">
        <span><span className="mr-2 inline-block size-3 rounded-sm bg-move align-middle" /><b>{Math.round(tradingH)} h</b> trading</span>
        <span><span className="mr-2 inline-block size-3 rounded-sm bg-night/40 align-middle" /><b>{Math.round(closedH)} h</b> nothing trades</span>
      </div>
      {weekendH != null && <p className="mt-3 text-[15px]">The longest stretch: Friday 8 PM to Sunday 9 PM, <b>{Math.round(weekendH)} hours</b> with no price at all.</p>}
    </div>
  );
}

/** A last price, then the desk's bid and ask opening out toward the next open. */
function SpreadPicture({ q }: { q: DealerQuote }) {
  if (!q.ok || q.bid == null || q.ask == null || q.fairValue == null) return null;
  const W = 600, H = 200, x0 = 70, y = 100, x1 = 560;
  const spread = (q.ask - q.fairValue) / q.fairValue;
  const h = Math.min(80, 28 + spread * 1500);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-6 w-full max-w-[600px] text-foreground" role="img" aria-label="The desk's price widens after the close">
      <path d={`M10,${y + 18} L30,${y + 8} L50,${y + 14} L${x0},${y}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <motion.path initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1 }} d={`M${x0},${y} C200,${y - h * 0.6} 380,${y - h} ${x1},${y - h}`} fill="none" stroke="var(--night)" strokeWidth="2.5" />
      <motion.path initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1 }} d={`M${x0},${y} C200,${y + h * 0.6} 380,${y + h} ${x1},${y + h}`} fill="none" stroke="var(--night)" strokeWidth="2.5" />
      <line x1={x0} x2={x1} y1={y} y2={y} stroke="currentColor" strokeOpacity="0.35" strokeDasharray="2 6" strokeWidth="2" strokeLinecap="round" />
      <line x1={x0} x2={x0} y1={20} y2={H - 10} stroke="currentColor" strokeOpacity="0.25" />
      <circle cx={x0} cy={y} r="6" fill="currentColor" />
      <text x={x0 + 8} y={22} fontSize="13" fill="currentColor" opacity="0.6">4 PM close</text>
      <text x={x1} y={y - h - 10} fontSize="14" fontWeight="700" fill="var(--night)" textAnchor="end">you buy at ${q.ask.toFixed(2)}</text>
      <text x={x1} y={y + h + 22} fontSize="14" fontWeight="700" fill="var(--night)" textAnchor="end">you sell at ${q.bid.toFixed(2)}</text>
      <text x={x1} y={y - 8} fontSize="13" fill="currentColor" opacity="0.6" textAnchor="end">last real price ${q.fairValue.toFixed(2)}</text>
    </svg>
  );
}

function SettlePicture({ q, symbol }: { q: DealerQuote; symbol: string }) {
  if (!q.ok) return null;
  const box = "flex w-36 flex-col items-center rounded-2xl border bg-card px-4 py-5 text-center sm:w-44";
  return (
    <div className="mt-6 flex items-center justify-between gap-3 text-foreground sm:justify-start sm:gap-6">
      <div className={box}><span className="text-sm text-muted-foreground">Your wallet</span><b className="mt-1 text-lg">You</b></div>
      <div className="flex flex-1 flex-col gap-3 sm:max-w-56">
        <motion.div initial={{ x: -20, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.6 }} className="flex items-center gap-2 text-sm font-semibold"><span className="h-0.5 flex-1 bg-foreground/30" /><span className="whitespace-nowrap">${(q.notionalUsd ?? 0).toFixed(2)} cbUSD</span><span>→</span></motion.div>
        <motion.div initial={{ x: 20, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.6, delay: 0.2 }} className="flex items-center gap-2 text-sm font-semibold text-move"><span>←</span><span className="whitespace-nowrap">{(q.tokens ?? 0).toFixed(4)} m{symbol}</span><span className="h-0.5 flex-1 bg-move/40" /></motion.div>
        <p className="text-center text-xs text-muted-foreground">one transaction on Base</p>
      </div>
      <div className={box}><span className="text-sm text-muted-foreground">The desk</span><b className="mt-1 text-lg">Vault</b></div>
    </div>
  );
}

function Status({ ok, label, value }: { ok: boolean | null; label: string; value: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <span className="flex items-center gap-3 text-foreground">
        <span className={cn("size-2.5 shrink-0 rounded-full", ok == null ? "bg-muted-foreground/40" : ok ? "bg-up" : "bg-warn")} />
        {label}
      </span>
      <span className="text-right text-[15px]">{value}</span>
    </li>
  );
}

const FAQ = [
  ["What is a stock token?", "A token on Base that tracks one share-equivalent of a US stock. On Base Sepolia these are test tokens (mAAPL, mNVDA and so on), priced from the real market."],
  ["What about pre-market, after-hours and overnight trading?", "Since December 6, 2026, Nasdaq trades 23 hours a day on weekdays. Weekends and holidays stay closed, and none of that trading happens on Base, where these tokens live. The desk's price feed covers 4 AM to 8 PM New York time; overnight it quotes as it does on weekends, with the spread covering the possible move."],
  ["Why is the price different from the last close?", "When the exchange is closed, nobody knows where the stock will open. The desk keeps quoting around the last real price and widens its buy and sell prices to cover how far the stock typically moves in that time."],
  ["Can I skip the after-hours spread?", "Yes: choose At the open on the order card. Your money waits in a separate order account, and at the open the desk fills you at the first live price plus 0.15% (minus for a sell), wherever the stock opens. Set a limit and you get everything back if it opens past it. You can cancel until two minutes before the open."],
  ["Can I lose money?", "Yes. If you buy after hours and the stock opens lower, or not high enough to cover the spread, you lose. The order card shows your break-even and the odds before you confirm."],
  ["Who holds my money?", "You do, until you trade. Your wallet signs for exactly the order amount; the desk then moves both sides in one transaction, or nothing moves. Signing is free, and the desk pays the gas."],
  ["What does the vault earn, and what can it lose?", "It keeps the spread on every trade and the fees agents pay for its signal. It creates the stock tokens it sells and owes buyers their value, so when the stocks buyers hold rise, the share price dips, and when they fall, it gains."],
  ["Is this real money?", "Not yet. Everything here runs on Base Sepolia with test tokens. Mainnet stays switched off until an audit."],
];

export function How({ reports, dealer, pnl, net, network }: { reports: SessionReport[]; dealer: DealerStatus | null; pnl: PnlSummary | null; net: NetworkInfo | null; network: string }) {
  const now = useNow(5_000).getTime();
  const earn = useLive(api.earnings, 120_000).data;
  const ledger = useLive(api.ledger, 60_000).data;
  const x402 = useLive(api.x402, 60_000).data;
  const oracle = useLive(api.oracle, 60_000).data;
  const analyst = useLive(api.analyst, 120_000).data;
  const positions = useLive(api.agent, 120_000).data;
  // A live example: the biggest mover the desk can fill, quoted for $100.
  const sym = useMemo(() => {
    const fill = reports.filter((r) => (dealer?.symbols.find((s) => s.symbol === r.symbol)?.maxBuyUsd ?? 1000) >= 100);
    return [...fill].sort((a, b) => Math.abs((b.reference.price - (b.reference.previousClose ?? b.reference.price)) / b.reference.price) - Math.abs((a.reference.price - (a.reference.previousClose ?? a.reference.price)) / a.reference.price))[0]?.symbol ?? "NVDA";
  }, [reports, dealer]);
  const [q, setQ] = useState<DealerQuote | null>(null);
  useEffect(() => { let live = true; api.quote(sym, "buy", 100).then((x) => live && setQ(x)).catch(() => {}); return () => void (live = false); }, [sym]);
  const outcome = useOutcome(q?.ok ? q : null, "buy");
  const report = reports.find((r) => r.symbol === sym) ?? reports[0];
  const lastTick = pnl?.snapshots[pnl.snapshots.length - 1]?.at;
  const tickFresh = lastTick ? now - Date.parse(lastTick) < 120_000 : null;
  const quoting = dealer?.symbols.filter((s) => s.riskMode !== "paused").length ?? null;
  const lastLedger = ledger?.entries[0];
  const lastData = x402?.spending.recent.find((r) => r.ok)?.at;
  const c = q?.ok ? q.components : undefined;
  // Which part is on screen, for the contents list beside the article.
  const [part, setPart] = useState(1);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setPart(Number((e.target as HTMLElement).dataset.part))), { rootMargin: "-35% 0px -60% 0px" });
    document.querySelectorAll("[data-part]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div style={moveStyle(true)} className="mx-auto max-w-[1080px]">
      <SceneCard scene={CUTAWAY_SCENE} sizes="(min-width: 1024px) 1080px, 100vw" className="min-h-[420px] sm:h-[480px]">
        <span className="glass rise w-fit rounded-full px-3.5 py-1.5 text-sm font-medium">Eight short parts, every number live</span>
        <div>
          <h1 className="hero-title rise max-w-[14ch] text-[40px] leading-[1.05] font-medium tracking-[-0.02em] text-white sm:text-[60px]" style={{ ["--i" as string]: 1 }}>How OffStock works</h1>
          <p className="hero-title rise mt-3 max-w-[44ch] text-lg text-white/85" style={{ ["--i" as string]: 2 }}>A stall that stays open when the exchange shuts: a counter for your trades, a vault that takes the other side, and agents upstairs reading the news.</p>
        </div>
      </SceneCard>
      <div className="mt-6 lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-14">
        <nav aria-label="Parts" className="hidden lg:block">
          <ol className="sticky top-24 mt-12 space-y-1 text-sm">
            {PARTS.map((t, i) => (
              <li key={t}>
                <a href={`#part-${i + 1}`} className={cn("flex items-center gap-3 rounded-full px-3 py-1.5 no-underline transition-colors", part === i + 1 ? "bg-secondary font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
                  <span className={cn("size-1.5 rounded-full transition-colors", part === i + 1 ? "bg-move" : "bg-muted-foreground/40")} aria-hidden="true" />{t}
                </a>
              </li>
            ))}
          </ol>
        </nav>
    <article className="min-w-0 max-w-3xl">

      <Part n={1} title="Stocks still stop trading every weekend">
        <p>Since December 6, 2026, Nasdaq trades US stocks 23 hours a day: from Sunday 9 PM to Friday 8 PM New York time, with a one-hour pause each evening. But <b>from Friday 8 PM to Sunday 9 PM, and on holidays, nothing trades anywhere</b>, and none of it trades on-chain either.</p>
        {report && <WeekBar report={report} now={now} />}
      </Part>

      <Part n={2} title="Why stock tokens have almost no liquidity after hours">
        <p>Tokenized stocks trade on-chain around the clock, but the stock itself doesn't. An automated pool can't follow a stock that isn't trading: every time the stock reopens at a new price, the first trader takes the difference from whoever provided the liquidity, so nobody wants to provide it.</p>
        <p className="mt-4">OffStock prices those closed hours instead. It quotes a buy and a sell price that cover how far the stock could move before it reopens, so the side providing liquidity earns the spread instead of losing it.</p>
      </Part>

      <Part n={3} title="How the desk prices a stock when it's closed">
        <p>It starts from the <b>last real price</b> and quotes a price to buy and a price to sell around it. The longer the market has been shut, the further those two prices spread apart, because the stock could open somewhere else.</p>
        {q?.ok && <SpreadPicture q={q} />}
        {q?.ok && c && (
          <ul className="mt-6 divide-y border-y text-[15px]">
            <li className="flex justify-between py-3"><span>Desk fee</span><b className="tabular-nums">{(c.baseBps / 100).toFixed(2)}%</b></li>
            {c.stalenessBps > 0 && <li className="flex justify-between py-3"><span>The stock may have moved since {report ? `the close ${duration((report.reference.ageSec ?? 0) * 1000)} ago` : "the close"}</span><b className="tabular-nums">{(c.stalenessBps / 100).toFixed(2)}%</b></li>}
            {c.eventBps > 0 && <li className="flex justify-between py-3"><span>Events ahead (the open, earnings, news)</span><b className="tabular-nums">{(c.eventBps / 100).toFixed(2)}%</b></li>}
            <li className="flex justify-between py-3 font-semibold text-foreground"><span>Each side of the price, m{sym} right now</span><span className="tabular-nums">±{(c.halfSpreadBps / 100).toFixed(2)}%</span></li>
          </ul>
        )}
      </Part>

      <Part n={4} title="You see the outcome before you buy">
        {outcome ? (
          <>
            <p>Buy $100 of m{sym} right now and you break even if it opens above <b>${outcome.breakEven.toFixed(2)}</b>, {outcome.moveNeeded >= 0 ? "up" : "down"} {Math.abs(outcome.moveNeeded * 100).toFixed(1)}%. {outcome.chance != null && <>Judging by its typical move, that happens about <b>{Math.round(outcome.chance * 100)}% of the time</b>.</>} If it opens unchanged, you'd get back <b>{money(100 + outcome.pnlAt(outcome.F))}</b>.</p>
            {outcome.chance != null && (
              <div className="mt-6">
                <div className="h-3 overflow-hidden rounded-full bg-secondary"><motion.div initial={{ width: 0 }} animate={{ width: `${Math.max(2, outcome.chance * 100)}%` }} transition={{ duration: 0.9 }} className="h-full rounded-full bg-move" /></div>
                <p className="mt-2 text-sm">Chance of ending above break-even: {Math.round(outcome.chance * 100)}%</p>
              </div>
            )}
            <p className="mt-5">The order card shows this for your exact order, and you can drag the opening price to see any result. <a className="font-semibold text-move no-underline hover:underline" {...linkProps(`/trade/${sym}`)}>Try it on m{sym}</a></p>
          </>
        ) : <p>The order card shows your break-even and the odds of reaching it for your exact order, before you confirm.</p>}
      </Part>

      <Part n={5} title="One transaction, and you sign for the exact amount">
        <p>Connect any browser wallet. When you buy, your wallet asks you to <b>sign for exactly the order amount</b>, nothing more. Signing is free and needs no ETH. The desk then moves your cbUSD and its stock token in <b>one transaction on Base</b> and pays the gas: both sides happen, or neither does. Every trade has a BaseScan link.</p>
        {q?.ok && <SettlePicture q={q} symbol={sym} />}
      </Part>

      <Part n={6} title="Who's on the other side: the vault">
        <p>Every trade is against the OffStock vault. It keeps the spread, and anyone can deposit cbUSD for a share of it. {earn && <>So far it earns <b>{earn.fees.apr != null ? `${(earn.fees.apr * 100).toFixed(1)}% a year` : "—"}</b> from fees.</>} {pnl && <>It also holds stock between trades, which moved it <Pnl value={pnl.inventoryPnlUsd} className="font-semibold" /> since launch.</>}</p>
        <a className="mt-5 inline-flex h-11 items-center rounded-full border px-6 font-bold text-foreground no-underline hover:bg-accent" {...linkProps("/vault")}>See the vault</a>
      </Part>

      <Part n={7} title="The agent that runs the desk">
        <p>The desk is three agents working together. Every 30 seconds the risk loop values the holdings, widens or pauses prices, and enforces a daily loss limit. Every 30 minutes a panel of AI models (DeepSeek, Qwen, GLM and Grok) reads earnings dates and headlines and each rates every stock’s event risk; the desk acts on the highest rating at least half of them back, and every model’s call is shown. Every 15 minutes a position agent sets how much of each stock the desk will sell, as a share of the vault, from the news risk, the hours to the next open, how much each stock trades and which way, and whether the vault is making its money on spread or losing it on what buyers hold. The desk creates each token when someone buys, so a stock never sells out; a buy past the limit waits until holders sell back or the limit rises. Code keeps each limit between 2% and 12.5% of the vault and all of them under 60%; cuts apply at once, and a raise over $400 waits for a person to approve. Every decision is written on-chain as an event from the desk contract, and the desk publishes its earnings and costs every hour. It also writes each stock’s price and uncertainty band to a contract on Base that lending and trading contracts can read, sells a risk signal to other agents, and buys its own price data, both over x402.</p>
        <ul className="mt-6 divide-y rounded-2xl border px-5">
          <Status ok={tickFresh} label="Checks its book every 30 seconds" value={lastTick ? `last check ${ago(lastTick, now)}` : "—"} />
          <Status ok={quoting == null ? null : quoting > 0} label="Quoting stocks" value={quoting != null && dealer ? `${quoting} of ${dealer.symbols.length}` : "—"} />
          <Status ok={lastLedger ? now - Date.parse(lastLedger.at) < 2 * 3_600_000 : null} label="Hourly books on-chain" value={lastLedger ? <>entry #{lastLedger.sequence}, {ago(lastLedger.at, now)}{lastLedger.txHash && <> <ExtLink href={txLink(network, lastLedger.txHash)}>view</ExtLink></>}</> : "—"} />
          <Status ok={lastData ? now - Date.parse(lastData) < 2 * 3_600_000 : null} label="Buys its price data over x402" value={lastData ? `last bought ${ago(lastData, now)}` : "—"} />
          <Status ok={x402?.enabled ?? null} label="Sells a risk signal to agents" value={x402 ? `$${x402.signal.priceUsd.toFixed(2)} in USDC a call` : "—"} />
          <Status
            ok={analyst ? analyst.configured && !!analyst.lastRun?.ok : null}
            label="AI news panel"
            value={analyst ? (!analyst.configured ? "off, no model key set" : analyst.lastRun?.panel ? `${analyst.lastRun.panel.filter((p) => p.ok).length} of ${analyst.lastRun.panel.length} models answered, ${ago(analyst.lastRun.at, now)}` : `on, ${analyst.model}`) : "—"}
          />
          <Status
            ok={positions ? positions.configured && !!positions.lastRun?.ok : null}
            label="Position agent"
            value={positions?.lastRun ? `limits add up to ${Math.round(positions.stances.reduce((s, x) => s + (x.pct ?? 0), 0))}% of the vault, ${ago(positions.lastRun.at, now)}` : positions ? "no run yet" : "—"}
          />
          <Status
            ok={oracle ? !!oracle.contract && !oracle.lastError && !!oracle.posts[0] : null}
            label="Prices on-chain for other contracts"
            value={oracle?.contract ? <>{oracle.posts[0] ? `last write ${ago(oracle.posts[0].at, now)}` : "no write yet"} <ExtLink href={addressLink(network, oracle.contract.contractId)}>contract</ExtLink></> : oracle ? "not deployed" : "—"}
          />
        </ul>
        {net?.vault && <p className="mt-4 text-[15px]">Decision log: <ExtLink href={`${addressLink(network, net.vault)}#events`}>events from the desk contract</ExtLink></p>}
      </Part>

      <Part n={8} title="The risks, plainly">
        <ul className="list-disc space-y-2 pl-5">
          <li>After-hours prices are wide on purpose. Buying and selling back soon usually costs you the spread.</li>
          <li>A stock can open far from its last price, in either direction. Your break-even and odds are estimates, not promises.</li>
          <li>Vault depositors owe buyers the value of their stock; when those stocks rise, the share price falls.</li>
          <li>This runs on Base Sepolia with test tokens. Nothing here is investment advice.</li>
        </ul>
      </Part>

      <section className="border-t py-12">
        <h2 className="text-[28px] font-bold tracking-tight">Questions</h2>
        <div className="mt-4 divide-y border-y">
          {FAQ.map(([qq, a]) => (
            <details key={qq} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold">{qq}<ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
              <p className="mt-3 text-[16px] leading-relaxed text-muted-foreground">{a}</p>
            </details>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap gap-3">
          <a className="inline-flex h-12 items-center rounded-full bg-primary px-7 font-bold text-primary-foreground no-underline hover:opacity-90" {...linkProps(`/trade/${sym}`)}>Start trading</a>
          <a className="inline-flex h-12 items-center rounded-full border px-7 font-bold no-underline hover:bg-accent" {...linkProps("/vault")}>Earn the spread</a>
        </div>
      </section>
    </article>
      </div>
    </div>
  );
}
