import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useState } from "react";
import { Toaster, toast } from "sonner";
import { api, type Job } from "./api";
import { ActivityList, DecisionDrawer } from "./Decisions";
import { Trade } from "./Trade";
import { ACTION, age, compactUsd, duration, hbar } from "./format";
import { Num, press, SPRING, USD } from "./motion";
import { Empty, Logo, Modal, Pill, SkeletonRows, ThemeToggle, TokenIcon, useTheme } from "./ui";
import { useLive, useNow } from "./useLive";

type Page = "trade" | "activity" | "pools" | "books";
const PAGES: { id: Page; label: string }[] = [
  { id: "trade", label: "Trade" },
  { id: "activity", label: "Activity" },
  { id: "pools", label: "Pools" },
  { id: "books", label: "Books" },
];

export function App() {
  const { theme, toggle } = useTheme();
  const now = useNow(30_000);
  const desk = useLive(api.desk, 30_000);
  const market = useLive(api.market, 15_000);
  const tape = useLive(api.tape, 10_000);
  const books = useLive(api.books, 15_000);
  const pools = useLive(api.pools, 60_000);
  const scenarios = useLive(api.scenarios, 300_000);

  const [page, setPage] = useState<Page>("trade");
  const [open, setOpen] = useState<Job | null>(null);
  const [demo, setDemo] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const closeDemo = useCallback(() => setDemo(false), []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const jobs = tape.data?.jobs ?? [];
  const network = desk.data?.network ?? "testnet";
  const anyOpen = reports.some((r) => r.cashOpen);
  const nextOpen = reports.find((r) => r.nextCashChange?.opens)?.nextCashChange?.at;
  const op = books.data?.operating;

  async function runScenario(id: string) {
    setRunning(id);
    try {
      const job = await api.runScenario(id);
      await tape.refresh();
      setDemo(false);
      toast(`${ACTION[job.final.chosen.kind].label}: demo finished`, { description: "Opened the details. Demos never touch the real books." });
      setOpen(job);
    } catch (e) {
      toast.error("The demo didn't run", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setRunning(null);
    }
  }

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
              {PAGES.map((p) => (
                <button key={p.id} className={`tab${page === p.id ? " is-active" : ""}`} aria-current={page === p.id ? "page" : undefined} onClick={() => setPage(p.id)}>
                  {page === p.id && <motion.span layoutId="tab-thumb" className="tab-thumb" transition={SPRING.snappy} />}
                  <span className="tab-label">{p.label}</span>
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
                  <Trade
                    reports={reports}
                    feeHbar={desk.data?.assessmentFeeHbar ?? 0.5}
                    payTo={desk.data?.accountId ?? null}
                    network={network}
                    onJob={(j) => { void tape.refresh(); setOpen(j); }}
                    onOpenScenarios={() => setDemo(true)}
                  />
                </>
              )}

              {page === "activity" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Activity</h1>
                      <p className="muted">Every order the desk handled. Open one to see the options it weighed.</p>
                    </div>
                    <motion.button className="btn-secondary" onClick={() => setDemo(true)} {...press}>Run a demo</motion.button>
                  </div>
                  <div className="card"><ActivityList jobs={jobs} loading={!tape.data} onOpen={setOpen} /></div>
                </section>
              )}

              {page === "pools" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Pools</h1>
                      <p className="muted">Live SaucerSwap V2 liquidity on Hedera mainnet. The desk reads it for routing and price checks.</p>
                    </div>
                  </div>
                  <div className="card flush">
                    {pools.data && pools.data.length > 0 ? (
                      <table className="table">
                        <thead>
                          <tr><th scope="col">#</th><th scope="col">Pool</th><th scope="col" className="r">Price</th><th scope="col" className="r">TVL</th></tr>
                        </thead>
                        <tbody>
                          {pools.data.slice(0, 25).map((p, i) => (
                            <tr key={String(p.id)}>
                              <td className="muted num">{i + 1}</td>
                              <td>
                                <span className="pair">
                                  <span className="pair-icons"><TokenIcon symbol={p.token0.symbol} size={24} /><TokenIcon symbol={p.token1.symbol} size={24} /></span>
                                  <b>{p.token0.symbol} / {p.token1.symbol}</b>
                                  <span className="fee-badge">{(p.fee / 10_000).toFixed(2)}%</span>
                                </span>
                              </td>
                              <td className="r num">{p.price != null ? p.price.toPrecision(5) : "—"}</td>
                              <td className="r num">{compactUsd(p.tvlUsd)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : pools.error ? (
                      <div className="pad"><Empty>Pool data isn't available right now.</Empty></div>
                    ) : (
                      <div className="pad"><SkeletonRows rows={8} /></div>
                    )}
                  </div>
                </section>
              )}

              {page === "books" && (
                <section className="page">
                  <div className="page-head">
                    <div>
                      <h1>Books</h1>
                      <p className="muted">Real money and simulated trading are kept apart. Profit only counts fees other people paid.</p>
                    </div>
                  </div>
                  <div className="ledger-hero">
                    <div>
                      <p className="muted small">Operating profit</p>
                      <p className="ledger-figure"><Num value={op?.profitHbar ?? 0} format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }} suffix=" HBAR" /></p>
                    </div>
                    <dl className="ledger-lines">
                      <div><dt>Fees earned</dt><dd><Num value={op?.revenueHbar ?? 0} format={{ maximumFractionDigits: 2 }} suffix=" HBAR" /></dd></div>
                      <div><dt>Costs paid</dt><dd><Num value={op?.costsHbar ?? 0} format={{ maximumFractionDigits: 2 }} suffix=" HBAR" /></dd></div>
                      <div><dt>Paying customers</dt><dd><Num value={op?.independentPayers ?? 0} /></dd></div>
                    </dl>
                  </div>
                  <div className="card">
                    <div className="card-head"><h2>Operating book</h2><Pill tone="fill">Real HBAR</Pill></div>
                    {op && op.entries.length > 0 ? (
                      <table className="table compact">
                        <tbody>
                          {op.entries.map((e) => (
                            <tr key={e.id}><td>{e.memo}</td><td className="muted">{e.counterparty}</td><td className={`r num ${e.hbar >= 0 ? "up" : "down"}`}>{hbar(e.hbar)}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <Empty>No entries yet. The first fee lands here when another agent pays for an order.</Empty>
                    )}
                  </div>
                  <div className="card two-col">
                    <div>
                      <div className="card-head"><h2>Strategy book</h2><Pill tone="idle">Simulated</Pill></div>
                      <p className="muted small">Fills on mock stock tokens on Hedera testnet. Never counted as revenue.</p>
                      <p className="ledger-figure small-figure"><Num value={books.data?.strategy.pnlUsd ?? 0} format={USD} /></p>
                    </div>
                    <div>
                      <div className="card-head"><h2>Desk account</h2></div>
                      <dl className="details">
                        <div><dt>Account</dt><dd>{desk.data?.accountId ?? "Not funded yet"}</dd></div>
                        <div><dt>EVM address</dt><dd className="mono clip-text" title={desk.data?.evmAddress ?? ""}>{desk.data?.evmAddress ?? "—"}</dd></div>
                        <div><dt>Balance</dt><dd className="num">{hbar(desk.data?.balanceHbar)}</dd></div>
                        <div><dt>Decisions by</dt><dd>{desk.data?.llm === "policy-only" ? "Rule policy" : "Claude + rules"}</dd></div>
                        <div><dt>Stock prices</dt><dd>{desk.data?.referenceSource === "pyth" ? "Pyth" : "Yahoo Finance (unofficial)"}</dd></div>
                      </dl>
                    </div>
                  </div>
                </section>
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <Modal open={demo} title="Demo scenarios" onClose={closeDemo}>
          <p className="muted modal-copy">Run the desk against a staged market. Demos are labelled and never touch the real books.</p>
          <ul className="row-list">
            {(scenarios.data ?? []).map((s) => (
              <li key={s.id}>
                <motion.button disabled={running !== null} onClick={() => runScenario(s.id)} {...press}>
                  <TokenIcon symbol={s.symbol} size={36} mock />
                  <span className="row-list-name">
                    <b>{running === s.id ? <span className="shimmer">Running the desk</span> : s.title}</b>
                    <small>m{s.symbol}, $100 buy</small>
                  </span>
                  <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" className="row-chevron"><path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" /></svg>
                </motion.button>
              </li>
            ))}
          </ul>
        </Modal>

        <DecisionDrawer job={open} network={network} onClose={close} />
        <Toaster position="bottom-right" theme={theme} toastOptions={{ unstyled: true, classNames: { toast: "toast", title: "toast-title", description: "toast-desc", success: "toast-success", error: "toast-error" } }} />
        <footer className="foot muted">
          Stock tokens are testnet mocks. Stock prices {reports[0] ? `updated ${age(reports[0].reference.ageSec)} ago` : "loading"}.
        </footer>
      </div>
    </MotionConfig>
  );
}
