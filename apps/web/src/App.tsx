import { MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Toaster } from "sonner";
import { Drawer } from "vaul";
import { api, type PnlSummary, type RiskEvent } from "./api";
import { TimeChart } from "./charts";
import { NAMES, Trade, type Fill } from "./Trade";
import { Vault } from "./Vault";
import { WalletButton, useWallet } from "./WalletButton";
import { age, compactUsd, duration, localDateTime, price } from "./format";
import { Num, SPRING, USD } from "./motion";
import { Empty, Logo, Pill, SkeletonRows, ThemeToggle, TokenIcon, useTheme } from "./ui";
import { useLive, useNow } from "./useLive";

type Page = "trade" | "vault" | "activity" | "books" | "pools";
const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "vault", label: "Vault" },
  { id: "activity", label: "Activity" },
  { id: "books", label: "Books" },
];

const hashscanTx = (network: string, txId: string) => {
  const [acct, rest] = txId.split("@");
  return rest ? `https://hashscan.io/${network}/transaction/${acct}-${rest.replace(".", "-")}` : `https://hashscan.io/${network}/transaction/${txId}`;
};
const fillTime = (f: Fill) => f.at ?? f.consensusAt ?? "";
const fillEdge = (f: Fill) => f.spreadUsd ?? Math.abs(f.price - f.fairValue) * f.tokens;

function FillsList({ pnl, onOpen, limit }: { pnl: PnlSummary | null; onOpen: (f: Fill) => void; limit?: number }) {
  if (!pnl) return <SkeletonRows rows={3} />;
  if (pnl.fills.length === 0) return <Empty>No trades yet. Place one on Trade: it settles on Hedera and shows up here.</Empty>;
  return (
    <ul className="activity">
      {pnl.fills.slice(0, limit).map((f, i) => {
        const edge = fillEdge(f);
        return (
          <motion.li key={f.txId} layout="position" initial={i === 0 ? { opacity: 0, y: -6 } : false} animate={{ opacity: 1, y: 0 }} transition={SPRING.panel}>
            <button className="activity-row" onClick={() => onOpen(f)}>
              <TokenIcon symbol={f.symbol} size={34} mock />
              <span className="activity-main">
                <span className="activity-title">{f.side === "buy" ? "Sold" : "Bought"} {f.tokens.toFixed(6)} m{f.symbol} {f.side === "buy" ? "to" : "from"} {f.taker}</span>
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
  return (
    <Drawer.Root open={fill != null} onOpenChange={(o) => !o && onClose()} direction="right">
      <Drawer.Portal>
        <Drawer.Overlay className="drawer-overlay" />
        <Drawer.Content className="drawer drawer-right" aria-describedby={undefined}>
          {fill && (
            <div className="drawer-body">
              <header className="drawer-head">
                <div className="drawer-title">
                  <TokenIcon symbol={fill.symbol} size={36} mock />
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
                <div><dt>Transaction</dt><dd><code>{fill.txId}</code></dd></div>
              </dl>
              <p className="muted small drawer-note">Both legs, the taker's payment and the vault's delivery, settled in this one Hedera transaction.</p>
              <a className="btn-secondary block" href={hashscanTx(network, fill.txId)} target="_blank" rel="noreferrer">Open on HashScan</a>
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function App() {
  const { theme, toggle } = useTheme();
  const now = useNow(30_000);
  const wallet = useWallet();
  const [page, setPage] = useState<Page>("trade");
  const [symbol, setSymbol] = useState("AAPL");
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

  const reports = (market.data ?? []).filter((r) => !r.error);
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
  const go = (pg: Page) => {
    setPage(pg);
    window.scrollTo({ top: 0 });
  };

  const a = analyst.data;
  const flagged = a?.views.filter((v) => v.live && (v.extraBps > 0 || v.pause)) ?? [];
  const book = p?.bookValueUsd ?? dealer.data?.bookValueUsd ?? 0;
  // The risk loop announces every symbol at once on boot; fold identical simultaneous states into one row.
  const riskRows: (RiskEvent & { symbols: string[] })[] = [];
  for (const e of risk.data ?? []) {
    const prev = riskRows[riskRows.length - 1];
    if (prev && e.kind === "state" && prev.kind === "state" && prev.at === e.at && prev.mode === e.mode && prev.reason === e.reason) prev.symbols.push(e.symbol ?? "Desk");
    else riskRows.push({ ...e, symbols: [e.symbol ?? "Desk"] });
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="app">
        <header className="topbar">
          <div className="topbar-left">
            <a className="brand" href="/" onClick={(e) => { e.preventDefault(); go("trade"); }}>
              <Logo />
              <span>ClosedBell</span>
            </a>
            <nav className="tabs" aria-label="Main">
              {PAGES.map((pg) => (
                <button key={pg.id} className={`tab${page === pg.id ? " is-active" : ""}`} aria-current={page === pg.id ? "page" : undefined} onClick={() => go(pg.id)}>
                  {page === pg.id && <motion.span layoutId="tab-thumb" className="tab-thumb" transition={SPRING.snappy} />}
                  <span className="tab-label">{pg.label}</span>
                </button>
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
            <WalletButton wallet={wallet} refreshKey={tick} />
          </div>
        </header>

        {page === "trade" && (
          <div className="ticker" role="tablist" aria-label="Stock tokens">
            {reports.map((r) => {
              const prev = r.reference.previousClose;
              const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
              return (
                <button key={r.symbol} role="tab" aria-selected={symbol === r.symbol} className={`ticker-item${symbol === r.symbol ? " is-on" : ""}`} onClick={() => setSymbol(r.symbol)}>
                  <b>{r.symbol}</b>
                  <span className="num">${r.reference.price.toFixed(2)}</span>
                  {ch != null && <span className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</span>}
                </button>
              );
            })}
          </div>
        )}

        <main className="content">
          <motion.div key={page} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12 }}>
            {page === "trade" && (
              <Trade
                symbol={symbol}
                onSymbol={setSymbol}
                reports={reports}
                dealer={dealer.data}
                fills={p?.fills ?? []}
                network={network}
                account={wallet.account}
                onConnect={wallet.connect}
                onFilled={refreshAll}
                onOpenFill={setOpenFill}
              />
            )}

            {page === "vault" && <Vault nav={nav.data} net={net.data} pnl={p} account={wallet.account} onConnect={wallet.connect} onChanged={refreshAll} />}

            {page === "activity" && (
              <section className="page">
                <div className="page-head">
                  <h1>Activity</h1>
                  <p className="muted">Trades the desk settled, and what its agents decided.</p>
                </div>

                <section className="section">
                  <div className="section-head"><h2>Trades</h2><span className="muted small">Select one for the settlement details</span></div>
                  <FillsList pnl={p} onOpen={setOpenFill} />
                </section>

                <section className="section">
                  <div className="section-head">
                    <h2>AI analyst</h2>
                    <span className="muted small">{a?.configured ? `${a.model}, every ${a.intervalMin} min` : "off"}</span>
                  </div>
                  {!a ? <SkeletonRows rows={2} /> : !a.configured ? (
                    <p className="muted small">Off on this deployment. With an LLM key it reads earnings dates and headlines every 30 minutes and can widen or pause a stock; it can never tighten a quote.</p>
                  ) : (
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

                <section className="section">
                  <div className="section-head"><h2>Risk agent</h2><span className="muted small">Checks the book every 30 seconds; changes are logged to HCS</span></div>
                  {riskRows.length > 0 ? (
                    <ul className="risk-list">
                      {riskRows.slice(0, 20).map((e, i) => (
                        <li key={i}>
                          <span className="muted small num">{localDateTime(e.at)}</span>
                          <b>{e.symbols.length > 3 ? `${e.symbols.length} stocks` : e.symbols.join(", ")}</b>
                          <span>
                            {e.kind === "state" && <><Pill tone={e.mode === "paused" ? "stop" : e.mode === "widened" ? "hold" : "fill"}>{e.mode}</Pill> {e.reason}</>}
                            {e.kind === "rebalance" && <>Rebalanced through the issuer: {e.side} {e.tokens?.toFixed(4)} tokens for ${e.cashUsd?.toFixed(2)}</>}
                            {e.kind === "error" && <span className="down">{e.reason}</span>}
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
                  <p className="muted">Spread earned by quoting, what the market did to the inventory, and what it cost to run.</p>
                </div>
                <dl className="summary">
                  <div><dt>Net P&L</dt><dd className={`figure ${p && p.netPnlUsd < 0 ? "down" : ""}`}><Num value={p?.netPnlUsd ?? 0} format={USD} /></dd></div>
                  <div><dt>Spread earned</dt><dd className="up"><Num value={p?.spreadEarnedUsd ?? 0} format={USD} /></dd></div>
                  <div><dt>Inventory</dt><dd className={p && p.inventoryPnlUsd < 0 ? "down" : "up"}><Num value={p?.inventoryPnlUsd ?? 0} format={USD} /></dd></div>
                  <div><dt>Costs</dt><dd className="down"><Num value={-(p?.costsUsd ?? 0)} format={USD} /></dd></div>
                  <div><dt>Book value</dt><dd><Num value={book} format={USD} /></dd></div>
                </dl>

                <section className="section">
                  <div className="section-head"><h2>Book value</h2><span className="muted small">Since {p ? localDateTime(p.snapshots[0]?.at ?? p.since) : "…"}</span></div>
                  <TimeChart
                    points={(p?.snapshots ?? []).map((s) => ({ t: Date.parse(s.at), p: s.bookValueUsd }))}
                    height={200}
                    format={(v) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
                    timeLabel={(t) => localDateTime(new Date(t).toISOString())}
                    tickLabel={(t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                    gapMs={15 * 60_000}
                    gapLabel="offline"
                    label="Book value over recent risk ticks"
                  />
                </section>

                <section className="section">
                  <div className="section-head"><h2>Inventory by stock</h2><button className="link" onClick={() => go("activity")}>All trades</button></div>
                  {dealer.data ? (
                    <div className="table-scroll">
                      <table className="table">
                        <thead><tr><th scope="col">Stock</th><th scope="col" className="r">Holding</th><th scope="col" className="r">Value</th><th scope="col" className="r">Share</th><th scope="col" className="r">Bid / ask</th><th scope="col">Mode</th></tr></thead>
                        <tbody>
                          {dealer.data.symbols.map((s) => (
                            <tr key={s.symbol}>
                              <td><span className="pair"><TokenIcon symbol={s.symbol} size={24} mock /><b>m{s.symbol}</b></span></td>
                              <td className="r num">{s.inventoryTokens.toFixed(4)}</td>
                              <td className="r num">${s.inventoryValueUsd.toFixed(2)}</td>
                              <td className="r num">{book ? ((s.inventoryValueUsd / book) * 100).toFixed(1) : "0.0"}%</td>
                              <td className="r num">{s.bid != null ? `$${s.bid.toFixed(2)}` : "—"} / {s.ask != null ? `$${s.ask.toFixed(2)}` : "—"}</td>
                              <td><Pill tone={s.riskMode === "paused" ? "stop" : s.riskMode === "widened" ? "hold" : "fill"}>{s.riskMode}</Pill></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <SkeletonRows rows={5} />}
                </section>
                <p className="muted small">Stock prices {reports[0] ? `updated ${age(reports[0].reference.ageSec)} ago` : "loading"}.</p>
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
                        {pools.data.slice(0, 20).map((pl) => (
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
          </motion.div>
        </main>

        <FillDrawer fill={openFill} network={network} onClose={() => setOpenFill(null)} />
        <Toaster position="bottom-right" theme={theme} toastOptions={{ unstyled: true, classNames: { toast: "toast", title: "toast-title", description: "toast-desc", success: "toast-success", error: "toast-error", actionButton: "toast-action" } }} />
        <footer className="foot">
          <span>Hedera {network}. Stock tokens are testnet mocks priced from real markets.</span>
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
