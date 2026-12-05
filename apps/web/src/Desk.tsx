import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Activity as ActivityIcon, BookOpen, CandlestickChart, ExternalLink, Moon, PiggyBank, Sun, SunMoon, WifiOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { api, type SessionReport } from "./api";
import { Activity } from "./Activity";
import { Books } from "./Books";
import { Earn } from "./Earn";
import { NAMES, Trade } from "./Trade";
import { fillEdge, hashscanTx, type Fill } from "./fills";
import { WalletButton, useWallet } from "./WalletButton";
import { Logo, useTheme } from "./brand";
import { compactUsd, duration, localDateTime, price } from "./format";
import { CopyButton, Delta, ExtLink, money, PageHeader, RowsSkeleton, SPRING, StockAvatar } from "./kit";
import { useLive, useNow } from "./useLive";
import { linkProps, navigate, pathFor, type Page } from "./route";

const PAGES: { id: Page; label: string; icon: typeof CandlestickChart }[] = [
  { id: "trade", label: "Trade", icon: CandlestickChart },
  { id: "vault", label: "Earn", icon: PiggyBank },
  { id: "activity", label: "Activity", icon: ActivityIcon },
  { id: "books", label: "Books", icon: BookOpen },
];
const TITLES: Record<Page, string> = { trade: "Trade", vault: "Earn", activity: "Activity", books: "Books", pools: "Mainnet pools" };
// Mainnet pools are read for price checks; show the liquid reference pairs, not every meme pool.
const BENCHMARK = new Set(["HBAR", "WHBAR", "USDC", "USDT", "SAUCE", "XSAUCE", "HBARX", "WBTC", "WETH", "HST", "PACK"]);


function FillSheet({ fill, network, onClose }: { fill: Fill | null; network: string; onClose: () => void }) {
  const [narrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches);
  const last = useRef<Fill | null>(null);
  if (fill) last.current = fill;
  const f = fill ?? last.current;
  const edge = f ? fillEdge(f) : 0;
  return (
    <Sheet open={fill != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={narrow ? "bottom" : "right"} className="gap-0 sm:max-w-md">
        {f && (
          <>
            <SheetHeader className="border-b pb-4">
              <div className="flex items-center gap-3">
                <StockAvatar symbol={f.symbol} size={44} />
                <div>
                  <SheetTitle className="text-lg">{f.side === "buy" ? "Desk sold" : "Desk bought"} m{f.symbol}</SheetTitle>
                  <SheetDescription>{NAMES[f.symbol]}, {localDateTime(f.at ?? f.consensusAt ?? "")}</SheetDescription>
                </div>
              </div>
            </SheetHeader>
            <div className="flex flex-col gap-5 overflow-y-auto p-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-muted p-3"><div className="text-xs font-semibold text-muted-foreground">Trade size</div><div className="text-xl font-extrabold tabular-nums">${f.notionalUsd.toFixed(2)}</div></div>
                <div className="rounded-2xl border border-up/25 bg-up/10 p-3"><div className="text-xs font-semibold text-muted-foreground">Vault earned</div><div className="text-xl font-extrabold text-up tabular-nums">{money(edge, 2)}</div></div>
              </div>
              <div>
                <div className="mb-2 flex justify-between text-xs font-semibold text-muted-foreground"><span>Fair ${f.fairValue.toFixed(2)}</span><span>Filled ${f.price.toFixed(2)}</span></div>
                <div className="relative h-2 rounded-full bg-muted">
                  <motion.span className="absolute inset-y-0 rounded-full bg-primary" initial={{ width: 0 }} animate={{ width: `${Math.min(100, (Math.abs(f.price - f.fairValue) / f.fairValue) * 100 * 25)}%` }} transition={SPRING.soft} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{((Math.abs(f.price - f.fairValue) / f.fairValue) * 100).toFixed(2)}% from fair value, kept by the vault.</p>
              </div>
              <dl className="flex flex-col divide-y rounded-2xl border text-sm">
                {[
                  ["Tokens", `${f.tokens.toFixed(8)} m${f.symbol}`],
                  ["Counterparty", <ExtLink key="c" href={`https://hashscan.io/${network}/account/${f.taker}`}>{f.taker}</ExtLink>],
                  ["Transaction", <span key="t" className="flex items-center gap-2"><code className="truncate text-xs">{f.txId}</code><CopyButton text={f.txId} /></span>],
                ].map(([k, v]) => (
                  <div key={String(k)} className="flex items-center justify-between gap-3 px-3 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 text-right font-semibold tabular-nums">{v}</dd></div>
                ))}
              </dl>
              <Button asChild variant="outline" className="rounded-full"><a href={hashscanTx(network, f.txId)} target="_blank" rel="noreferrer">Open on HashScan <ExternalLink /></a></Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Ticker({ reports, symbol, onPick }: { reports: SessionReport[]; symbol: string; onPick: (s: string) => void }) {
  return (
    <nav className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 [mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-32px),transparent)] sm:-mx-6 sm:px-6" aria-label="Stock tokens">
      {reports.map((r, i) => {
        const prev = r.reference.previousClose;
        const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
        const on = symbol === r.symbol;
        return (
          <motion.button
            key={r.symbol}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING.soft, delay: i * 0.03 }}
            aria-pressed={on}
            onClick={() => onPick(r.symbol)}
            className={cn("relative flex shrink-0 items-center gap-2.5 rounded-2xl border bg-card px-3 py-2 text-left transition-colors hover:border-[var(--line-strong)]", on && "border-primary/50")}
          >
            {on && <motion.span layoutId="ticker-on" className="absolute inset-0 rounded-2xl bg-primary/8 ring-1 ring-primary/40" transition={SPRING.snappy} />}
            <StockAvatar symbol={r.symbol} size={28} />
            <span className="relative flex flex-col">
              <span className="text-xs font-bold">m{r.symbol}</span>
              <span className="text-sm font-extrabold tabular-nums">${r.reference.price.toFixed(2)}</span>
            </span>
            <Delta value={ch} className="relative" />
          </motion.button>
        );
      })}
    </nav>
  );
}

export default function Desk({ page, routeSymbol }: { page: Page; routeSymbol?: string }) {
  const { theme, toggle } = useTheme();
  const now = useNow(30_000);
  const wallet = useWallet();
  const [lastSymbol, setLastSymbol] = useState(() => localStorage.getItem("cb-symbol") ?? "AAPL");
  const symbol = routeSymbol ?? lastSymbol;
  useEffect(() => {
    if (routeSymbol) { setLastSymbol(routeSymbol); localStorage.setItem("cb-symbol", routeSymbol); }
  }, [routeSymbol]);
  useEffect(() => {
    document.title = page === "trade" ? `m${symbol} after hours | ClosedBell` : `${TITLES[page]} | ClosedBell`;
  }, [page, symbol]);
  const setSymbol = (s: string) => navigate(pathFor("trade", s), { replace: page === "trade" });
  const [openFill, setOpenFill] = useState<Fill | null>(null);

  const net = useLive(api.network, 300_000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const pools = useLive(api.pools, 60_000);
  const nav = useLive(api.vault, 15_000);
  const pnl = useLive(api.pnl, 10_000);

  const lastGood = useRef(new Map<string, SessionReport>());
  const reports = useMemo(() => {
    for (const r of market.data ?? []) if (!r.error) lastGood.current.set(r.symbol, r);
    return (market.data ?? []).map((r) => (r.error ? lastGood.current.get(r.symbol) : r)).filter((r): r is SessionReport => !!r && !r.error);
  }, [market.data]);
  const network = net.data?.network ?? "testnet";
  const anyOpen = reports.some((r) => r.cashOpen);
  const nextChange = reports.find((r) => r.nextCashChange)?.nextCashChange;
  const refreshAll = () => {
    void wallet.refresh(true);
    void pnl.refresh();
    void nav.refresh();
    void dealer.refresh();
  };
  const go = (pg: Page, s?: string) => navigate(pathFor(pg, pg === "trade" ? s ?? symbol : undefined));

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        <div className="flex min-h-screen flex-col">
          <header className="sticky top-0 z-30 border-b bg-background/75 backdrop-blur-xl">
            <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
              <a className="brand mr-2" {...linkProps("/")}><Logo /><span className="hidden sm:inline">ClosedBell</span></a>
              <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
                {PAGES.map((pg) => {
                  const on = page === pg.id;
                  return (
                    <a key={pg.id} aria-current={on ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("relative flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-bold no-underline transition-colors", on ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                      {on && <motion.span layoutId="nav-on" className="absolute inset-0 rounded-full bg-secondary ring-1 ring-border" transition={SPRING.snappy} />}
                      <pg.icon className={cn("relative size-4", on && "text-primary")} />
                      <span className="relative">{pg.label}</span>
                    </a>
                  );
                })}
              </nav>
              <div className="ml-auto flex items-center gap-2">
                <span className={cn("hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold sm:flex", anyOpen ? "border-up/30 bg-up/10 text-up" : "border-moon/30 bg-moon/10 text-moon")}>
                  {anyOpen ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                  {anyOpen
                    ? nextChange ? `Market open, closes in ${duration(Date.parse(nextChange.at) - now.getTime())}` : "Market open"
                    : nextChange ? `After hours, opens in ${duration(Date.parse(nextChange.at) - now.getTime())}` : "After hours"}
                </span>
                <Button variant="ghost" size="icon" className="rounded-full" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span key={theme} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }} transition={SPRING.snappy}>
                      {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
                    </motion.span>
                  </AnimatePresence>
                </Button>
                <WalletButton wallet={wallet} network={network} />
              </div>
            </div>
          </header>

          {[market, dealer, net].some((x) => x.error && !x.data) && (
            <div className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-center text-sm font-semibold text-warn" role="status">
              <WifiOff className="mr-2 inline size-4" />The desk isn't answering right now. This page retries on its own.
            </div>
          )}

          <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pt-6 pb-28 sm:px-6 md:pb-12">
            {page === "trade" && <Ticker reports={reports} symbol={symbol} onPick={setSymbol} />}
            <AnimatePresence mode="wait">
              <motion.div key={page} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
                {page === "trade" && (
                  <Trade symbol={symbol} onSymbol={setSymbol} reports={reports} dealer={dealer.data} fills={pnl.data?.fills ?? []} network={network} wallet={wallet} onFilled={refreshAll} onOpenFill={setOpenFill} />
                )}
                {page === "vault" && <Earn nav={nav.data} navError={nav.error} wallet={wallet} network={network} onChanged={refreshAll} />}
                {page === "activity" && <Activity pnl={pnl.data} net={net.data} network={network} onOpenFill={setOpenFill} />}
                {page === "books" && <Books pnl={pnl.data} dealer={dealer.data} dealerError={dealer.error} net={net.data} network={network} onTrade={(s) => go("trade", s)} />}
                {page === "pools" && (
                  <section>
                    <PageHeader title="Mainnet pools" icon={SunMoon} sub="SaucerSwap V2 liquidity on Hedera mainnet, read for price checks." />
                    {pools.data && pools.data.length > 0 ? (
                      <div className="rounded-2xl border bg-card">
                        <Table>
                          <TableHeader><TableRow><TableHead>Pool</TableHead><TableHead>Fee</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="text-right">TVL</TableHead></TableRow></TableHeader>
                          <TableBody>
                            {pools.data.filter((pl) => BENCHMARK.has(pl.token0.symbol) && BENCHMARK.has(pl.token1.symbol)).slice(0, 12).map((pl) => (
                              <TableRow key={String(pl.id)}>
                                <TableCell className="font-bold">{pl.token0.symbol} / {pl.token1.symbol}</TableCell>
                                <TableCell className="text-muted-foreground tabular-nums">{(pl.fee / 10_000).toFixed(2)}%</TableCell>
                                <TableCell className="text-right tabular-nums">{price(pl.price)} <span className="text-xs text-muted-foreground">{pl.token1.symbol}</span></TableCell>
                                <TableCell className="text-right tabular-nums">{compactUsd(pl.tvlUsd)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : <RowsSkeleton rows={6} />}
                  </section>
                )}
              </motion.div>
            </AnimatePresence>
          </main>

          <nav className="fixed inset-x-3 bottom-3 z-30 grid grid-cols-4 rounded-2xl border bg-popover/90 p-1 shadow-2xl backdrop-blur-xl md:hidden" aria-label="Main">
            {PAGES.map((pg) => {
              const on = page === pg.id;
              return (
                <a key={pg.id} aria-current={on ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("relative flex flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] font-bold no-underline", on ? "text-foreground" : "text-muted-foreground")}>
                  {on && <motion.span layoutId="mnav-on" className="absolute inset-0 rounded-xl bg-secondary" transition={SPRING.snappy} />}
                  <pg.icon className={cn("relative size-5", on && "text-primary")} />
                  <span className="relative">{pg.label}</span>
                </a>
              );
            })}
          </nav>

          <footer className="border-t">
            <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-muted-foreground sm:px-6">
              <span>{network === "mainnet" ? "Hedera mainnet." : "Hedera testnet. Test stock tokens priced from live markets."}</span>
              <span className="flex flex-wrap gap-4">
                {net.data && <ExtLink href={`https://hashscan.io/${network}/account/${net.data.vault}`} className="text-muted-foreground">Vault {net.data.vault}</ExtLink>}
                {net.data?.hcsTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`} className="text-muted-foreground">Decision log</ExtLink>}
                <ExtLink href="/llms.txt" className="text-muted-foreground">For agents</ExtLink>
                <button className="font-semibold hover:text-foreground" onClick={() => go("pools")}>Mainnet pools</button>
              </span>
            </div>
          </footer>
          <FillSheet fill={openFill} network={network} onClose={() => setOpenFill(null)} />
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}
