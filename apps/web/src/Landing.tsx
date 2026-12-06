import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { api, type PricePoint, type SessionReport } from "./api";
import { Logo, ThemeToggle } from "./brand";
import { LineChart } from "./chart";
import { duration } from "./format";
import { Change, CopyButton, ExtLink, moveStyle, Num } from "./kit";
import { NAMES } from "./names";
import { linkProps, navigate } from "./route";
import { useLive, useNow } from "./useLive";

const change = (r: SessionReport) => (r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null);

/** The last trading session of a price history (it ends where the price stops for over two hours). */
function lastSession(points: PricePoint[]) {
  for (let i = points.length - 1; i > 0; i--) if (points[i]!.t - points[i - 1]!.t > 2 * 3_600_000) return points.slice(i);
  return points;
}

export function Landing() {
  const now = useNow(30_000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const net = useLive(api.network, 300_000);
  const x402 = useLive(api.x402, 300_000);
  const oracle = useLive(api.oracle, 300_000);
  const earn = useLive(api.earnings, 300_000);
  const real = useLive(api.hederaStocks, 600_000).data;
  const realValue = real ? real.tokens.reduce((s, t) => s + (t.valueUsd ?? 0), 0) : null;
  const [history, setHistory] = useState<PricePoint[]>([]);

  useEffect(() => {
    document.title = "ClosedBell: trade tokenized US stocks after the bell";
  }, []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const open = reports.some((r) => r.cashOpen);
  const next = reports.find((r) => r.nextCashChange)?.nextCashChange;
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
  const network = net.data?.network ?? "testnet";
  const e = earn.data;
  const signalHbar = x402.data ? Number(x402.data.signal.priceTinybars) / 1e8 : null;
  const origin = typeof location !== "undefined" ? location.origin : "";
  const curl = `curl ${origin}/api/quote \\\n  -H 'content-type: application/json' \\\n  -d '{"symbol":"NVDA","side":"buy","sizeUsd":100}'`;
  const pill = "inline-flex h-12 items-center rounded-full px-7 text-[15px] font-bold no-underline";

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-8 px-5">
          <a className="flex items-center gap-2 text-[17px] font-bold no-underline" {...linkProps("/")}><Logo />ClosedBell</a>
          <nav className="hidden items-center gap-7 text-[15px] font-semibold text-muted-foreground md:flex" aria-label="Sections">
            <a {...linkProps("/how")} className="no-underline hover:text-foreground">How it works</a>
            <a href="#earn" className="no-underline hover:text-foreground">Earn</a>
            <a href="#agents" className="no-underline hover:text-foreground">For agents</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <a className="inline-flex h-10 items-center rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground no-underline hover:opacity-90" {...linkProps("/trade")}>Open the app</a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-5">
        <section className="grid items-center gap-12 py-16 lg:grid-cols-[minmax(0,1fr)_440px] lg:py-24">
          <div>
            <h1 className="max-w-[12ch] text-[48px] leading-[1.02] font-extrabold tracking-[-0.03em] sm:text-[68px]">Trade stocks after the bell.</h1>
            <p className="mt-6 max-w-[46ch] text-lg leading-relaxed text-muted-foreground">
              Firm prices on tokenized US stocks through nights, weekends and holidays, when the stock itself can't trade. See your break-even before you buy. Every trade settles on Hedera in one transaction.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <a className={cn(pill, "bg-primary text-primary-foreground hover:opacity-90")} {...linkProps(sym ? `/trade/${sym}` : "/trade")}>Start trading</a>
              <a className={cn(pill, "border hover:bg-accent")} {...linkProps("/vault")}>Earn the spread</a>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">{open ? "The exchange is open now." : next ? `The exchange is closed. It opens in ${duration(Date.parse(next.at) - now.getTime())}, and the desk is quoting now.` : "The desk quotes around the clock."}</p>
          </div>

          <a {...linkProps(sym ? `/trade/${sym}` : "/trade")} style={moveStyle(ch == null ? null : ch >= 0)} className="block rounded-3xl border p-7 no-underline shadow-[0_20px_60px_-20px_rgb(0_0_0/0.18)] transition-transform hover:-translate-y-0.5">
            <p className="text-sm font-semibold text-muted-foreground">{sym ? `m${sym}, ${NAMES[sym]}` : "Loading"}</p>
            <p className="mt-1 text-[36px] leading-none font-bold tracking-tight">{mover ? <Num value={mover.reference.price} /> : "—"}</p>
            {mover && <Change className="mt-1.5" value={mover.reference.previousClose ? mover.reference.price - mover.reference.previousClose : null} pct={ch} label="last session" />}
            <div className="mt-6"><LineChart points={points} height={170} reference={mover?.reference.previousClose ?? null} held={!open} label={sym ? `m${sym} price, last session` : "Price"} /></div>
            <div className="mt-6 grid grid-cols-2 gap-4 border-t pt-4 text-sm">
              <div><p className="text-muted-foreground">Desk sells at</p><p className="text-base font-semibold tabular-nums">{row?.ask != null ? `$${row.ask.toFixed(2)}` : "—"}</p></div>
              <div><p className="text-muted-foreground">Desk buys at</p><p className="text-base font-semibold tabular-nums">{row?.bid != null ? `$${row.bid.toFixed(2)}` : "—"}</p></div>
            </div>
            <span className="mt-5 flex h-12 items-center justify-center rounded-full bg-move text-[15px] font-bold text-white dark:text-black">Buy m{sym ?? ""}</span>
          </a>
        </section>

        <section className="border-t py-16">
          <h2 className="max-w-[24ch] text-[32px] font-bold tracking-tight">Stock tokens are already on Hedera. Almost nobody can trade them.</h2>
          <p className="mt-3 max-w-[60ch] text-lg leading-relaxed text-muted-foreground">
            Robinhood stock tokens exist on Hedera mainnet, but a pool that holds a stock can't follow the stock while it isn't trading. Every time it reopens somewhere else, the first trader takes the difference from whoever provided the liquidity. So nobody provides it.
          </p>
          <dl className="mt-10 grid gap-8 sm:grid-cols-3">
            <div><dt className="text-muted-foreground">Robinhood stock tokens on Hedera mainnet</dt><dd className="mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums">{realValue ? `$${Math.round(realValue / 1000)}k` : "—"}</dd></div>
            <div><dt className="text-muted-foreground">Liquidity in the only pool that trades one</dt><dd className="mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums">{real?.pool.liquidityUsd != null ? `$${real.pool.liquidityUsd.toFixed(0)}` : "—"}</dd></div>
            <div><dt className="text-muted-foreground">That pool's NVDA price vs the real one</dt><dd className={cn("mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums", (real?.pool.offFairPct ?? 0) < 0 ? "text-down" : "text-up")}>{real?.pool.offFairPct != null ? `${real.pool.offFairPct >= 0 ? "+" : "−"}${Math.abs(real.pool.offFairPct).toFixed(1)}%` : "—"}</dd></div>
          </dl>
          <p className="mt-6 text-sm text-muted-foreground">
            Read live from Hedera mainnet: {real ? real.tokens.map((t) => `${t.supply} ${t.symbol}`).join(", ") : "NVDA, AAPL, TSLA and SPY tokens"}, and the {real?.pool.venue ?? "SaucerSwap"} {real?.pool.pair ?? "HBAR/NVDA"} pool{real && <> (<ExtLink href={`https://hashscan.io/mainnet/account/${real.pool.id}`}>{real.pool.id}</ExtLink>)</>}. ClosedBell prices the closed hours, so whoever provides liquidity earns the spread instead of losing it.
          </p>
        </section>

        <section className="border-t py-16">
          <h2 className="text-[32px] font-bold tracking-tight">Eight stocks, quoted around the clock</h2>
          <ul className="mt-6 grid gap-x-12 sm:grid-cols-2">
            {reports.map((r) => {
              const c = change(r);
              return (
                <li key={r.symbol} className="border-b">
                  <button onClick={() => navigate(`/trade/${r.symbol}`)} className="flex w-full items-center justify-between gap-4 py-4 text-left hover:opacity-80">
                    <span><span className="block font-bold">m{r.symbol}</span><span className="block text-sm text-muted-foreground">{NAMES[r.symbol]}</span></span>
                    <span className={cn("min-w-[84px] rounded-lg px-2.5 py-1.5 text-center text-sm font-semibold tabular-nums", c == null ? "bg-secondary" : c >= 0 ? "bg-up/12 text-up" : "bg-down/12 text-down")}>${r.reference.price.toFixed(2)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section id="how" className="scroll-mt-20 border-t py-16" style={moveStyle(true)}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="text-[32px] font-bold tracking-tight">How it works</h2>
            <a {...linkProps("/how")} className="font-bold text-move no-underline hover:underline">Read the full guide</a>
          </div>
          <ol className="mt-10 grid gap-10 md:grid-cols-3">
            {[
              ["The stock stops trading", "Overnight, over the weekend and on holidays, the desk keeps quoting from the last real price, with a spread that widens the longer the stock has been shut."],
              ["You see the outcome first", "Before you buy, drag the opening price and see what you'd make or lose, with your break-even and the odds of reaching it."],
              ["One Hedera transaction", "Approve exactly the amount in your wallet. Your side and the desk's side settle together, or not at all."],
            ].map(([t, d], i) => (
              <li key={t}>
                <p className="text-5xl font-extrabold text-move">{i + 1}</p>
                <p className="mt-4 text-xl font-bold">{t}</p>
                <p className="mt-2 leading-relaxed text-muted-foreground">{d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="earn" className="grid scroll-mt-20 items-center gap-10 border-t py-16 md:grid-cols-2" style={moveStyle(true)}>
          <div>
            <h2 className="text-[32px] font-bold tracking-tight">Or be the other side</h2>
            <p className="mt-3 max-w-[46ch] text-lg leading-relaxed text-muted-foreground">The vault takes the other side of every trade and keeps the spread. Deposit cbUSD for shares and withdraw any time.</p>
            <a className={cn(pill, "mt-7 border hover:bg-accent")} {...linkProps("/vault")}>See the vault</a>
          </div>
          <div className="md:text-right">
            <p className="text-[72px] leading-none font-extrabold tracking-tight text-up">{e?.fees.apr != null ? `${(e.fees.apr * 100).toFixed(1)}%` : "—"}</p>
            <p className="mt-2 text-muted-foreground">fee yield a year, from what the vault has earned so far</p>
          </div>
        </section>

        <section id="agents" className="grid scroll-mt-20 gap-10 border-t py-16 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div>
            <h2 className="text-[32px] font-bold tracking-tight">Built for agents too</h2>
            <p className="mt-3 text-lg leading-relaxed text-muted-foreground">The same prices over HTTP.{signalHbar != null && ` The after-hours risk signal costs ${signalHbar} HBAR a call over x402.`} Contracts can read each stock’s price and uncertainty band on-chain, so a lender can value stock tokens over a weekend.</p>
            <p className="mt-5 flex gap-6"><ExtLink href="/llms.txt">llms.txt</ExtLink><ExtLink href="/.well-known/agent.json">Agent card</ExtLink></p>
          </div>
          <div className="relative min-w-0 rounded-2xl bg-secondary">
            <pre className="overflow-x-auto p-6 text-sm leading-relaxed"><code>{curl}</code></pre>
            <span className="absolute top-4 right-5"><CopyButton text={curl} /></span>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted-foreground">
          <span>Hedera {network}. Test stock tokens priced from live markets. Not investment advice.</span>
          <span className="flex gap-5">
            {net.data && <ExtLink href={`https://hashscan.io/${network}/account/${net.data.vault}`}>Vault</ExtLink>}
            {net.data?.hcsTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`}>Decision log</ExtLink>}
            {oracle.data?.contract && <ExtLink href={`https://hashscan.io/${network}/contract/${oracle.data.contract.contractId}`}>Price contract</ExtLink>}
            <a {...linkProps("/books")} className="font-semibold no-underline hover:underline">Books</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
