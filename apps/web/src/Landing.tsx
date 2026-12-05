import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, type SessionReport } from "./api";
import { Logo, PalettePicker, ThemeToggle } from "./brand";
import { Chg, CopyButton, ExtLink, money, Stat, Tick } from "./kit";
import { NAMES } from "./names";
import { linkProps, navigate } from "./route";
import { useLive, useNow } from "./useLive";

const pad = (n: number) => String(n).padStart(2, "0");
const change = (r: SessionReport) => (r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null);
function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const hms = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d > 0 ? `${d}d ${hms}` : hms;
}

/** True once the element has scrolled into view, so the schematics start when someone can see them. */
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setInView(true), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);
  return [ref, inView] as const;
}

/* ---------- Four schematics, one per step ---------- */

const Grid = () => <g>{[30, 55, 80].map((y) => <line key={y} x1="0" x2="200" y1={y} y2={y} className="s-grid" />)}</g>;
const SceneHold = () => (
  <svg viewBox="0 0 200 110" className="scene scene-hold" aria-hidden="true">
    <Grid />
    <path d="M6,78 L26,68 L44,74 L62,54 L80,62 L100,48" pathLength={1} className="s-line" />
    <line x1="100" x2="194" y1="48" y2="48" pathLength={1} className="s-held" />
    <line x1="100" x2="100" y1="8" y2="102" className="s-bell" />
    <circle cx="100" cy="48" r="3.5" className="s-dot" />
    <text x="104" y="104" className="s-label">close</text>
  </svg>
);
const SceneWiden = () => (
  <svg viewBox="0 0 200 110" className="scene" aria-hidden="true">
    <Grid />
    <g className="s-cone">
      <path d="M20,55 C70,38 120,22 194,12 L194,98 C120,88 70,72 20,55 Z" className="s-band" />
      <path d="M20,55 C70,38 120,22 194,12" className="s-edge" />
      <path d="M20,55 C70,72 120,88 194,98" className="s-edge" />
    </g>
    <line x1="20" x2="194" y1="55" y2="55" className="s-mid" />
    <text x="150" y="9" className="s-label">ask</text>
    <text x="150" y="108" className="s-label">bid</text>
  </svg>
);
const SceneOutcome = () => (
  <svg viewBox="0 0 200 110" className="scene" aria-hidden="true">
    <Grid />
    <line x1="6" x2="194" y1="55" y2="55" className="s-zero" />
    <path d="M10,92 L130,55" pathLength={1} className="s-loss" />
    <path d="M130,55 L190,36" pathLength={1} className="s-gain" />
    <line x1="130" x2="130" y1="8" y2="102" className="s-be" />
    <text x="134" y="16" className="s-label">break-even</text>
  </svg>
);
const SceneSettle = () => (
  <svg viewBox="0 0 200 110" className="scene" aria-hidden="true">
    <rect x="14" y="31" width="48" height="48" rx="4" className="s-party" />
    <rect x="138" y="31" width="48" height="48" rx="4" className="s-party" />
    <circle cx="38" cy="55" r="9" className="s-coin s-usd" />
    <circle cx="162" cy="55" r="9" className="s-coin s-stock" />
    <path d="M88,57 l9,9 l18,-20" className="s-check" pathLength={1} />
    <text x="20" y="96" className="s-label">you</text>
    <text x="144" y="96" className="s-label">vault</text>
  </svg>
);
const STEPS: { Scene: () => ReactNode; title: string; body: string }[] = [
  { Scene: SceneHold, title: "The exchange closes", body: "The desk holds the last real price as fair value." },
  { Scene: SceneWiden, title: "The quote widens with time", body: "Bid and ask spread out by how far the stock could move before the next open." },
  { Scene: SceneOutcome, title: "You see your outcome first", body: "Break-even, the odds of reaching it, and your profit or loss if it opens up or down." },
  { Scene: SceneSettle, title: "One Hedera transaction", body: "You approve the exact amount. Both sides settle together, or not at all." },
];

export function Landing() {
  const now = useNow(1000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const pnl = useLive(api.pnl, 60_000);
  const net = useLive(api.network, 300_000);
  const x402 = useLive(api.x402, 300_000);
  const earn = useLive(api.earnings, 300_000);
  const [stepsRef, stepsIn] = useInView<HTMLOListElement>();

  useEffect(() => {
    document.title = "ClosedBell: tokenized US stocks, quoted when the exchange is closed";
  }, []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const open = reports.some((r) => r.cashOpen);
  const next = reports.find((r) => r.nextCashChange)?.nextCashChange;
  const clock = next ? countdown(Date.parse(next.at) - now.getTime()) : null;
  const network = net.data?.network ?? "testnet";
  const p = pnl.data;
  const e = earn.data;
  const volume = p ? p.fills.reduce((s, f) => s + f.notionalUsd, 0) : null;
  const signalHbar = x402.data ? Number(x402.data.signal.priceTinybars) / 1e8 : null;
  const origin = typeof location !== "undefined" ? location.origin : "";
  const curl = `curl ${origin}/api/quote \\\n  -H 'content-type: application/json' \\\n  -d '{"symbol":"NVDA","side":"buy","sizeUsd":100}'`;
  const deskDown = !!market.error && !market.data;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b bg-background">
        <div className="flex h-11 items-center gap-5 px-3">
          <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
          <nav className="hidden h-full items-stretch text-[13px] md:flex" aria-label="Sections">
            {[["#how", "How it works"], ["#earn", "Earn"], ["#agents", "For agents"]].map(([h, l]) => (
              <a key={h} href={h} className="flex items-center px-3 text-muted-foreground no-underline hover:text-foreground">{l}</a>
            ))}
            <a {...linkProps("/books")} className="flex items-center px-3 text-muted-foreground no-underline hover:text-foreground">Books</a>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-1.5 text-[12px] text-muted-foreground tabular-nums sm:flex">
              <span className={`size-1.5 rounded-full ${open ? "bg-up" : "bg-primary"}`} />
              {deskDown ? "Desk reconnecting" : `${open ? "Market open, closes in" : "After hours, opens in"} ${clock ?? "—"}`}
            </span>
            <PalettePicker />
            <ThemeToggle />
            <a className="inline-flex h-7 items-center rounded-[4px] bg-primary px-3 text-[12px] font-semibold text-primary-foreground no-underline hover:bg-primary/90" {...linkProps("/trade")}>Open the desk</a>
          </div>
        </div>
      </header>

      <main className="min-w-0 flex-1 p-3">
        <div className="grid gap-px border bg-border [&>*]:min-w-0">
          {/* Hero: the pitch beside the live board */}
          <div className="grid gap-px bg-border lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <section className="flex flex-col justify-between gap-8 bg-card p-6 sm:p-8">
              <div>
                <p className="mb-5 flex items-center gap-2 text-[12px] text-muted-foreground tabular-nums">
                  <span className="rounded-[3px] border border-primary/50 px-1.5 py-0.5 text-brass">{open ? "Market open" : "After hours"}</span>
                  {clock && <span>{open ? "closes" : "opens"} in {clock}</span>}
                </p>
                <h1 className="max-w-[14ch] text-[40px] font-semibold leading-[1.05] tracking-[-0.02em] sm:text-[52px]">The exchange closes. The desk keeps quoting.</h1>
                <p className="mt-5 max-w-[46ch] text-[15px] leading-relaxed text-muted-foreground">
                  A firm bid and ask on eight tokenized US stocks, nights and weekends, with the spread priced from how far each stock could move before the open. Every trade settles in one Hedera transaction.
                </p>
                <div className="mt-7 flex flex-wrap gap-2">
                  <a className="inline-flex h-10 items-center rounded-[4px] bg-primary px-5 text-[14px] font-semibold text-primary-foreground no-underline hover:bg-primary/90" {...linkProps("/trade")}>Trade now</a>
                  <a className="inline-flex h-10 items-center rounded-[4px] border px-5 text-[14px] no-underline hover:bg-accent" {...linkProps("/vault")}>Earn the spread</a>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 sm:grid-cols-4">
                <Stat label="Trades settled">{p ? p.fills.length : "—"}</Stat>
                <Stat label="Volume">{volume != null ? money(volume, 0) : "—"}</Stat>
                <Stat label="Vault fee yield">{e?.fees.apr != null ? <span className={e.fees.apr >= 0 ? "text-up" : "text-down"}>{(e.fees.apr * 100).toFixed(1)}%</span> : "—"}</Stat>
                <Stat label="Book value">{p ? money(p.bookValueUsd, 0) : "—"}</Stat>
              </div>
            </section>

            <section className="flex min-w-0 flex-col bg-card">
              <header className="flex h-9 items-center justify-between border-b px-3">
                <h2 className="text-[12px] font-semibold">Live desk quotes</h2>
                <span className="text-[11px] text-muted-foreground">click a stock to trade it</span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b">
                    <tr className="text-[11px] text-muted-foreground">
                      <th className="h-8 px-3 text-left font-normal">Stock</th>
                      <th className="h-8 px-3 text-right font-normal">Last</th>
                      <th className="h-8 px-3 text-right font-normal">Change</th>
                      <th className="h-8 px-3 text-right font-normal">Desk bid</th>
                      <th className="h-8 px-3 text-right font-normal">Desk ask</th>
                      <th className="h-8 px-3 text-right font-normal">Spread</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {reports.length === 0 && Array.from({ length: 8 }, (_, i) => <tr key={i}><td colSpan={6} className="h-10 px-3"><div className="h-3 w-2/3 animate-pulse rounded-[2px] bg-muted" /></td></tr>)}
                    {reports.map((r) => {
                      const d = dealer.data?.symbols.find((s) => s.symbol === r.symbol);
                      return (
                        <tr key={r.symbol} className="cursor-pointer hover:bg-accent/60" onClick={() => navigate(`/trade/${r.symbol}`)}>
                          <td className="h-10 px-3"><a {...linkProps(`/trade/${r.symbol}`)} className="font-semibold no-underline">m{r.symbol}</a> <span className="hidden text-muted-foreground sm:inline">{NAMES[r.symbol]}</span></td>
                          <td className="h-10 px-3 text-right tabular-nums"><Tick value={r.reference.price}>${r.reference.price.toFixed(2)}</Tick></td>
                          <td className="h-10 px-3 text-right"><Chg value={change(r)} /></td>
                          <td className="h-10 px-3 text-right tabular-nums"><Tick value={d?.bid}>{d?.bid != null ? `$${d.bid.toFixed(2)}` : "—"}</Tick></td>
                          <td className="h-10 px-3 text-right tabular-nums"><Tick value={d?.ask}>{d?.ask != null ? `$${d.ask.toFixed(2)}` : "—"}</Tick></td>
                          <td className="h-10 px-3 text-right tabular-nums text-brass">{d?.halfSpreadBps != null ? `±${(d.halfSpreadBps / 100).toFixed(2)}%` : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-auto border-t px-3 py-2 text-[11px] text-muted-foreground">
                {open ? "Exchange open: spreads are tight and prices live." : "Exchange closed: spreads are wider because the last real price is getting older."}
              </p>
            </section>
          </div>

          {/* How it works */}
          <section id="how" className="scroll-mt-14 bg-card">
            <header className="flex h-9 items-center border-b px-3"><h2 className="text-[12px] font-semibold">How it works</h2></header>
            <ol ref={stepsRef} className={`scenes grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4${stepsIn ? " in" : ""}`}>
              {STEPS.map(({ Scene, title, body }, i) => (
                <li key={title} className="flex flex-col gap-3 bg-card p-4" style={{ "--i": i } as CSSProperties}>
                  <Scene />
                  <div>
                    <h3 className="text-[13px] font-semibold"><span className="mr-2 text-brass tabular-nums">{i + 1}</span>{title}</h3>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {/* Who earns */}
          <div id="earn" className="grid scroll-mt-14 gap-px bg-border md:grid-cols-2">
            <section className="bg-card p-4">
              <h2 className="text-[13px] font-semibold">Traders</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">Buy or sell when the exchange is shut. Connect a browser wallet, approve exactly the order amount, and see the price you get and your break-even before you confirm.</p>
              <a className="mt-3 inline-block text-[12px] text-brass no-underline hover:underline" {...linkProps("/trade")}>Open the order ticket</a>
            </section>
            <section className="bg-card p-4">
              <h2 className="text-[13px] font-semibold">Depositors</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">The vault is the other side of every trade and keeps the spread. Deposit cbUSD for shares; withdraw any time.</p>
              <div className="mt-3 flex gap-6">
                <Stat label="Fee yield, a year">{e?.fees.apr != null ? `${(e.fees.apr * 100).toFixed(1)}%` : "—"}</Stat>
                <Stat label="Share price">{e ? `$${e.navPerShare.toFixed(4)}` : "—"}</Stat>
                <Stat label="Held in stock">{e?.exposure.stockShare != null ? `${(e.exposure.stockShare * 100).toFixed(0)}%` : "—"}</Stat>
              </div>
            </section>
          </div>

          {/* For agents */}
          <div id="agents" className="grid scroll-mt-14 gap-px bg-border md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] [&>*]:min-w-0">
            <section className="bg-card p-4">
              <h2 className="text-[13px] font-semibold">For agents</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">The same quotes over HTTP. {signalHbar != null && `The after-hours risk signal costs ${signalHbar} HBAR a call over x402.`}</p>
              <p className="mt-3 flex gap-4 text-[12px]">
                <ExtLink href="/llms.txt">llms.txt</ExtLink>
                <ExtLink href="/.well-known/agent.json">Agent card</ExtLink>
              </p>
            </section>
            <section className="relative bg-card">
              <pre className="overflow-x-auto p-4 text-[12px] leading-relaxed text-foreground"><code>{curl}</code></pre>
              <span className="absolute top-3 right-3"><CopyButton text={curl} /></span>
            </section>
          </div>

          {/* Proof */}
          {net.data && (
            <section className="flex flex-wrap items-center gap-x-6 gap-y-1.5 bg-card px-3 py-2.5 text-[12px] text-muted-foreground">
              <span>On Hedera {network}:</span>
              <ExtLink href={`https://hashscan.io/${network}/account/${net.data.vault}`}>Vault {net.data.vault}</ExtLink>
              {net.data.hcsTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`}>Risk decisions {net.data.hcsTopic}</ExtLink>}
              {net.data.ledgerTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.ledgerTopic}`}>Hourly ledger {net.data.ledgerTopic}</ExtLink>}
            </section>
          )}
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-[11px] text-muted-foreground">
        <span>Hedera {network}. Test stock tokens priced from live markets. Not investment advice.</span>
        <span className="flex gap-4">
          {[["/trade", "Trade"], ["/vault", "Earn"], ["/activity", "Activity"], ["/books", "Books"]].map(([h, l]) => (
            <a key={h} {...linkProps(h)} className="no-underline hover:text-foreground">{l}</a>
          ))}
        </span>
      </footer>
    </div>
  );
}
