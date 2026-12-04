import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Toaster } from "sonner";
import { api, type PnlSummary } from "./api";
import { Trade } from "./Trade";
import { Vault } from "./Vault";
import { WalletButton, useWallet } from "./WalletButton";
import { age, compactUsd, duration, localTime } from "./format";
import { Num, SPRING, USD } from "./motion";
import { Empty, Logo, Pill, SkeletonRows, ThemeToggle, TokenIcon, useTheme } from "./ui";
import { useLive, useNow } from "./useLive";

type Page = "trade" | "vault" | "activity" | "pools" | "books";
const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "vault", label: "Vault" },
  { id: "activity", label: "Activity" },
  { id: "pools", label: "Pools" },
  { id: "books", label: "Books" },
];

const hashscanTx = (network: string, txId: string) => {
  const [acct, rest] = txId.split("@");
  return rest ? `https://hashscan.io/${network}/transaction/${acct}-${rest.replace(".", "-")}` : `https://hashscan.io/${network}/transaction/${txId}`;
};

function FillsTable({ pnl, network }: { pnl: PnlSummary | null; network: string }) {
  if (!pnl) return <SkeletonRows rows={4} />;
  if (pnl.fills.length === 0) return <Empty>No trades yet. Place one on Trade: it settles on Hedera and shows up here.</Empty>;
  return (
    <ul className="activity">
      {pnl.fills.map((f, i) => {
        const edge = f.spreadUsd ?? Math.abs(f.price - f.fairValue) * f.tokens;
        return (
          <motion.li key={f.txId} layout="position" initial={i === 0 ? { opacity: 0, y: -8 } : false} animate={{ opacity: 1, y: 0 }} transition={SPRING.panel}>
            <a className="activity-row" href={hashscanTx(network, f.txId)} target="_blank" rel="noreferrer">
              <TokenIcon symbol={f.symbol} size={36} mock />
              <span className="activity-main">
                <span className="activity-title">{f.side === "buy" ? "Sold" : "Bought"} {f.tokens.toFixed(6)} m{f.symbol} {f.side === "buy" ? "to" : "from"} {f.taker}</span>
                <span className="activity-why">At ${f.price.toFixed(2)} vs fair ${f.fairValue.toFixed(2)}, for ${f.notionalUsd.toFixed(2)}</span>
              </span>
              <span className="activity-side">
                <Pill tone={edge >= 0 ? "fill" : "stop"}>{edge >= 0 ? "+" : ""}${edge.toFixed(2)} spread</Pill>
                <span className="activity-time">{localTime(f.at ?? f.consensusAt ?? new Date().toISOString())}</span>
              </span>
            </a>
          </motion.li>
        );
      })}
    </ul>
  );
}

export function App() {
  const { theme, toggle } = useTheme();
  const now = useNow(30_000);
  const wallet = useWallet();
  const [page, setPage] = useState<Page>("trade");
  const [tick, setTick] = useState(0);

  const net = useLive(api.network, 300_000);
  const market = useLive(api.market, 15_000);
  const pools = useLive(api.pools, 60_000);
  const nav = useLive(api.vault, 15_000);
  const pnl = useLive(api.pnl, 10_000);
  const risk = useLive(api.riskEvents, 15_000);
  const analyst = useLive(api.analyst, 60_000);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const network = net.data?.network ?? "testnet";
  const anyOpen = reports.some((r) => r.cashOpen);
  const nextOpen = reports.find((r) => r.nextCashChange?.opens)?.nextCashChange?.at;
  const p = pnl.data;
  const refreshAll = () => {
    setTick((t) => t + 1);
    void pnl.refresh();
    void nav.refresh();
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="app">
        <header className="topbar">
          <div className="topbar-left">
            <a className="brand" href="/" onClick={(e) => { e.preventDefault(); setPage("trade"); }}>
              <Logo />
              <span>ClosedBell</span>
            </a>
            <nav className="tabs" aria-label="Main">
              {PAGES.map((pg) => (
                <button key={pg.id} className={`tab${page === pg.id ? " is-active" : ""}`} aria-current={page === pg.id ? "page" : undefined} onClick={() => setPage(pg.id)}>
                  {page === pg.id && <motion.span layoutId="tab-thumb" className="tab-thumb" transition={SPRING.snappy} />}
                  <span className="tab-label">{pg.label}</span>
                </button>
              ))}
            </nav>
          </div>
          <div className="topbar-right">
            <span className={`status-chip${anyOpen ? " is-open" : ""}`}>
              <i className={`live-dot${anyOpen ? " is-live" : ""}`} />
              {anyOpen ? "Exchange open" : nextOpen ? `Exchange opens in ${duration(Date.parse(nextOpen) - now.getTime())}` : "Exchange closed"}
            </span>
            <span className="net-chip">Hedera {network}</span>
            <ThemeToggle theme={theme} onToggle={toggle} />
            <WalletButton wallet={wallet} refreshKey={tick} />
          </div>
        </header>

        <main className="content">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
              {page === "trade" && (
                <>
                  <div className="ticker" aria-label="Stock prices">
                    {reports.map((r) => {
                      const prev = r.reference.previousClose;
                      const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
                      return (
                        <span key={r.symbol} className="ticker-item">
                          <b>{r.symbol}</b>
                          <Num value={r.reference.price} format={USD} />
                          {ch != null && <span className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</span>}
                        </span>
                      );
                    })}
                  </div>
                  <Trade reports={reports} network={network} account={wallet.account} onConnect={wallet.connect} onFilled={refreshAll} />
                </>
              )}

              {page === "vault" && <Vault nav={nav.data} net={net.data} account={wallet.account} onConnect={wallet.connect} onChanged={refreshAll} />}

              {page === "activity" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Activity</h1>
                      <p className="muted">Every trade the desk settled on Hedera, and what its risk agent decided. Trades open on HashScan.</p>
                    </div>
                  </div>
                  <div className="card"><FillsTable pnl={p} network={network} /></div>
                  <div className="card">
                    <div className="card-head">
                      <h2>AI analyst</h2>
                      <Pill tone={analyst.data?.configured ? "iris" : "idle"}>{analyst.data?.configured ? analyst.data.model.split("/").pop() : "Off"}</Pill>
                    </div>
                    <p className="muted small">
                      Reads upcoming earnings and fresh headlines every {analyst.data?.intervalMin ?? 30} minutes and decides which stocks need a wider spread or a pause. It can only widen or pause, never tighten, and every change is logged on Hedera.
                      {analyst.data?.lastRun && <> Last run {localTime(analyst.data.lastRun.at)}{analyst.data.lastRun.ok ? "" : `: failed (${analyst.data.lastRun.error})`}.</>}
                    </p>
                    {analyst.data ? (
                      <ul className="risk-list">
                        {analyst.data.views.map((v) => (
                          <li key={v.symbol}>
                            <span><Pill tone={!v.live ? "idle" : v.pause ? "stop" : v.risk === "high" || v.risk === "elevated" ? "hold" : "fill"}>{v.live ? (v.pause ? "paused" : v.risk) : "—"}</Pill></span>
                            <b>{v.symbol}</b>
                            <span>{v.live && v.extraBps > 0 ? `+${(v.extraBps / 100).toFixed(2)}% wider: ` : ""}{v.reason}</span>
                          </li>
                        ))}
                      </ul>
                    ) : <SkeletonRows rows={4} />}
                  </div>
                  <div className="card">
                    <div className="card-head"><h2>Risk agent</h2><Pill tone="iris">Live</Pill></div>
                    {risk.data && risk.data.length > 0 ? (
                      <ul className="risk-list">
                        {risk.data.slice(0, 20).map((e, i) => (
                          <li key={i}>
                            <span className="muted small">{localTime(e.at)}</span>
                            <b>{e.symbol ?? "Desk"}</b>
                            <span>
                              {e.kind === "state" && <><Pill tone={e.mode === "paused" ? "stop" : e.mode === "widened" ? "hold" : "fill"}>{e.mode}</Pill> {e.reason}</>}
                              {e.kind === "rebalance" && <>Rebalanced via issuer: {e.side} {e.tokens?.toFixed(4)} tokens for ${e.cashUsd?.toFixed(2)}</>}
                              {e.kind === "error" && <span className="down">{e.reason}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty>No risk events yet. The agent logs widening, pauses and rebalances here.</Empty>
                    )}
                  </div>
                </section>
              )}

              {page === "pools" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Pools</h1>
                      <p className="muted">Live SaucerSwap V2 liquidity on Hedera mainnet, read for price checks. Stock-token liquidity there is still almost zero; that's the gap ClosedBell fills.</p>
                    </div>
                  </div>
                  <div className="card flush">
                    {pools.data && pools.data.length > 0 ? (
                      <table className="table">
                        <thead><tr><th scope="col">#</th><th scope="col">Pool</th><th scope="col" className="r">Price</th><th scope="col" className="r">TVL</th></tr></thead>
                        <tbody>
                          {pools.data.slice(0, 25).map((pl, i) => (
                            <tr key={String(pl.id)}>
                              <td className="muted num">{i + 1}</td>
                              <td><span className="pair"><span className="pair-icons"><TokenIcon symbol={pl.token0.symbol} size={24} /><TokenIcon symbol={pl.token1.symbol} size={24} /></span><b>{pl.token0.symbol} / {pl.token1.symbol}</b><span className="fee-badge">{(pl.fee / 10_000).toFixed(2)}%</span></span></td>
                              <td className="r num">{pl.price != null ? pl.price.toPrecision(5) : "—"}</td>
                              <td className="r num">{compactUsd(pl.tvlUsd)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : pools.error ? <div className="pad"><Empty>Pool data isn't available right now.</Empty></div> : <div className="pad"><SkeletonRows rows={8} /></div>}
                  </div>
                </section>
              )}

              {page === "books" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Books</h1>
                      <p className="muted">Profit split into what the desk earned by quoting (spread), what the market did to its holdings (inventory), and what it paid to run.</p>
                    </div>
                  </div>
                  <div className="ledger-hero">
                    <div>
                      <p className="muted small">Net P&L</p>
                      <p className={`ledger-figure ${p && p.netPnlUsd < 0 ? "down" : ""}`}><Num value={p?.netPnlUsd ?? 0} format={USD} /></p>
                    </div>
                    <dl className="ledger-lines">
                      <div><dt>Spread earned</dt><dd className="up"><Num value={p?.spreadEarnedUsd ?? 0} format={USD} /></dd></div>
                      <div><dt>Inventory</dt><dd className={p && p.inventoryPnlUsd < 0 ? "down" : "up"}><Num value={p?.inventoryPnlUsd ?? 0} format={USD} /></dd></div>
                      <div><dt>Costs</dt><dd className="down"><Num value={-(p?.costsUsd ?? 0)} format={USD} /></dd></div>
                      <div><dt>Book value</dt><dd><Num value={p?.bookValueUsd ?? 0} format={USD} /></dd></div>
                    </dl>
                  </div>
                  <div className="card">
                    <div className="card-head"><h2>Recent trades</h2><Pill tone="fill">On-chain</Pill></div>
                    <FillsTable pnl={p} network={network} />
                  </div>
                  <p className="muted small">Tracking since {p ? localTime(p.since) : "…"}. Stock prices {reports[0] ? `updated ${age(reports[0].reference.ageSec)} ago` : "loading"}.</p>
                </section>
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <Toaster position="bottom-right" theme={theme} toastOptions={{ unstyled: true, classNames: { toast: "toast", title: "toast-title", description: "toast-desc", success: "toast-success", error: "toast-error", actionButton: "toast-action" } }} />
        <footer className="foot muted">
          ClosedBell on Hedera {network}. Stock tokens are testnet mocks priced from real markets. Vault {net.data?.vault ?? "…"}.
        </footer>
      </div>
    </MotionConfig>
  );
}
