import { MotionConfig } from "motion/react";
import { Moon, Sun } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { api, type DealerStatus, type SessionReport } from "./api";
import { Activity } from "./Activity";
import { Books } from "./Books";
import { Earn } from "./Earn";
import { NAMES, Trade } from "./Trade";
import { fillEdge, hashscanTx, type Fill } from "./fills";
import { WalletButton, useWallet } from "./WalletButton";
import { Logo, useTheme } from "./brand";
import { compactUsd, duration, localDateTime, price } from "./format";
import { Chg, CopyButton, ExtLink, Grid, money, Panel, Row, RowsSkeleton, td, th, Tick } from "./kit";
import { useLive, useNow } from "./useLive";
import { linkProps, navigate, pathFor, type Page } from "./route";

const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "vault", label: "Earn" },
  { id: "activity", label: "Activity" },
  { id: "books", label: "Books" },
];
const TITLES: Record<Page, string> = { trade: "Trade", vault: "Earn", activity: "Activity", books: "Books", pools: "Mainnet pools" };
const BENCHMARK = new Set(["HBAR", "WHBAR", "USDC", "USDT", "SAUCE", "XSAUCE", "HBARX", "WBTC", "WETH", "HST", "PACK"]);

function FillSheet({ fill, network, onClose }: { fill: Fill | null; network: string; onClose: () => void }) {
  const [narrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches);
  const last = useRef<Fill | null>(null);
  if (fill) last.current = fill;
  const f = fill ?? last.current;
  return (
    <Sheet open={fill != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={narrow ? "bottom" : "right"} className="gap-0 text-[13px] sm:max-w-sm">
        {f && (
          <>
            <SheetHeader className="border-b p-4">
              <SheetTitle className="text-[15px]">{f.side === "buy" ? "Trader bought" : "Trader sold"} m{f.symbol}</SheetTitle>
              <SheetDescription className="text-[12px]">{NAMES[f.symbol]}, {localDateTime(f.at ?? f.consensusAt ?? "")}</SheetDescription>
            </SheetHeader>
            <div className="flex flex-col p-4">
              <Row k="Tokens">{f.tokens.toFixed(8)}</Row>
              <Row k="Price">${f.price.toFixed(4)}</Row>
              <Row k="Fair value then">${f.fairValue.toFixed(4)}</Row>
              <Row k="Distance from fair">{((Math.abs(f.price - f.fairValue) / f.fairValue) * 100).toFixed(2)}%</Row>
              <Row k="Size">${f.notionalUsd.toFixed(2)}</Row>
              <Row k="Vault kept"><span className="text-up">{money(fillEdge(f), 3)}</span></Row>
              <Row k="Counterparty"><ExtLink href={`https://hashscan.io/${network}/account/${f.taker}`}>{f.taker}</ExtLink></Row>
              <Row k="Transaction"><span className="flex items-center justify-end gap-2"><span className="truncate">{f.txId}</span><CopyButton text={f.txId} /></span></Row>
              <a className="mt-4 inline-flex h-8 items-center justify-center rounded-[4px] border text-[12px] font-medium hover:bg-accent" href={hashscanTx(network, f.txId)} target="_blank" rel="noreferrer">Open on HashScan</a>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** All eight stocks in one strip: last price, change, the desk's current spread. */
function MarketStrip({ reports, dealer, symbol, onPick }: { reports: SessionReport[]; dealer: DealerStatus | null; symbol: string; onPick: (s: string) => void }) {
  return (
    <nav className="no-scrollbar overflow-x-auto border-b" aria-label="Stock tokens">
      <div className="grid min-w-[880px] grid-cols-8 gap-px bg-border">
        {reports.map((r) => {
          const prev = r.reference.previousClose;
          const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
          const row = dealer?.symbols.find((s) => s.symbol === r.symbol);
          const on = symbol === r.symbol;
          return (
            <button key={r.symbol} aria-pressed={on} onClick={() => onPick(r.symbol)} className={cn("flex flex-col gap-0.5 bg-background px-3 py-2 text-left transition-colors hover:bg-card", on && "bg-card shadow-[inset_0_2px_0_var(--primary)]")}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">m{r.symbol}</span>
                <Chg value={ch} className="text-[11px]" />
              </span>
              <span className="flex items-baseline justify-between gap-2">
                <Tick value={r.reference.price} className="text-[13px] font-medium">${r.reference.price.toFixed(2)}</Tick>
                <span className="text-[11px] text-muted-foreground tabular-nums">{row?.halfSpreadBps != null ? `±${(row.halfSpreadBps / 100).toFixed(2)}%` : ""}</span>
              </span>
            </button>
          );
        })}
      </div>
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
    document.title = page === "trade" ? `m${symbol} | ClosedBell` : `${TITLES[page]} | ClosedBell`;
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
          <header className="sticky top-0 z-30 border-b bg-background">
            <div className="flex h-11 items-center gap-5 px-3">
              <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
              <nav className="hidden h-full items-stretch md:flex" aria-label="Main">
                {PAGES.map((pg) => {
                  const on = page === pg.id;
                  return (
                    <a key={pg.id} aria-current={on ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("flex items-center px-3 text-[13px] no-underline transition-colors", on ? "text-foreground shadow-[inset_0_-2px_0_var(--primary)]" : "text-muted-foreground hover:text-foreground")}>
                      {pg.label}
                    </a>
                  );
                })}
              </nav>
              <div className="ml-auto flex items-center gap-3">
                <span className="hidden items-center gap-1.5 text-[12px] text-muted-foreground sm:flex">
                  <span className={cn("size-1.5 rounded-full", anyOpen ? "bg-up" : "bg-primary")} />
                  <span className="tabular-nums">{anyOpen ? "Market open" : "After hours"}{nextChange ? `, ${anyOpen ? "closes" : "opens"} in ${duration(Date.parse(nextChange.at) - now.getTime())}` : ""}</span>
                </span>
                <button className="grid size-7 place-items-center rounded-[4px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
                  {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                </button>
                <WalletButton wallet={wallet} network={network} />
              </div>
            </div>
            {(page === "trade" || page === "books") && reports.length > 0 && <MarketStrip reports={reports} dealer={dealer.data} symbol={page === "trade" ? symbol : ""} onPick={(s) => go("trade", s)} />}
          </header>

          {[market, dealer, net].some((x) => x.error && !x.data) && (
            <div className="border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-[12px] text-warn" role="status">The desk isn't answering. This page retries on its own.</div>
          )}

          <main className="w-full flex-1 p-3 pb-20 md:pb-3">
            {page === "trade" && <Trade symbol={symbol} onSymbol={setSymbol} reports={reports} dealer={dealer.data} fills={pnl.data?.fills ?? []} network={network} wallet={wallet} onFilled={refreshAll} onOpenFill={setOpenFill} />}
            {page === "vault" && <Earn nav={nav.data} navError={nav.error} wallet={wallet} network={network} onChanged={refreshAll} />}
            {page === "activity" && <Activity pnl={pnl.data} net={net.data} network={network} onOpenFill={setOpenFill} />}
            {page === "books" && <Books pnl={pnl.data} dealer={dealer.data} dealerError={dealer.error} net={net.data} network={network} onTrade={(s) => go("trade", s)} />}
            {page === "pools" && (
              <Grid>
                <Panel title="SaucerSwap V2 pools on Hedera mainnet" right="read for price checks" flush>
                  {pools.data && pools.data.length > 0 ? (
                    <table className="w-full">
                      <thead className="border-b"><tr><th className={th}>Pool</th><th className={th}>Fee</th><th className={cn(th, "text-right")}>Price</th><th className={cn(th, "text-right")}>TVL</th></tr></thead>
                      <tbody className="divide-y">
                        {pools.data.filter((pl) => BENCHMARK.has(pl.token0.symbol) && BENCHMARK.has(pl.token1.symbol)).slice(0, 12).map((pl) => (
                          <tr key={String(pl.id)} className="hover:bg-accent/50">
                            <td className={cn(td, "font-medium")}>{pl.token0.symbol} / {pl.token1.symbol}</td>
                            <td className={cn(td, "text-muted-foreground")}>{(pl.fee / 10_000).toFixed(2)}%</td>
                            <td className={cn(td, "text-right")}>{price(pl.price)} <span className="text-muted-foreground">{pl.token1.symbol}</span></td>
                            <td className={cn(td, "text-right")}>{compactUsd(pl.tvlUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <div className="p-3"><RowsSkeleton rows={6} /></div>}
                </Panel>
              </Grid>
            )}
          </main>

          <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-background md:hidden" aria-label="Main">
            {PAGES.map((pg) => {
              const on = page === pg.id;
              return (
                <a key={pg.id} aria-current={on ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))} className={cn("py-3 text-center text-[13px] no-underline", on ? "text-foreground shadow-[inset_0_2px_0_var(--primary)]" : "text-muted-foreground")}>
                  {pg.label}
                </a>
              );
            })}
          </nav>

          <footer className="hidden border-t px-3 py-2 text-[11px] text-muted-foreground md:flex md:items-center md:justify-between">
            <span>{network === "mainnet" ? "Hedera mainnet" : "Hedera testnet, test stock tokens priced from live markets"}</span>
            <span className="flex gap-4">
              {net.data && <ExtLink href={`https://hashscan.io/${network}/account/${net.data.vault}`}>Vault {net.data.vault}</ExtLink>}
              {net.data?.hcsTopic && <ExtLink href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`}>Decision log</ExtLink>}
              <ExtLink href="/llms.txt">For agents</ExtLink>
              <button className="hover:text-foreground" onClick={() => go("pools")}>Mainnet pools</button>
            </span>
          </footer>
          <FillSheet fill={openFill} network={network} onClose={() => setOpenFill(null)} />
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}
