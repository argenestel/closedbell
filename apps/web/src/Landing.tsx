import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addressLink } from "./fills";
import { useInView } from "motion/react";
import { cn } from "@/lib/utils";
import { api, type PricePoint, type SessionReport } from "./api";
import { Logo, ThemeToggle } from "./brand";
import { LineChart } from "./chart";
import { marketLine } from "./format";
import { Change, CopyButton, ExtLink, moveStyle, Num } from "./kit";
import { EarnSteps, WeekStrip } from "./viz";
import { NAMES } from "./names";
import { linkProps, navigate } from "./route";
import { useLive, useNow } from "./useLive";
import { Motes, Scene } from "./scene";
import { CountUp, prefersReducedMotion, Reveal } from "./reveal";

const change = (r: SessionReport) => (r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null);

/** The last trading session of a price history (it ends where the price stops for over two hours). */
function lastSession(points: PricePoint[]) {
  for (let i = points.length - 1; i > 0; i--) if (points[i]!.t - points[i - 1]!.t > 2 * 3_600_000) return points.slice(i);
  return points;
}

const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

const Arrow = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

const HEADLINE = "Trade stocks after the bell.";

/** The hero is a slow time-lapse of one night at the stall: the same painting at dusk, midnight, 3 AM and dawn. */
const FRAMES = [
  { name: "hero", alt: "A robot runs a lit street stall at dusk beside the closed stock exchange" },
  { name: "hero-night", alt: "The same stall at midnight under the stars" },
  { name: "hero-deep", alt: "The same stall at 3 AM in light mist" },
  { name: "hero-dawn", alt: "The same stall at dawn as the sun comes up" },
];
const FRAME_MS = 7000;

/** Downloads and decodes one frame at the size the browser would pick, so switching to it never shows a gap. */
function decodeFrame(name: string): Promise<void> {
  const img = new Image();
  img.sizes = "100vw";
  img.srcset = `/art/${name}-800.webp 800w, /art/${name}-1600.webp 1600w`;
  img.src = `/art/${name}-1600.webp`;
  return img.decode().catch(() => {});
}

function HeroFrames() {
  const [i, setI] = useState(0);
  // The later frames load after the first is on screen, so they never hold up the first paint; the
  // time-lapse only starts once they're all decoded, and a slow connection simply stays on dusk.
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let live = true;
    const t = setTimeout(() => {
      void Promise.all(FRAMES.slice(1).map((f) => decodeFrame(f.name))).then(() => live && setMore(true));
    }, 1500);
    return () => { live = false; clearTimeout(t); };
  }, []);
  useEffect(() => {
    if (!more) return;
    const iv = setInterval(() => !document.hidden && setI((n) => (n + 1) % FRAMES.length), FRAME_MS);
    return () => clearInterval(iv);
  }, [more]);
  return (
    <div className="scene-drift absolute inset-0">
      {FRAMES.slice(0, more ? FRAMES.length : 1).map((f, k) => (
        <div key={f.name} className="frame absolute inset-0" style={{ opacity: k === i ? 1 : 0 }} aria-hidden={k !== i || undefined}>
          <Scene name={f.name} alt={k === i ? f.alt : ""} position="80% center" sizes="100vw" priority={k === 0} />
        </div>
      ))}
    </div>
  );
}
const CHAPTER_MS = 8000;

type Chapter = { key: string; step: string; title: string; scene: string; alt: string; position: string; right?: boolean; card: ReactNode };

export function Landing() {
  const now = useNow(30_000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const net = useLive(api.network, 300_000);
  const x402 = useLive(api.x402, 300_000);
  const oracle = useLive(api.oracle, 300_000);
  const earn = useLive(api.earnings, 300_000);
  const analyst = useLive(api.analyst, 300_000);
  const agent = useLive(api.agent, 120_000);
  const pnl = useLive(api.pnl, 60_000).data;
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [scrolled, setScrolled] = useState(false);
  const [chapter, setChapter] = useState("night");
  const [hold, setHold] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  const nightRef = useRef<HTMLDivElement>(null);
  const nightInView = useInView(nightRef, { amount: 0.45 });
  const autoplay = useMemo(() => !prefersReducedMotion(), []);

  useEffect(() => {
    document.title = "OffStock: trade tokenized US stocks after the bell";
  }, []);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const open = reports.some((r) => r.cashOpen);
  // The preview shows the day's biggest mover.
  const mover = [...reports].sort((a, b) => Math.abs(change(b) ?? 0) - Math.abs(change(a) ?? 0))[0];
  const sym = mover?.symbol;
  useEffect(() => {
    if (!sym) return;
    let live = true;
    api.history(sym).then((p) => live && setHistory(p)).catch(() => {});
    return () => void (live = false);
  }, [sym]);
  const points = useMemo(() => lastSession(history), [history]);
  const row = dealer.data?.symbols.find((s) => s.symbol === sym);
  const ch = mover ? change(mover) : null;
  const network = net.data?.network ?? "base-sepolia";
  const e = earn.data;
  const signalUsd = x402.data?.signal.priceUsd ?? null;
  const origin = typeof location !== "undefined" ? location.origin : "";
  const curl = `curl ${origin}/api/quote \\\n  -H 'content-type: application/json' \\\n  -d '{"symbol":"NVDA","side":"buy","sizeUsd":100}'`;
  const status = open ? "Market open, live prices" : `${marketLine(reports, now.getTime()) ?? "Exchange closed"}. OffStock is trading now.`;

  // What the analysts flagged most recently, riskiest first.
  const rank = { high: 0, elevated: 1, low: 2, none: 3 } as Record<string, number>;
  const views = [...(analyst.data?.views ?? [])].sort((a, b) => (rank[a.risk] ?? 4) - (rank[b.risk] ?? 4)).slice(0, 4);
  const panelSize = analyst.data?.panel?.length ?? 0;
  const moves = (agent.data?.stances ?? []).flatMap((t) => (t.at ? [{ ...t, at: t.at }] : [])).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 3);
  const targets = agent.data?.stances ?? [];
  const inStocks = targets.reduce((s, t) => s + (t.pct ?? 0), 0);

  const riskDot: Record<string, string> = { high: "bg-down", elevated: "bg-warn", low: "bg-up", none: "bg-up/60" };
  const chapters: Chapter[] = [
    {
      key: "night", step: "2 AM", title: "The analysts read the news", scene: "analyst", position: "68% center",
      alt: "A robot reads newspapers under a desk lamp late at night",
      card: (
        <>
          <p className="glass-ink text-sm leading-snug">{panelSize ? `${panelSize} models` : "A panel of models"} read every headline and filing for the eight stocks, and vote on how risky each one is tonight.</p>
          <ul className="mt-3 divide-y divide-black/8 dark:divide-white/10">
            {views.map((v) => (
              <li key={v.symbol} className="flex items-start gap-3 py-2.5">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", riskDot[v.risk] ?? "bg-muted-foreground")} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-3 text-sm font-semibold"><span>m{v.symbol}</span><span className="font-normal opacity-70">{v.risk === "none" ? "Calm" : `${v.risk[0]!.toUpperCase()}${v.risk.slice(1)} risk`}</span></span>
                  <span className="line-clamp-1 text-[13px] opacity-75">{v.reason}</span>
                </span>
              </li>
            ))}
            {!views.length && <li className="py-3 text-sm opacity-70">Loading the latest read</li>}
          </ul>
        </>
      ),
    },
    {
      key: "dawn", step: "4 AM", title: "The dealer sets its limits before the open", scene: "restock", position: "45% center",
      alt: "At dawn a robot pushes a cart of parcels toward a street stall",
      card: (
        <>
          <p className="glass-ink text-sm leading-snug">The desk creates each stock token when you buy it, so it never sells out. An agent sets how much of each stock it will sell, from the news and the hours to the open. Right now buyers can hold up to {inStocks ? `${Math.round(inStocks * 10) / 10}%` : "a small share"} of the vault across all stocks.</p>
          <ul className="mt-3 divide-y divide-black/8 dark:divide-white/10">
            {moves.map((m) => (
              <li key={`${m.symbol}${m.at}`} className="py-2.5">
                <span className="flex justify-between gap-3 text-sm font-semibold">
                  <span>m{m.symbol} limit {m.pct != null ? `${Math.round(m.pct * 100) / 100}%` : "set"}</span>
                  <span className="font-normal opacity-60">{ago(m.at, now.getTime())}</span>
                </span>
                <span className="line-clamp-1 text-[13px] opacity-75">{m.reason}</span>
              </li>
            ))}
            {!moves.length && <li className="py-3 text-sm opacity-70">No limit changes yet today</li>}
          </ul>
        </>
      ),
    },
    {
      key: "day", step: "All day", title: "The vault keeps the spread", scene: "vault", position: "22% center", right: true,
      alt: "A robot counts coins into jars in a lamp-lit vault while a cat sleeps",
      card: (
        <>
          <p className="glass-ink text-sm leading-snug">Every trade pays a small spread. It goes to the vault, and the vault belongs to whoever deposits.</p>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div><dt className="text-[13px] opacity-70">Fee yield so far</dt><dd className="text-[30px] leading-tight font-semibold tracking-tight text-up tabular-nums">{e?.fees.apr != null ? `${(e.fees.apr * 100).toFixed(1)}%` : "—"}</dd></div>
            <div><dt className="text-[13px] opacity-70">Kept from traders</dt><dd className="text-[30px] leading-tight font-semibold tracking-tight tabular-nums">{e ? `$${e.fees.spreadUsd.toFixed(2)}` : "—"}</dd></div>
          </dl>
          <a className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground no-underline hover:opacity-90" {...linkProps("/vault")}>Start earning <Arrow /></a>
        </>
      ),
    },
  ];

  return (
    <div className="painted min-h-screen">
      <header className={cn("fixed inset-x-0 top-0 z-30 transition-colors duration-300", scrolled ? "border-b bg-background/80 text-foreground backdrop-blur-xl" : "text-white")}>
        <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-8 px-5">
          <a className="wordmark flex items-center gap-2 text-[22px] no-underline" {...linkProps("/")}><Logo />OffStock</a>
          <nav className={cn("hidden items-center gap-7 text-[15px] font-medium md:flex", scrolled ? "text-muted-foreground" : "text-white/85")} aria-label="Sections">
            <a {...linkProps("/how")} className="no-underline hover:opacity-100 hover:text-current">How it works</a>
            <a href="#night" className="no-underline">A night at the desk</a>
            <a href="#agents" className="no-underline">For agents</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className={scrolled ? "" : "[&_button]:text-white/85 [&_button:hover]:bg-white/15"}><ThemeToggle /></span>
            <a className={cn("inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-sm font-semibold no-underline", scrolled ? "bg-primary text-primary-foreground" : "glass text-foreground")} {...linkProps("/trade")}>Open the app <Arrow /></a>
          </div>
        </div>
      </header>

      <section
        ref={heroRef}
        onPointerMove={(ev) => {
          const r = heroRef.current?.getBoundingClientRect();
          if (!r || ev.pointerType !== "mouse") return;
          heroRef.current!.style.setProperty("--lx", `${ev.clientX - r.left}px`);
          heroRef.current!.style.setProperty("--ly", `${ev.clientY - r.top}px`);
        }}
        className="dusk group/hero relative isolate h-[min(100svh,920px)] min-h-[640px] overflow-hidden md:min-h-[900px]"
        aria-label="OffStock"
      >
        <div className="parallax absolute inset-0"><HeroFrames /></div>
        <div className="absolute inset-0 bg-gradient-to-b from-[#1b2550]/45 via-transparent to-transparent" aria-hidden="true" />
        <div className="lantern pointer-events-none absolute inset-0 opacity-0 group-hover/hero:opacity-100" aria-hidden="true" />
        <Motes />
        <div className="grain" aria-hidden="true" />
        <div className="relative mx-auto flex h-full max-w-[1320px] flex-col px-5 pt-36 sm:pt-40">
          <h1 className="hero-title max-w-[13ch] text-[46px] leading-[1.04] font-medium tracking-[-0.025em] text-white sm:text-[72px]" aria-label={HEADLINE}>
            {HEADLINE.split(" ").map((w, i) => <span key={i} aria-hidden="true"><span className="word" style={{ ["--w" as string]: i }}>{w}</span>{" "}</span>)}
          </h1>
          <p className="hero-title rise mt-5 max-w-[40ch] text-lg text-white/90" style={{ ["--i" as string]: 3 }}>Tokenized US stocks on weekends, holidays and overnight. Settled on Base.</p>
          <div className="rise mt-8 flex flex-wrap gap-3" style={{ ["--i" as string]: 4 }}>
            <a className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[15px] font-semibold text-[#14161b] no-underline shadow-sm hover:bg-white/90" {...linkProps(sym ? `/trade/${sym}` : "/trade")}>Start trading <Arrow /></a>
            <a className="glass inline-flex h-12 items-center rounded-full px-6 text-[15px] font-semibold no-underline" {...linkProps("/vault")}>Earn from trades</a>
          </div>

          {/* The live quote rests on the wet street, left of the stall. */}
          <a
            {...linkProps(sym ? `/trade/${sym}` : "/trade")}
            style={{ ...moveStyle(ch == null ? null : ch >= 0), ["--i" as string]: 5 }}
            className="glass rise mt-auto mb-36 hidden w-[340px] rounded-[22px] p-5 no-underline transition-transform hover:-translate-y-0.5 md:block"
          >
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-semibold">{sym ? `m${sym}` : "Loading"} <span className="font-normal opacity-65">{sym ? NAMES[sym] : ""}</span></p>
              <p className="text-[13px] opacity-65">{open ? "Live" : "After hours"}</p>
            </div>
            <p className="mt-1 text-[30px] leading-none font-semibold tracking-tight">{mover ? <Num value={mover.reference.price} /> : "—"}</p>
            {mover && <Change className="mt-1 text-sm" value={mover.reference.previousClose ? mover.reference.price - mover.reference.previousClose : null} pct={ch} label="last session" />}
            <div className="mt-3"><LineChart points={points} height={84} reference={mover?.reference.previousClose ?? null} held={!open} label={sym ? `m${sym} price, last session` : "Price"} /></div>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-black/10 pt-3 text-sm dark:border-white/15">
              <span><span className="opacity-65">Buy at </span><span className="font-semibold tabular-nums">{row?.ask != null ? `$${row.ask.toFixed(2)}` : row ? "sold out" : "—"}</span></span>
              <span><span className="opacity-65">Sell at </span><span className="font-semibold tabular-nums">{row?.bid != null ? `$${row.bid.toFixed(2)}` : "—"}</span></span>
            </div>
          </a>

          <a href="#night" style={{ ["--i" as string]: 6 }} className="glass rise absolute bottom-20 left-1/2 inline-flex -translate-x-1/2 items-center gap-2.5 rounded-full px-5 py-2.5 text-sm font-medium whitespace-nowrap no-underline">
            <span className={cn("live-dot size-2 rounded-full", open ? "bg-up" : "bg-[#f3b54a]")} aria-hidden="true" />
            <span className="max-w-[70vw] truncate">{status}</span>
          </a>
        </div>

        {reports.length > 0 && (
          <div className="tape rise absolute inset-x-0 bottom-0 overflow-hidden border-t border-white/12 bg-[#0b1024]/55 text-white backdrop-blur-md [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)]" style={{ ["--i" as string]: 7 }} aria-label="Prices now">
            <div className="tape-track">
              {[0, 1].map((copy) => (
                <ul key={copy} className="flex shrink-0" aria-hidden={copy === 1 || undefined}>
                  {reports.map((r) => {
                    const c = change(r);
                    const d = dealer.data?.symbols.find((x) => x.symbol === r.symbol);
                    return (
                      <li key={r.symbol}>
                        <a {...linkProps(`/trade/${r.symbol}`)} tabIndex={copy === 1 ? -1 : undefined} className="flex h-12 items-center gap-2.5 px-6 text-sm whitespace-nowrap no-underline hover:bg-white/8">
                          <span className="size-1.5 rounded-full bg-[#ffc56e] shadow-[0_0_8px_2px_rgb(255_190_110/0.6)]" aria-hidden="true" />
                          <b className="font-semibold">m{r.symbol}</b>
                          <span className="tabular-nums">${r.reference.price.toFixed(2)}</span>
                          {c != null && <span className={cn("tabular-nums", c >= 0 ? "text-[#5fe0a3]" : "text-[#ff9a80]")}>{c >= 0 ? "+" : "−"}{Math.abs(c).toFixed(2)}%</span>}
                          {d && <span className="tabular-nums text-white/60">{d.bid != null ? `$${d.bid.toFixed(2)}` : "—"} / {d.ask != null ? `$${d.ask.toFixed(2)}` : "sold out"}</span>}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          </div>
        )}
      </section>

      <main>
        <section id="night" className="scroll-mt-20 px-2 pt-24 pb-16 sm:px-3">
          <div className="mx-auto max-w-[720px] px-3 text-center">
            <h2 className="text-[34px] leading-[1.15] font-medium tracking-[-0.02em] sm:text-[44px]">While the exchange sleeps, the desk keeps working.</h2>
            <p className="mt-5 text-lg text-muted-foreground">AI agents watch the news, move the vault in and out of stocks, and quote you a price all night. Every call they make is written on-chain.</p>
          </div>

          <div
            ref={nightRef}
            onMouseEnter={() => setHold(true)}
            onMouseLeave={() => setHold(false)}
            onFocus={() => setHold(true)}
            onBlur={() => setHold(false)}
            className={cn("mx-auto mt-14 flex max-w-[1500px] flex-col gap-2 lg:h-[min(760px,84vh)] lg:min-h-[600px] lg:flex-row", (hold || !nightInView) && "paused")}
          >
            {chapters.map((c, i) => {
              const active = chapter === c.key;
              return (
                <Reveal
                  as="article"
                  key={c.key}
                  style={{ ["--i" as string]: i }}
                  className={cn("dusk chapter shutter relative isolate min-h-[560px] overflow-hidden rounded-[18px] lg:min-h-0", active ? "lg:flex-[5]" : "lg:flex-[1] lg:cursor-pointer")}
                  onClick={() => setChapter(c.key)}
                  onMouseEnter={() => matchMedia("(hover: hover) and (min-width: 1024px)").matches && setChapter(c.key)}
                >
                  <Scene name={c.scene} alt={c.alt} position={c.position} className="scene-drift" />
                  <div className="grain" aria-hidden="true" />
                  <div className="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-black/35 to-transparent" aria-hidden="true" />
                  <div className="relative flex h-full flex-col p-5 sm:p-6">
                    <button
                      type="button"
                      onClick={() => setChapter(c.key)}
                      aria-expanded={active}
                      className={cn("relative inline-flex w-fit items-center gap-2 overflow-hidden rounded-full px-3.5 py-2 text-[15px] font-semibold", active ? "bg-white text-[#14161b]" : "glass")}
                    >
                      <span className="opacity-50 tabular-nums">{i + 1}</span>{c.step}
                      {active && autoplay && (
                        <span className="absolute inset-x-0 bottom-0 hidden h-[3px] bg-black/8 lg:block" aria-hidden="true">
                          <span
                            key={c.key}
                            className="chapter-fill block h-full bg-[#14161b]/70"
                            style={{ ["--dur" as string]: `${CHAPTER_MS}ms` }}
                            onAnimationEnd={() => setChapter(chapters[(i + 1) % chapters.length]!.key)}
                          />
                        </span>
                      )}
                    </button>
                    <h3 className={cn("hero-title rise mt-4 max-w-[18ch] text-[30px] leading-[1.1] font-medium tracking-[-0.02em] text-white sm:text-[38px]", !active && "lg:hidden")}>{c.title}</h3>
                    <div style={{ ["--i" as string]: 1 }} className={cn("glass rise mt-auto w-full max-w-[420px] rounded-[20px] p-5", c.right && "lg:ml-auto", !active && "lg:hidden")}>{c.card}</div>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </section>

        <div className="mx-auto max-w-[1200px] px-5">
          {reports[0]?.week && (
            <section className="py-16">
              <h2 className="text-[32px] font-medium tracking-[-0.02em]">The market closes. OffStock doesn’t.</h2>
              <div className="mt-10"><WeekStrip week={reports[0].week} now={now} /></div>
            </section>
          )}

          <section id="earn" className="scroll-mt-20 border-t py-16" style={moveStyle(true)}>
            <div className="flex flex-wrap items-end justify-between gap-6">
              <h2 className="text-[32px] font-medium tracking-[-0.02em]">Earn from every trade</h2>
              <a className="inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-6 text-[15px] font-semibold text-primary-foreground no-underline hover:opacity-90" {...linkProps("/vault")}>Start earning <Arrow /></a>
            </div>
            <div className="mt-10"><EarnSteps spreadPct={e?.volume.avgSpreadBps != null ? e.volume.avgSpreadBps / 100 : null} vaultUsd={e?.bookValueUsd} navPerShare={e?.navPerShare} /></div>
          </section>

          <section className="border-t py-16">
            <h2 className="text-[32px] font-medium tracking-[-0.02em]">Eight stocks</h2>
            <ul className="mt-6 grid gap-x-12 sm:grid-cols-2">
              {reports.map((r) => {
                const c = change(r);
                return (
                  <li key={r.symbol} className="border-b">
                    <button onClick={() => navigate(`/trade/${r.symbol}`)} className="flex w-full items-center justify-between gap-4 py-4 text-left hover:opacity-80">
                      <span><span className="block font-semibold">m{r.symbol}</span><span className="block text-sm text-muted-foreground">{NAMES[r.symbol]}</span></span>
                      <span className={cn("min-w-[84px] rounded-full px-3 py-1.5 text-center text-sm font-semibold tabular-nums", c == null ? "bg-secondary" : c >= 0 ? "bg-up/12 text-up" : "bg-down/12 text-down")}>${r.reference.price.toFixed(2)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="border-t py-16">
            <h2 className="text-[32px] font-medium tracking-[-0.02em]">The desk on Base today</h2>
            <dl className="mt-10 grid gap-8 sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Trades settled</dt><dd className="mt-1 text-[40px] leading-none font-semibold tracking-tight tabular-nums"><CountUp value={pnl?.fills.length} format={(n) => Math.round(n).toLocaleString("en-US")} /></dd></div>
              <div><dt className="text-muted-foreground">In the vault</dt><dd className="mt-1 text-[40px] leading-none font-semibold tracking-tight tabular-nums"><CountUp value={pnl?.bookValueUsd} format={(n) => `$${Math.round(n).toLocaleString("en-US")}`} /></dd></div>
              <div><dt className="text-muted-foreground">Gas the desk paid for traders</dt><dd className="mt-1 text-[40px] leading-none font-semibold tracking-tight tabular-nums"><CountUp value={pnl?.costsByKind.gas} format={(n) => `$${n.toFixed(2)}`} /></dd></div>
            </dl>
            {net.data && <p className="mt-6 text-sm text-muted-foreground">Every trade is one transaction from the <ExtLink href={addressLink(network, net.data.vault)}>desk contract</ExtLink>. Traders sign; they never need ETH.</p>}
          </section>

          <section id="agents" className="grid scroll-mt-20 gap-10 border-t py-16 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div>
              <h2 className="text-[32px] font-medium tracking-[-0.02em]">Built for agents too</h2>
              <p className="mt-3 text-lg leading-relaxed text-muted-foreground">Same prices over HTTP{signalUsd != null && `; the risk signal is $${signalUsd.toFixed(2)} in USDC a call over x402`}.</p>
              <p className="mt-5 flex gap-6"><ExtLink href="/llms.txt">llms.txt</ExtLink><ExtLink href="/.well-known/agent.json">Agent card</ExtLink></p>
            </div>
            <div className="relative min-w-0 rounded-[18px] bg-secondary">
              <pre className="overflow-x-auto p-6 text-sm leading-relaxed"><code>{curl}</code></pre>
              <span className="absolute top-4 right-5"><CopyButton text={curl} /></span>
            </div>
          </section>
        </div>
        <section className="px-2 pt-6 pb-3 sm:px-3">
          <Reveal className="dusk shutter relative isolate mx-auto flex min-h-[560px] max-w-[1500px] flex-col justify-end overflow-hidden rounded-[22px] sm:min-h-[640px]">
            <Scene name="night" alt="The robot's stall, the only light on the street late at night" position="72% 58%" className="scene-drift" sizes="100vw" />
            <div className="grain" aria-hidden="true" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b1024]/75 via-[#0b1024]/15 to-transparent" aria-hidden="true" />
            <div className="relative p-6 sm:p-12">
              <h2 className="hero-title max-w-[16ch] text-[38px] leading-[1.08] font-medium tracking-[-0.02em] text-white sm:text-[60px]">The exchange closes. The stall stays lit.</h2>
              <p className="hero-title mt-4 max-w-[46ch] text-lg text-white/85">Buy or sell any hour of the week, and see your break-even before you confirm.</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[15px] font-semibold text-[#14161b] no-underline hover:bg-white/90" {...linkProps(sym ? `/trade/${sym}` : "/trade")}>Start trading <Arrow /></a>
                <a className="glass inline-flex h-12 items-center rounded-full px-6 text-[15px] font-semibold no-underline" {...linkProps("/how")}>How it works</a>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted-foreground">
          <span>{network === "base" ? "Base" : "Base Sepolia"}. Test stock tokens priced from live markets. Not investment advice.</span>
          <span className="flex gap-5">
            {net.data && <ExtLink href={addressLink(network, net.data.vault)}>Vault</ExtLink>}
            {net.data && <ExtLink href={`${addressLink(network, net.data.vault)}#events`}>Decision log</ExtLink>}
            {oracle.data?.contract && <ExtLink href={addressLink(network, oracle.data.contract.contractId)}>Price contract</ExtLink>}
            <a {...linkProps("/books")} className="font-semibold no-underline hover:underline">Books</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
