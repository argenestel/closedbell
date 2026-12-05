import { MotionConfig, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Toaster, toast } from "sonner";
import { Drawer } from "vaul";
import { api, type PnlSummary, type RiskEvent, type SessionReport } from "./api";
import { TimeChart } from "./charts";
import { Economics, Payments } from "./Economics";
import { NAMES, Trade, type Fill } from "./Trade";
import { Vault } from "./Vault";
import { WalletButton, useWallet } from "./WalletButton";
import { age, compactUsd, duration, localDateTime, price } from "./format";
import { Num, Segmented, SPRING, USD } from "./motion";
import { Empty, Logo, Pill, SkeletonRows, ThemeToggle, TokenIcon, useTheme } from "./ui";
import { useLive, useNow } from "./useLive";
import { Landing } from "./Landing";
import { NotFound } from "./NotFound";
import { linkProps, navigate, pathFor, useRoute, type Page } from "./route";

const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "vault", label: "Vault" },
  { id: "activity", label: "Activity" },
  { id: "books", label: "Books" },
];

// Mainnet pools are read for price checks; show the liquid reference pairs, not every meme pool.
const BENCHMARK = new Set(["HBAR", "WHBAR", "USDC", "USDT", "SAUCE", "XSAUCE", "HBARX", "WBTC", "WETH", "HST", "PACK"]);

const hashscanTx = (network: string, txId: string) => {
  const [acct, rest] = txId.split("@");
  return rest ? `https://hashscan.io/${network}/transaction/${acct}-${rest.replace(".", "-")}` : `https://hashscan.io/${network}/transaction/${txId}`;
};
const fillTime = (f: Fill) => f.at ?? f.consensusAt ?? "";
// Raw Node network errors ("fetch failed") mean nothing to a reader; say what happened instead.
const plainError = (r: string) =>
  /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(r)
    ? "Couldn't reach a price or Hedera service; retried on the next check."
    : `${r.charAt(0).toUpperCase()}${r.slice(1)}${/[.!?]$/.test(r) ? "" : "."}`;
const MODE_NOTE: Record<string, string> = {
  quoting: "All quoting normally",
  widened: "All quoting wider while the exchange is closed",
  paused: "All paused",
};
const fillEdge = (f: Fill) => f.spreadUsd ?? Math.abs(f.price - f.fairValue) * f.tokens;

function FillsList({ pnl, fills, onOpen, limit }: { pnl: PnlSummary | null; fills?: Fill[]; onOpen: (f: Fill) => void; limit?: number }) {
  if (!pnl) return <SkeletonRows rows={3} />;
  if (pnl.fills.length === 0) return <Empty>No trades yet. Place one on Trade: it settles on Hedera and shows up here.</Empty>;
  const shown = fills ?? pnl.fills;
  if (shown.length === 0) return <Empty>No trades match these filters.</Empty>;
  return (
    <ul className="activity">
      {shown.slice(0, limit).map((f, i) => {
        const edge = fillEdge(f);
        return (
          <motion.li key={f.txId} layout="position" initial={i === 0 ? { opacity: 0, y: -6 } : false} animate={{ opacity: 1, y: 0 }} transition={SPRING.panel}>
            <button className="activity-row" onClick={() => onOpen(f)}>
              <span className="activity-main">
                <span className="activity-title">Desk {f.side === "buy" ? "sold" : "bought"} {f.tokens.toFixed(6)} m{f.symbol} {f.side === "buy" ? "to" : "from"} {f.taker}</span>
                <span className="activity-why num">At ${f.price.toFixed(2)} vs fair ${f.fairValue.toFixed(2)}, ${f.notionalUsd.toFixed(2)}</span>
              </span>
              <span className="activity-side">
                <span className={`num ${edge >= 0 ? "up" : "down"}`}>{edge >= 0 ? "+" : ""}${edge.toFixed(2)}</span>
                <span className="activity-time">{localDateTime(fillTime(f))}</span>
              </span>
            </button>
          </motion.li>
        );
      })}
    </ul>
  );
}

function FillDrawer({ fill, network, onClose }: { fill: Fill | null; network: string; onClose: () => void }) {
  const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches;
  return (
    <Drawer.Root open={fill != null} onOpenChange={(o) => !o && onClose()} direction={narrow ? "bottom" : "right"}>
      <Drawer.Portal>
        <Drawer.Overlay className="drawer-overlay" />
        <Drawer.Content className={`drawer ${narrow ? "drawer-bottom" : "drawer-right"}`} aria-describedby={undefined}>
          {fill && (
            <div className="drawer-body">
              <header className="drawer-head">
                <div className="drawer-title">
                  <div>
                    <Drawer.Title>{fill.side === "buy" ? "Desk sold" : "Desk bought"} m{fill.symbol}</Drawer.Title>
                    <p className="muted small">{NAMES[fill.symbol]}, {localDateTime(fillTime(fill))}</p>
                  </div>
                </div>
                <button className="icon-btn" onClick={onClose} aria-label="Close">
                  <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                </button>
              </header>
              <dl className="proof">
                <div><dt>Tokens</dt><dd className="num">{fill.tokens.toFixed(8)} m{fill.symbol}</dd></div>
                <div><dt>Price</dt><dd className="num">${fill.price.toFixed(4)}</dd></div>
                <div><dt>Fair value at the time</dt><dd className="num">${fill.fairValue.toFixed(4)}</dd></div>
                <div><dt>Notional</dt><dd className="num">${fill.notionalUsd.toFixed(2)}</dd></div>
                <div><dt>Spread captured</dt><dd className={`num ${fillEdge(fill) >= 0 ? "up" : "down"}`}>${fillEdge(fill).toFixed(4)}</dd></div>
                <div><dt>Counterparty</dt><dd><a href={`https://hashscan.io/${network}/account/${fill.taker}`} target="_blank" rel="noreferrer">{fill.taker}</a></dd></div>
                <div><dt>Transaction</dt><dd><code>{fill.txId}</code> <button className="copy" onClick={() => { void navigator.clipboard?.writeText(fill.txId); toast("Copied", { description: fill.txId }); }}>Copy</button></dd></div>
              </dl>
              <a className="btn-secondary block" href={hashscanTx(network, fill.txId)} target="_blank" rel="noreferrer">Open on HashScan</a>
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function App() {
  const route = useRoute();
  const { theme } = useTheme();
  return (
    <>
      {route.page === "landing" ? <Landing /> : route.page === "notfound" ? <NotFound /> : <Desk page={route.page} routeSymbol={route.symbol} />}
      <Toaster position="bottom-right" theme={theme} toastOptions={{ unstyled: true, classNames: { toast: "toast", title: "toast-title", description: "toast-desc", success: "toast-success", error: "toast-error", actionButton: "toast-action" } }} />
    </>
  );
}

const TITLES: Record<Page, string> = { trade: "Trade", vault: "Vault", activity: "Activity", books: "Books", pools: "Mainnet pools" };

function Desk({ page, routeSymbol }: { page: Page; routeSymbol?: string }) {
  const { theme, toggle } = useTheme();
  const now = useNow(30_000);
  const [tradeStock, setTradeStock] = useState("all");
  const [tradeSide, setTradeSide] = useState<"all" | "buy" | "sell">("all");
  const [riskKind, setRiskKind] = useState<"all" | "state" | "rebalance" | "error">("all");
  const wallet = useWallet();
  const [lastSymbol, setLastSymbol] = useState(() => localStorage.getItem("cb-symbol") ?? "AAPL");
  const symbol = routeSymbol ?? lastSymbol;
  useEffect(() => {
    if (routeSymbol) { setLastSymbol(routeSymbol); localStorage.setItem("cb-symbol", routeSymbol); }
  }, [routeSymbol]);
  useEffect(() => {
    document.title = page === "trade" ? `m${symbol} after hours | ClosedBell` : `${TITLES[page]} | ClosedBell`;
  }, [page, symbol]);
  // Switching stocks replaces the URL instead of stacking history entries.
  const setSymbol = (s: string) => navigate(pathFor("trade", s), { replace: page === "trade" });
  const [tick, setTick] = useState(0);
  const [openFill, setOpenFill] = useState<Fill | null>(null);

  const net = useLive(api.network, 300_000);
  const market = useLive(api.market, 15_000);
  const dealer = useLive(api.dealer, 15_000);
  const pools = useLive(api.pools, 60_000);
  const nav = useLive(api.vault, 15_000);
  const pnl = useLive(api.pnl, 10_000);
  const risk = useLive(api.riskEvents, 15_000);
  const analyst = useLive(api.analyst, 60_000);

  // Keep each stock's last good report, so a failed refresh for one stock doesn't blank it.
  const lastGood = useRef(new Map<string, SessionReport>());
  const reports = useMemo(() => {
    for (const r of market.data ?? []) if (!r.error) lastGood.current.set(r.symbol, r);
    return (market.data ?? []).map((r) => (r.error ? lastGood.current.get(r.symbol) : r)).filter((r): r is SessionReport => !!r && !r.error);
  }, [market.data]);
  const network = net.data?.network ?? "testnet";
  const anyOpen = reports.some((r) => r.cashOpen);
  const nextChange = reports.find((r) => r.nextCashChange)?.nextCashChange;
  const p = pnl.data;
  const refreshAll = () => {
    setTick((t) => t + 1);
    void pnl.refresh();
    void nav.refresh();
    void dealer.refresh();
  };
  const go = (pg: Page) => navigate(pathFor(pg, pg === "trade" ? symbol : undefined));

  const a = analyst.data;
  const flagged = a?.views.filter((v) => v.live && (v.extraBps > 0 || v.pause)) ?? [];
  const book = p?.bookValueUsd ?? dealer.data?.bookValueUsd ?? 0;
  // The risk loop announces every symbol at once on boot; fold identical simultaneous states into one row.
  // A retried error repeats every 30 s; fold a run of the same error into one row with a count.
  const riskRows: (RiskEvent & { symbols: string[]; count: number; earliest: string })[] = [];
  for (const e of risk.data ?? []) {
    const prev = riskRows[riskRows.length - 1];
    if (prev && e.kind === "state" && prev.kind === "state" && prev.at === e.at && prev.mode === e.mode && prev.reason === e.reason) prev.symbols.push(e.symbol ?? "Desk");
    else if (prev && e.kind === "error" && prev.kind === "error" && prev.reason === e.reason && prev.symbol === e.symbol) { prev.count++; prev.earliest = e.at; }
    else riskRows.push({ ...e, symbols: [e.symbol ?? "Desk"], count: 1, earliest: e.at });
  }
  const tradeFills = (p?.fills ?? []).filter((f) => (tradeStock === "all" || f.symbol === tradeStock) && (tradeSide === "all" || f.side === tradeSide));
  const riskShown = riskRows.filter((e) => riskKind === "all" || e.kind === riskKind);
  const modes = new Set(dealer.data?.symbols.map((s) => s.riskMode));
  const oneMode = modes.size === 1 ? [...modes][0] : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="app">
        <header className="topbar">
          <div className="topbar-left">
            <a className="brand" {...linkProps("/")}>
              <Logo />
              <span>ClosedBell</span>
            </a>
            <nav className="tabs" aria-label="Main">
              {PAGES.map((pg) => (
                <a key={pg.id} className={`tab${page === pg.id ? " is-active" : ""}`} aria-current={page === pg.id ? "page" : undefined} {...linkProps(pathFor(pg.id, pg.id === "trade" ? symbol : undefined))}>
                  {page === pg.id && <motion.span layoutId="tab-thumb" className="tab-thumb" transition={SPRING.snappy} />}
                  <span className="tab-label">{pg.label}</span>
                </a>
              ))}
            </nav>
          </div>
          <div className="topbar-right">
            <span className={`status-chip${anyOpen ? " is-open" : ""}`}>
              <i className={`live-dot${anyOpen ? " is-live" : ""}`} />
              {anyOpen
                ? nextChange ? `Open, closes in ${duration(Date.parse(nextChange.at) - now.getTime())}` : "Exchange open"
                : nextChange ? `Closed, opens in ${duration(Date.parse(nextChange.at) - now.getTime())}` : "Exchange closed"}
            </span>
            <ThemeToggle theme={theme} onToggle={toggle} />
            <WalletButton wallet={wallet} refreshKey={tick} testAccount={net.data?.testAccount ?? null} />
          </div>
        </header>

        {page === "trade" && (
          <nav className="ticker" aria-label="Stock tokens">
            {reports.map((r) => {
              const prev = r.reference.previousClose;
              const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
              return (
                <button key={r.symbol} aria-pressed={symbol === r.symbol} className={`ticker-item${symbol === r.symbol ? " is-on" : ""}`} onClick={() => setSymbol(r.symbol)}>
                  <b>m{r.symbol}</b>
                  <span className="num">${r.reference.price.toFixed(2)}</span>
                  {ch != null && <span className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</span>}
                </button>
              );
            })}
          </nav>
        )}

        {[market, dealer, net].some((x) => x.error && !x.data) && (
          <p className="desk-down" role="status">The desk isn't answering right now. Prices and quotes come back as soon as it does; this page retries on its own.</p>
        )}
        <main className="content">
          <div key={page}>
            {page === "trade" && (
              <Trade
                symbol={symbol}
                onSymbol={setSymbol}
                reports={reports}
                dealer={dealer.data}
                fills={p?.fills ?? []}
                network={network}
                account={wallet.account}
                testAccount={net.data?.testAccount ?? null}
                onConnect={wallet.connect}
                onFilled={refreshAll}
                onOpenFill={setOpenFill}
              />
            )}

            {page === "vault" && <Vault nav={nav.data} navError={nav.error} net={net.data} account={wallet.account} onConnect={wallet.connect} onChanged={refreshAll} onBooks={() => go("books")} />}

            {page === "activity" && (
              <section className="page">
                <div className="page-head">
                  <h1>Activity</h1>
                </div>

                <section className="section">
                  <div className="section-head"><h2>Trades</h2></div>
                  <div className="filters" role="group" aria-label="Filter trades">
                    <label className="select">
                      <span className="sr-only">Stock</span>
                      <select value={tradeStock} onChange={(e) => setTradeStock(e.target.value)}>
                        <option value="all">All stocks</option>
                        {Object.keys(NAMES).map((s) => <option key={s} value={s}>m{s}</option>)}
                      </select>
                    </label>
                    <Segmented size="sm" label="Desk side" value={tradeSide} onChange={setTradeSide} options={[{ value: "all", label: "All" }, { value: "buy", label: "Desk sold" }, { value: "sell", label: "Desk bought" }]} />
                    <span className="muted small num filters-count">{tradeFills.length} of {p?.fills.length ?? 0}</span>
                  </div>
                  <FillsList pnl={p} fills={tradeFills} onOpen={setOpenFill} />
                </section>

                <Payments network={network} />

                {a?.configured && (
                <section className="section">
                  <div className="section-head">
                    <h2>AI analyst</h2>
                    <span className="muted small">{a.model}, every {a.intervalMin} min</span>
                  </div>
                  {(
                    <>
                      <p className="muted small">
                        {a.lastRun ? `Last run ${localDateTime(a.lastRun.at)}${a.lastRun.ok ? `, read ${a.lastRun.inputs?.headlines ?? 0} headlines and ${a.lastRun.inputs?.earnings ?? 0} earnings dates.` : `, failed: ${a.lastRun.error}.`}` : "First run is pending."}
                        {" "}{flagged.length === 0 ? "Nothing beyond normal news flow right now." : ""}
                      </p>
                      {flagged.length > 0 && (
                        <ul className="risk-list">
                          {flagged.map((v) => (
                            <li key={v.symbol}>
                              <b>{v.symbol}</b>
                              <span><Pill tone={v.pause ? "stop" : "hold"}>{v.pause ? "paused" : `+${(v.extraBps / 100).toFixed(2)}%`}</Pill></span>
                              <span>{v.reason}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </section>
                )}

                <section className="section">
                  <div className="section-head"><h2>Risk agent</h2>{net.data?.hcsTopic && <a className="small" href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`} target="_blank" rel="noreferrer">Decision log on HCS</a>}</div>
                  {riskRows.length > 0 && (
                    <div className="filters" role="group" aria-label="Filter risk events">
                      <Segmented size="sm" label="Event kind" value={riskKind} onChange={setRiskKind} options={[{ value: "all", label: "All" }, { value: "state", label: "Mode changes" }, { value: "rebalance", label: "Rebalances" }, { value: "error", label: "Errors" }]} />
                    </div>
                  )}
                  {riskRows.length > 0 && riskShown.length === 0 ? (
                    <Empty>No {riskKind === "state" ? "mode changes" : riskKind === "rebalance" ? "rebalances" : "errors"} in the recent log.</Empty>
                  ) : riskRows.length > 0 ? (
                    <ul className="risk-list">
                      {riskShown.slice(0, 12).map((e, i) => (
                        <li key={i}>
                          <span className="muted small num">{localDateTime(e.at)}</span>
                          <b>{e.symbols.length > 3 ? `${e.symbols.length} stocks` : e.symbols.join(", ")}</b>
                          <span>
                            {e.kind === "state" && (e.mode === "quoting" ? <>Quoting, {e.reason}</> : <><Pill tone={e.mode === "paused" ? "stop" : "hold"}>{e.mode}</Pill> {e.reason}</>)}
                            {e.kind === "rebalance" && <>Rebalanced through the issuer: {e.side} {e.tokens?.toFixed(4)} tokens for ${e.cashUsd?.toFixed(2)}</>}
                            {e.kind === "error" && (
                              <>
                                <Pill tone="stop">error</Pill> {plainError(e.reason ?? "")}
                                {e.count > 1 && <span className="muted"> {e.count} times since {localDateTime(e.earliest)}.</span>}
                              </>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Empty>No risk events yet. Widening, pauses and rebalances show up here.</Empty>
                  )}
                </section>
              </section>
            )}

            {page === "books" && (
              <section className="page">
                <div className="page-head">
                  <h1>Books</h1>
                </div>
                <dl className="summary">
                  <div><dt>Net P&L</dt><dd className={!p ? "" : p.netPnlUsd < 0 ? "down" : "up"}>{p ? <Num value={p.netPnlUsd} format={USD} /> : "—"}</dd></div>
                  <div><dt>Spread earned</dt><dd className={p ? "up" : ""}>{p ? <Num value={p.spreadEarnedUsd} format={USD} /> : "—"}</dd></div>
                  <div><dt>Inventory</dt><dd className={!p ? "" : p.inventoryPnlUsd < 0 ? "down" : "up"}>{p ? <Num value={p.inventoryPnlUsd} format={USD} /> : "—"}</dd></div>
                  <div><dt>Costs</dt><dd>{p ? <Num value={-p.costsUsd} format={USD} /> : "—"}</dd></div>
                  <div><dt>Book value</dt><dd>{p || dealer.data ? <Num value={book} format={USD} /> : "—"}</dd></div>
                </dl>

                <section className="section">
                  <div className="section-head"><h2>Book value</h2><span className="muted small">Since {p ? localDateTime(p.snapshots[0]?.at ?? p.since) : "…"}</span></div>
                  <TimeChart
                    points={(p?.snapshots ?? []).map((s) => ({ t: Date.parse(s.at), p: s.bookValueUsd }))}
                    height={200}
                    format={(v) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}
                    timeLabel={(t) => localDateTime(new Date(t).toISOString())}
                    tickLabel={(t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                    gapMs={15 * 60_000}
                    gapLabel="offline"
                    label="Book value over recent risk ticks"
                  />
                </section>

                <Economics pnl={p ?? null} net={net.data ?? null} />

                <section className="section">
                  <div className="section-head"><h2>Inventory</h2><span className="section-meta">{oneMode && <span className="muted small">{MODE_NOTE[oneMode]}</span>}<button className="link" onClick={() => go("activity")}>All trades</button></span></div>
                  {dealer.data ? (
                    <div className="table-scroll">
                      <table className="table">
                        <thead><tr><th scope="col">Stock</th><th scope="col" className="r">Tokens</th><th scope="col" className="r">Value</th><th scope="col" className="r">Share</th><th scope="col" className="r">Bid / ask</th><th scope="col" className="r">Spread</th>{!oneMode && <th scope="col">Mode</th>}</tr></thead>
                        <tbody>
                          <tr>
                            <td><b>cbUSD</b> <span className="muted">cash</span></td>
                            <td className="r num">{dealer.data.cashUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="r num">${dealer.data.cashUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="r num">{book ? ((dealer.data.cashUsd / book) * 100).toFixed(1) : "0.0"}%</td>
                            <td className="r num muted">—</td>
                            <td className="r num muted">—</td>
                            {!oneMode && <td />}
                          </tr>
                          {dealer.data.symbols.map((s) => (
                            <tr key={s.symbol} className="row-link" onClick={() => { setSymbol(s.symbol); go("trade"); }}>
                              <td><button className="row-btn" onClick={(e) => { e.stopPropagation(); setSymbol(s.symbol); go("trade"); }} aria-label={`Trade m${s.symbol}`}><b>m{s.symbol}</b></button> <span className="muted">{NAMES[s.symbol]}</span></td>
                              <td className="r num">{s.inventoryTokens.toFixed(4)}</td>
                              <td className="r num">${s.inventoryValueUsd.toFixed(2)}</td>
                              <td className="r num">{book ? ((s.inventoryValueUsd / book) * 100).toFixed(1) : "0.0"}%</td>
                              <td className="r num">{s.bid != null ? `$${s.bid.toFixed(2)}` : "—"} / {s.ask != null ? `$${s.ask.toFixed(2)}` : "—"}</td>
                              <td className="r num">{s.halfSpreadBps != null ? `±${(s.halfSpreadBps / 100).toFixed(2)}%` : "—"}</td>
                              {!oneMode && <td>{s.riskMode === "quoting" ? <span className="muted">quoting</span> : <Pill tone={s.riskMode === "paused" ? "stop" : "hold"}>{s.riskMode}</Pill>}</td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : dealer.error ? <Empty>Inventory can't be read right now. This page retries every 15 seconds.</Empty> : <SkeletonRows rows={5} />}
                </section>
                
              </section>
            )}

            {page === "pools" && (
              <section className="page">
                <div className="page-head">
                  <h1>Mainnet pools</h1>
                  <p className="muted">SaucerSwap V2 liquidity on Hedera mainnet, read for price checks. Stock-token liquidity there is still close to zero.</p>
                </div>
                {pools.data && pools.data.length > 0 ? (
                  <div className="table-scroll">
                    <table className="table">
                      <thead><tr><th scope="col">Pool</th><th scope="col">Fee</th><th scope="col" className="r">Price</th><th scope="col" className="r">TVL</th></tr></thead>
                      <tbody>
                        {pools.data.filter((pl) => BENCHMARK.has(pl.token0.symbol) && BENCHMARK.has(pl.token1.symbol)).slice(0, 12).map((pl) => (
                          <tr key={String(pl.id)}>
                            <td><span className="pair"><span className="pair-icons"><TokenIcon symbol={pl.token0.symbol} size={22} /><TokenIcon symbol={pl.token1.symbol} size={22} /></span><b>{pl.token0.symbol} / {pl.token1.symbol}</b></span></td>
                            <td className="muted num">{(pl.fee / 10_000).toFixed(2)}%</td>
                            <td className="r num" title={`${pl.token1.symbol} per ${pl.token0.symbol}`}>{price(pl.price)} <span className="muted small">{pl.token1.symbol}</span></td>
                            <td className="r num">{compactUsd(pl.tvlUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : pools.error ? <Empty>Pool data isn't available right now.</Empty> : <SkeletonRows rows={8} />}
              </section>
            )}
          </div>
        </main>

        <FillDrawer fill={openFill} network={network} onClose={() => setOpenFill(null)} />
        <footer className="foot">
          <span>{network === "mainnet" ? "Hedera mainnet." : "Hedera testnet. Test stock tokens, priced from live markets."}</span>
          <nav aria-label="Links">
            {net.data && <a href={`https://hashscan.io/${network}/account/${net.data.vault}`} target="_blank" rel="noreferrer">Vault {net.data.vault}</a>}
            {net.data?.hcsTopic && <a href={`https://hashscan.io/${network}/topic/${net.data.hcsTopic}`} target="_blank" rel="noreferrer">Decision log (HCS)</a>}
            <a href="/llms.txt" target="_blank" rel="noreferrer">For agents</a>
            <button className="link" onClick={() => go("pools")}>Mainnet pools</button>
          </nav>
        </footer>
      </div>
    </MotionConfig>
  );
}
