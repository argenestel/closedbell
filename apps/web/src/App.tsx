import { useCallback, useState } from "react";
import { api, type Job } from "./api";
import { ActivityList, DecisionDrawer } from "./Decisions";
import { Trade } from "./Trade";
import { age, compactUsd, duration, hbar, usd } from "./format";
import { Empty, Logo, Modal, Pill, ThemeToggle, TokenIcon, useTheme } from "./ui";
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
      setOpen(job);
    } finally {
      setRunning(null);
    }
  }

  return (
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
                {p.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="topbar-right">
          <span className={`status-chip ${anyOpen ? "is-open" : ""}`} title="US stock exchange">
            <i className="dot" />
            {anyOpen ? "Market open" : nextOpen ? `Market closed, opens in ${duration(Date.parse(nextOpen) - now.getTime())}` : "Market closed"}
          </span>
          <span className="net-chip">
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="currentColor" opacity=".18" /><path d="M7 5.5v9M13 5.5v9M7 8.5h6M7 11.5h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            Hedera {network}
          </span>
          <ThemeToggle theme={theme} onToggle={toggle} />
        </div>
      </header>

      <main className="content">
        {page === "trade" && (
          <>
            <div className="ticker" aria-label="Stock prices">
              {reports.map((r) => {
                const prev = r.reference.previousClose;
                const ch = prev ? ((r.reference.price - prev) / prev) * 100 : null;
                return (
                  <span key={r.symbol} className="ticker-item">
                    <TokenIcon symbol={r.symbol} size={20} />
                    <b>{r.symbol}</b>
                    <span className="num">{usd(r.reference.price)}</span>
                    {ch != null && <span className={`num ${ch >= 0 ? "pos" : "neg"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</span>}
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
                <p className="muted">Every order the desk handled. Select one to see the options it weighed.</p>
              </div>
              <button className="btn-secondary" onClick={() => setDemo(true)}>Run a demo</button>
            </div>
            <div className="card"><ActivityList jobs={jobs} onOpen={setOpen} /></div>
          </section>
        )}

        {page === "pools" && (
          <section className="page">
            <div className="page-head">
              <div>
                <h1>Pools</h1>
                <p className="muted">Live SaucerSwap V2 liquidity on Hedera mainnet, read by the desk for routing and price checks.</p>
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
                            <b>{p.token0.symbol}/{p.token1.symbol}</b>
                            <span className="fee-badge">{(p.fee / 10_000).toFixed(2)}%</span>
                          </span>
                        </td>
                        <td className="r num">{p.price != null ? p.price.toPrecision(5) : "—"}</td>
                        <td className="r num">{compactUsd(p.tvlUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="pad"><Empty>{pools.error ? "Pool data isn't available right now." : "Loading pools…"}</Empty></div>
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
            <div className="stats">
              <div className="stat"><span>Operating profit</span><b className="num">{hbar(op?.profitHbar)}</b></div>
              <div className="stat"><span>Fees earned</span><b className="num">{hbar(op?.revenueHbar)}</b></div>
              <div className="stat"><span>Costs paid</span><b className="num">{hbar(op?.costsHbar)}</b></div>
              <div className="stat"><span>Paying customers</span><b className="num">{op?.independentPayers ?? 0}</b></div>
            </div>
            <div className="card">
              <div className="card-head"><h2>Operating book</h2><Pill tone="green">Real HBAR</Pill></div>
              {op && op.entries.length > 0 ? (
                <table className="table">
                  <tbody>
                    {op.entries.map((e) => (
                      <tr key={e.id}><td>{e.memo}</td><td className="muted">{e.counterparty}</td><td className={`r num ${e.hbar >= 0 ? "pos" : "neg"}`}>{hbar(e.hbar)}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>No entries yet. The first fee lands here when another agent pays for an order.</Empty>
              )}
            </div>
            <div className="card">
              <div className="card-head"><h2>Strategy book</h2><Pill tone="grey">Simulated</Pill></div>
              <p className="muted">Fills on mock stock tokens on Hedera testnet. Never counted as revenue.</p>
              <p className="big num">{usd(books.data?.strategy.pnlUsd)}</p>
            </div>
            <div className="card">
              <div className="card-head"><h2>Desk account</h2></div>
              <dl className="details">
                <div><dt>Account</dt><dd>{desk.data?.accountId ?? "Not funded yet"}</dd></div>
                <div><dt>EVM address</dt><dd className="mono">{desk.data?.evmAddress ?? "—"}</dd></div>
                <div><dt>Balance</dt><dd className="num">{hbar(desk.data?.balanceHbar)}</dd></div>
                <div><dt>Decisions by</dt><dd>{desk.data?.llm === "policy-only" ? "Rule policy" : "Claude + rules"}</dd></div>
                <div><dt>Stock prices</dt><dd>{desk.data?.referenceSource === "pyth" ? "Pyth" : "Yahoo Finance (unofficial)"}</dd></div>
              </dl>
            </div>
          </section>
        )}
      </main>

      {demo && (
        <Modal title="Demo scenarios" onClose={closeDemo}>
          <p className="muted modal-copy">Run the desk against a staged market. Results are marked as demos and never touch the real books.</p>
          <ul className="token-list">
            {(scenarios.data ?? []).map((s) => (
              <li key={s.id}>
                <button disabled={running !== null} onClick={() => runScenario(s.id)}>
                  <TokenIcon symbol={s.symbol} size={36} mock />
                  <span className="token-list-name">
                    <b>{s.title}</b>
                    <small>{running === s.id ? "Running…" : `m${s.symbol}, $100 buy`}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      <DecisionDrawer job={open} network={network} onClose={close} />
      <footer className="foot muted">
        Stock tokens here are testnet mocks. Stock prices {reports[0] ? `updated ${age(reports[0].reference.ageSec)} ago` : "loading"}.
      </footer>
    </div>
  );
}
