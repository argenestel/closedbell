import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { api, type PricePoint, type SessionReport } from "./api";
import { Logo, ThemeToggle } from "./brand";
import { LineChart } from "./chart";
import { duration } from "./format";
import { Change, CopyButton, ExtLink, moveStyle, Num } from "./kit";
import { EarnSteps, WeekStrip } from "./viz";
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
              Buy and sell tokenized US stocks at night, on weekends and on holidays. Settled on Hedera.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <a className={cn(pill, "bg-primary text-primary-foreground hover:opacity-90")} {...linkProps(sym ? `/trade/${sym}` : "/trade")}>Start trading</a>
              <a className={cn(pill, "border hover:bg-accent")} {...linkProps("/vault")}>Earn</a>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">{open ? "Exchange open now" : next ? `Exchange opens in ${duration(Date.parse(next.at) - now.getTime())}. Trading now.` : "Trading around the clock"}</p>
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

        {reports[0]?.week && (
          <section className="border-t py-16">
            <h2 className="text-[32px] font-bold tracking-tight">The market closes. ClosedBell doesn’t.</h2>
            <div className="mt-10"><WeekStrip week={reports[0].week} now={now} /></div>
          </section>
        )}

        <section id="earn" className="scroll-mt-20 border-t py-16" style={moveStyle(true)}>
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h2 className="text-[32px] font-bold tracking-tight">Earn from every trade</h2>
            <a className={cn(pill, "bg-primary text-primary-foreground hover:opacity-90")} {...linkProps("/vault")}>Start earning</a>
          </div>
          <dl className="mt-8 grid grid-cols-2 gap-6 sm:max-w-xl">
              <div><dt className="text-muted-foreground">Fee yield so far</dt><dd className="text-[44px] leading-none font-extrabold tracking-tight text-up tabular-nums">{e?.fees.apr != null ? `${(e.fees.apr * 100).toFixed(1)}%` : "—"}</dd></div>
              <div><dt className="text-muted-foreground">Kept from traders</dt><dd className="text-[44px] leading-none font-extrabold tracking-tight tabular-nums">{e ? `$${e.fees.spreadUsd.toFixed(2)}` : "—"}</dd></div>
          </dl>
          <div className="mt-12"><EarnSteps spreadPct={e?.volume.avgSpreadBps != null ? e.volume.avgSpreadBps / 100 : null} vaultUsd={e?.bookValueUsd} navPerShare={e?.navPerShare} /></div>
        </section>

        <section className="border-t py-16">
          <h2 className="text-[32px] font-bold tracking-tight">Eight stocks</h2>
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

        <section className="border-t py-16">
          <h2 className="text-[32px] font-bold tracking-tight">Stock tokens on Hedera mainnet today</h2>
          <dl className="mt-10 grid gap-8 sm:grid-cols-3">
            <div><dt className="text-muted-foreground">Robinhood stock tokens issued</dt><dd className="mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums">{realValue ? `$${Math.round(realValue / 1000)}k` : "—"}</dd></div>
            <div><dt className="text-muted-foreground">Liquidity to trade them</dt><dd className="mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums">{real?.pool.liquidityUsd != null ? `$${real.pool.liquidityUsd.toFixed(0)}` : "—"}</dd></div>
            <div><dt className="text-muted-foreground">That pool’s NVDA price is off by</dt><dd className={cn("mt-1 text-[40px] leading-none font-extrabold tracking-tight tabular-nums", (real?.pool.offFairPct ?? 0) < 0 ? "text-down" : "text-up")}>{real?.pool.offFairPct != null ? `${real.pool.offFairPct >= 0 ? "+" : "−"}${Math.abs(real.pool.offFairPct).toFixed(1)}%` : "—"}</dd></div>
          </dl>
          {real && <p className="mt-6 text-sm text-muted-foreground">Read live from the {real.pool.venue} {real.pool.pair} pool, <ExtLink href={`https://hashscan.io/mainnet/account/${real.pool.id}`}>{real.pool.id}</ExtLink>.</p>}
        </section>

        <section id="agents" className="grid scroll-mt-20 gap-10 border-t py-16 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div>
            <h2 className="text-[32px] font-bold tracking-tight">Built for agents too</h2>
            <p className="mt-3 text-lg leading-relaxed text-muted-foreground">Same prices over HTTP{signalHbar != null && `; the risk signal is ${signalHbar} HBAR a call over x402`}.</p>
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
