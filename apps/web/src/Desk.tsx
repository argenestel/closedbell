import { botName } from "./bots";
import { MotionConfig } from "motion/react";
import { CircleHelp, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { api, type SessionReport } from "./api";
import { Activity } from "./Activity";
import { Books } from "./Books";
import { Earn } from "./Earn";
import { How } from "./How";
import { NAMES, Trade } from "./Trade";
import { fillEdge, hashscanTx, type Fill } from "./fills";
import { WalletButton, useWallet } from "./WalletButton";
import { Logo, ThemeToggle } from "./brand";
import { compactUsd, duration, localDateTime, marketLine, price } from "./format";
import { CopyButton, ExtLink, money, pctText, Row, RowsSkeleton } from "./kit";
import { useLive, useNow } from "./useLive";
import { linkProps, navigate, pathFor, type Page } from "./route";

const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "vault", label: "Earn" },
  { id: "activity", label: "Activity" },
  { id: "books", label: "Books" },
];
const TITLES: Record<Page, string> = { trade: "Trade", vault: "Earn", activity: "Activity", books: "Books", pools: "Mainnet pools", how: "How it works" };
const BENCHMARK = new Set(["HBAR", "WHBAR", "USDC", "USDT", "SAUCE", "XSAUCE", "HBARX", "WBTC", "WETH", "HST", "PACK"]);

function FillSheet({ fill, network, bots, onClose }: { fill: Fill | null; network: string; bots: string[]; onClose: () => void }) {
  const [narrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches);
  const last = useRef<Fill | null>(null);
  if (fill) last.current = fill;
  const f = fill ?? last.current;
  return (
    <Sheet open={fill != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={narrow ? "bottom" : "right"} className="gap-0 sm:max-w-md">
        {f && (
          <>
            <SheetHeader className="p-6 pb-2">
              <SheetDescription>{NAMES[f.symbol]}</SheetDescription>
              <SheetTitle className="text-2xl font-bold">Market {f.side === "buy" ? "buy" : "sell"}, m{f.symbol}</SheetTitle>
              <p className="text-3xl font-bold tabular-nums">${f.notionalUsd.toFixed(2)}</p>
            </SheetHeader>
            <div className="px-6 pb-6">
              <div className="border-t pt-2">
                <Row k="Shares">{f.tokens.toFixed(6)}</Row>
                <Row k="Price">${f.price.toFixed(2)}</Row>
                <Row k="Fair value then">${f.fairValue.toFixed(2)}</Row>
                <Row k="Kept by the vault"><span className="text-up">{money(fillEdge(f), 3)}</span></Row>
                <Row k="Filled">{localDateTime(f.at ?? f.consensusAt ?? "")}</Row>
                <Row k="Trader"><ExtLink href={`https://hashscan.io/${network}/account/${f.taker}`}>{botName(f.taker, bots) ? `${botName(f.taker, bots)}, a desk bot (${f.taker})` : f.taker}</ExtLink></Row>
                <Row k="Transaction"><span className="flex items-center justify-end gap-3"><span className="truncate text-sm">{f.txId}</span><CopyButton text={f.txId} /></span></Row>
              </div>
              <a href={hashscanTx(network, f.txId)} target="_blank" rel="noreferrer" className="mt-6 flex h-11 items-center justify-center rounded-full border font-semibold hover:bg-accent">View on HashScan</a>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function StockSearch({ open, onOpenChange, reports, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; reports: SessionReport[]; onPick: (s: string) => void }) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search stocks" description="Search the stock tokens the desk quotes">
      <CommandInput placeholder="Search stocks" />
      <CommandList>
        <CommandEmpty>No stock matches that.</CommandEmpty>
        <CommandGroup heading="Stocks">
          {reports.map((r) => {
            const pc = r.reference.previousClose ? ((r.reference.price - r.reference.previousClose) / r.reference.previousClose) * 100 : null;
            return (
              <CommandItem key={r.symbol} value={`${r.symbol} m${r.symbol} ${NAMES[r.symbol] ?? ""}`} onSelect={() => { onPick(r.symbol); onOpenChange(false); }} className="py-2.5">
                <span className="w-16 font-semibold">m{r.symbol}</span>
                <span className="text-muted-foreground">{NAMES[r.symbol]}</span>
                <span className="ml-auto tabular-nums">${r.reference.price.toFixed(2)}</span>
                {pc != null && <span className={cn("w-16 text-right tabular-nums", pc >= 0 ? "text-up" : "text-down")}>{pctText(pc)}</span>}
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

export default function Desk({ page, routeSymbol }: { page: Page; routeSymbol?: string }) {
  const now = useNow(30_000);
  const wallet = useWallet();
  const [lastSymbol, setLastSymbol] = useState(() => localStorage.getItem("cb-symbol") ?? "AAPL");
  const symbol = routeSymbol ?? lastSymbol;
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (routeSymbol) { setLastSymbol(routeSymbol); localStorage.setItem("cb-symbol", routeSymbol); }
  }, [routeSymbol]);
  useEffect(() => {
    document.title = page === "trade" ? `m${symbol} | ClosedBell` : `${TITLES[page]} | ClosedBell`;
  }, [page, symbol]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching((s) => !s); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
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
  const refreshAll = () => {
    void wallet.refresh(true);
    void pnl.refresh();
    void nav.refresh();
    void dealer.refresh();
  };
  const lastTick = pnl.data?.snapshots[pnl.data.snapshots.length - 1]?.at;
  const goTrade = (s: string) => navigate(pathFor("trade", s), { replace: page === "trade" });

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        <div className="flex min-h-screen flex-col">
          <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur">
            <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-6 px-5">
              <a className="wordmark flex items-center gap-2 text-[21px] no-underline" {...linkProps("/")}><Logo /><span className="hidden sm:inline">ClosedBell</span></a>
              <button onClick={() => setSearching(true)} aria-label="Search stocks" className="flex h-10 min-w-0 shrink items-center gap-2 rounded-full bg-secondary px-3 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground sm:w-full sm:max-w-xs sm:px-4">
                <Search className="size-4" /><span className="hidden sm:inline">Search stocks</span>
              </button>
              <nav className="ml-auto hidden shrink-0 items-center gap-6 md:flex" aria-label="Main">
                {PAGES.map((pg) => (
                  <a key={pg.id} aria-current={page === pg.id ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("text-[15px] font-semibold no-underline transition-colors", page === pg.id ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {pg.label}
                  </a>
                ))}
              </nav>
              <div className="ml-auto flex shrink-0 items-center gap-1 md:ml-0">
                <a {...linkProps("/how")} aria-label="How it works" title="How it works" className={cn("grid size-9 place-items-center rounded-full hover:bg-accent", page === "how" ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                  <CircleHelp className="size-[18px]" />
                </a>
                <ThemeToggle />
                <WalletButton wallet={wallet} network={network} />
              </div>
            </div>
          </header>

          {[market, dealer, net].some((x) => x.error && !x.data) && (
            <div className="bg-secondary px-5 py-2 text-center text-sm" role="status">The desk isn't answering right now. This page retries on its own.</div>
          )}

          <main className="mx-auto w-full max-w-[1200px] flex-1 px-5 pt-8 pb-28 md:pb-16">
            {!anyOpen && reports.length > 0 && page !== "trade" && page !== "how" && (
              <p className="mb-6 text-sm text-muted-foreground">{marketLine(reports, now.getTime())}.</p>
            )}
            {page === "trade" && <Trade symbol={symbol} onSymbol={goTrade} reports={reports} dealer={dealer.data} fills={pnl.data?.fills ?? []} network={network} wallet={wallet} onFilled={refreshAll} onOpenFill={setOpenFill} />}
            {page === "vault" && <Earn nav={nav.data} navError={nav.error} wallet={wallet} network={network} onChanged={refreshAll} />}
            {page === "activity" && <Activity pnl={pnl.data} net={net.data} network={network} onOpenFill={setOpenFill} />}
            {page === "how" && <How reports={reports} dealer={dealer.data} pnl={pnl.data} net={net.data} network={network} />}
            {page === "books" && <Books pnl={pnl.data} dealer={dealer.data} dealerError={dealer.error} net={net.data} network={network} onTrade={goTrade} />}
            {page === "pools" && (
              <section>
                <h1 className="text-[32px] font-bold tracking-tight">Mainnet pools</h1>
                <p className="mt-1 text-muted-foreground">SaucerSwap V2 on Hedera mainnet, read for price checks.</p>
                {pools.data && pools.data.length > 0 ? (
                  <ul className="mt-6 divide-y border-y">
                    {pools.data.filter((pl) => BENCHMARK.has(pl.token0.symbol) && BENCHMARK.has(pl.token1.symbol)).slice(0, 12).map((pl) => (
                      <li key={String(pl.id)} className="flex items-center justify-between py-3.5">
                        <span><span className="block font-semibold">{pl.token0.symbol} / {pl.token1.symbol}</span><span className="block text-sm text-muted-foreground">{(pl.fee / 10_000).toFixed(2)}% fee</span></span>
                        <span className="text-right"><span className="block font-semibold tabular-nums">{price(pl.price)} {pl.token1.symbol}</span><span className="block text-sm text-muted-foreground">{compactUsd(pl.tvlUsd)} locked</span></span>
                      </li>
                    ))}
                  </ul>
                ) : <RowsSkeleton rows={6} />}
              </section>
            )}
          </main>

          <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background/95 backdrop-blur md:hidden" aria-label="Main">
            {PAGES.map((pg) => (
              <a key={pg.id} aria-current={page === pg.id ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("py-3.5 text-center text-[13px] font-semibold no-underline", page === pg.id ? "text-foreground" : "text-muted-foreground")}>
                {pg.label}
              </a>
            ))}
          </nav>

          <footer className="hidden border-t md:block">
            <div className="mx-auto flex max-w-[1200px] items-center justify-between px-5 py-6 text-sm text-muted-foreground">
              <a {...linkProps("/how")} className="flex items-center gap-2 no-underline hover:text-foreground">
                <span className={cn("live-dot size-2 rounded-full", lastTick && now.getTime() - Date.parse(lastTick) < 120_000 ? "bg-up" : "bg-warn")} />
                {lastTick ? `Desk agent ${now.getTime() - Date.parse(lastTick) < 120_000 ? "running" : "not checking in"}, last check ${duration(Math.max(60_000, now.getTime() - Date.parse(lastTick)))} ago.` : "Desk agent status loading."}
                <span className="hidden lg:inline">{network === "mainnet" ? "Hedera mainnet." : "Hedera testnet, test tokens."}</span>
              </a>
              <span className="flex gap-5">
                {net.data && <ExtLink href={`https://hashscan.io/${network}/account/${net.data.vault}`}>Vault</ExtLink>}
                {net.data?.hcsTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`}>Decision log</ExtLink>}
                <ExtLink href="/llms.txt">For agents</ExtLink>
                <a {...linkProps("/pools")} className="font-semibold no-underline hover:underline">Mainnet pools</a>
              </span>
            </div>
          </footer>
          <StockSearch open={searching} onOpenChange={setSearching} reports={reports} onPick={goTrade} />
          <FillSheet fill={openFill} network={network} bots={net.data?.bots ?? []} onClose={() => setOpenFill(null)} />
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}
