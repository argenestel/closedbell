import { useCallback, useState } from "react";
import { api, type Job, type SessionReport } from "./api";
import { DecisionDrawer, DecisionList } from "./Decisions";
import { MarketStatus } from "./MarketStatus";
import { age, compactUsd, hbar, pct, usd } from "./format";
import { Card, Empty, Pill } from "./ui";
import { useLive, useNow } from "./useLive";

type View = "overview" | "decisions" | "books" | "liquidity" | "hire";

const NAV: { id: View; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "decisions", label: "Decisions" },
  { id: "books", label: "Books" },
  { id: "liquidity", label: "Liquidity" },
  { id: "hire", label: "Hire the desk" },
];

function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <rect width="32" height="32" rx="8" />
      <path d="M16 8c-3.6 0-5.8 2.8-5.8 6.3v4.1l-2 2.8h15.6l-2-2.8v-4.1C21.8 10.8 19.6 8 16 8z" />
      <circle cx="16" cy="23.6" r="1.9" />
    </svg>
  );
}

function SymbolCard({ r, selected, onSelect }: { r: SessionReport; selected: boolean; onSelect: () => void }) {
  const prev = r.reference.previousClose;
  const change = prev ? ((r.reference.price - prev) / prev) * 100 : null;
  return (
    <button className={`symbol${selected ? " is-selected" : ""}`} onClick={onSelect} aria-pressed={selected}>
      <span className="symbol-top">
        <span className="strong">{r.symbol}</span>
        {change != null && <span className={`small ${change >= 0 ? "up" : "down"}`}>{pct(change)}</span>}
      </span>
      <span className="symbol-price num">{usd(r.reference.price)}</span>
      <span className="small muted">{r.cashOpen ? `Live, ${age(r.reference.ageSec)} ago` : `Last price ${age(r.reference.ageSec)} ago`}</span>
    </button>
  );
}

export function App() {
  const now = useNow(15_000);
  const desk = useLive(api.desk, 30_000);
  const market = useLive(api.market, 15_000);
  const tape = useLive(api.tape, 10_000);
  const books = useLive(api.books, 15_000);
  const pools = useLive(api.pools, 60_000);
  const scenarios = useLive(api.scenarios, 300_000);

  const [view, setView] = useState<View>("overview");
  const [symbol, setSymbol] = useState("AAPL");
  const [open, setOpen] = useState<Job | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const report = reports.find((r) => r.symbol === symbol) ?? reports[0];
  const jobs = tape.data?.jobs ?? [];
  const network = desk.data?.network ?? "testnet";

  async function run(id: string) {
    setRunning(id);
    setRunError(null);
    try {
      const job = await api.runScenario(id);
      await tape.refresh();
      setOpen(job);
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  }

  const scenarioCard = (
    <Card title="Try a scenario">
      <p className="card-copy">Run the desk against a staged market. Results are marked as replays and never touch the real books.</p>
      <div className="scenarios">
        {(scenarios.data ?? []).map((s) => (
          <button key={s.id} className="scenario" disabled={running !== null} onClick={() => run(s.id)}>
            <span className="strong">{s.title}</span>
            <span className="small muted">{running === s.id ? "Running…" : `${s.symbol}, $100 order`}</span>
          </button>
        ))}
      </div>
      {runError && <p className="error">Couldn't run the scenario: {runError}</p>}
    </Card>
  );

  const op = books.data?.operating;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div>
            <p className="brand-name">ClosedBell</p>
            <p className="small muted">Stock-token desk</p>
          </div>
        </div>
        <nav aria-label="Sections">
          {NAV.map((n) => (
            <button
              key={n.id}
              className={`nav-item${view === n.id ? " is-active" : ""}`}
              aria-current={view === n.id ? "page" : undefined}
              onClick={() => setView(n.id)}
            >
              {n.label}
              {n.id === "decisions" && jobs.length > 0 && <span className="count">{jobs.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Pill tone={desk.error ? "red" : "blue"}>{desk.error ? "Desk offline" : `Hedera ${network}`}</Pill>
          <p className="small muted">{desk.data?.accountId ?? "Account not funded yet"}</p>
          {desk.data?.balanceHbar != null && <p className="small">{hbar(desk.data.balanceHbar)}</p>}
          <p className="small muted">Decisions by {desk.data?.llm === "policy-only" ? "rule policy" : "Claude + rules"}</p>
        </div>
      </aside>

      <main className="main">
        {view === "overview" && (
          <div className="stack">
            {report ? (
              <MarketStatus r={report} now={now} />
            ) : (
              <Card>
                <Empty>{market.error ? "Can't reach the desk API. Start it with pnpm dev:agent." : "Loading market status…"}</Empty>
              </Card>
            )}

            <div className="symbols">
              {reports.map((r) => (
                <SymbolCard key={r.symbol} r={r} selected={r.symbol === report?.symbol} onSelect={() => setSymbol(r.symbol)} />
              ))}
            </div>

            <div className="split">
              <Card
                title="Recent decisions"
                action={jobs.length > 5 ? <button className="link-btn" onClick={() => setView("decisions")}>View all</button> : undefined}
              >
                <DecisionList jobs={jobs} onOpen={setOpen} limit={5} />
              </Card>
              {scenarioCard}
            </div>
          </div>
        )}

        {view === "decisions" && (
          <div className="stack">
            <div className="page-head">
              <h1>Decisions</h1>
              <p className="muted">Every order the desk handled, with the options it turned down. Select one for details.</p>
            </div>
            <Card>
              <DecisionList jobs={jobs} onOpen={setOpen} />
            </Card>
            {scenarioCard}
          </div>
        )}

        {view === "books" && (
          <div className="stack">
            <div className="page-head">
              <h1>Books</h1>
              <p className="muted">Real money and simulated trading are kept apart, so profit only counts what other people actually paid.</p>
            </div>
            <div className="stats">
              <Card><p className="stat-label">Operating profit</p><p className="stat-value num">{hbar(op?.profitHbar)}</p></Card>
              <Card><p className="stat-label">Fees earned</p><p className="stat-value num">{hbar(op?.revenueHbar)}</p></Card>
              <Card><p className="stat-label">Costs paid</p><p className="stat-value num">{hbar(op?.costsHbar)}</p></Card>
              <Card><p className="stat-label">Paying customers</p><p className="stat-value num">{op?.independentPayers ?? 0}</p></Card>
            </div>
            <Card title="Operating book" action={<Pill tone="green">Real HBAR</Pill>}>
              {op && op.entries.length > 0 ? (
                <table className="decisions">
                  <thead>
                    <tr><th scope="col">Entry</th><th scope="col">Counterparty</th><th scope="col" className="num">Amount</th></tr>
                  </thead>
                  <tbody>
                    {op.entries.map((e) => (
                      <tr key={e.id}>
                        <td>{e.memo}</td>
                        <td className="muted">{e.counterparty}</td>
                        <td className={`num ${e.hbar >= 0 ? "up" : "down"}`}>{hbar(e.hbar)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>No entries yet. The first fee shows up here when another agent pays for an assessment.</Empty>
              )}
            </Card>
            <Card title="Strategy book" action={<Pill tone="grey">Simulated</Pill>}>
              <p className="card-copy">Fills on mock stock tokens on Hedera testnet. Shown for transparency, never counted as revenue.</p>
              <p className="stat-value num">{usd(books.data?.strategy.pnlUsd)}</p>
            </Card>
          </div>
        )}

        {view === "liquidity" && (
          <div className="stack">
            <div className="page-head">
              <h1>Liquidity</h1>
              <p className="muted">Live SaucerSwap V2 pools on Hedera mainnet. The desk reads them for routing and price checks; it doesn't trade them.</p>
            </div>
            <Card>
              {pools.data && pools.data.length > 0 ? (
                <table className="decisions">
                  <thead>
                    <tr><th scope="col">Pool</th><th scope="col" className="num">Fee</th><th scope="col" className="num">Price</th><th scope="col" className="num">Liquidity</th></tr>
                  </thead>
                  <tbody>
                    {pools.data.slice(0, 20).map((p) => (
                      <tr key={String(p.id)}>
                        <td className="strong">{p.token0.symbol} / {p.token1.symbol}</td>
                        <td className="num muted">{(p.fee / 10_000).toFixed(2)}%</td>
                        <td className="num">{p.price != null ? p.price.toPrecision(5) : "—"}</td>
                        <td className="num">{compactUsd(p.tvlUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>{pools.error ? "Pool data isn't available right now." : "Loading pools…"}</Empty>
              )}
            </Card>
          </div>
        )}

        {view === "hire" && (
          <div className="stack narrow">
            <div className="page-head">
              <h1>Hire the desk</h1>
              <p className="muted">Any agent can pay ClosedBell to handle a stock-token order. Answers are signed and published to HCS.</p>
            </div>
            <Card title="Pay the fee">
              <p className="card-copy">
                Send <b>{desk.data ? hbar(desk.data.assessmentFeeHbar) : "the fee"}</b> on Hedera {network} to
              </p>
              <code className="address">{desk.data?.accountId ?? desk.data?.evmAddress ?? "…"}</code>
              <p className="card-copy">
                with the memo <code>closedbell:&lt;your order id&gt;</code>. Payments older than 15 minutes aren't accepted.
              </p>
            </Card>
            <Card title="Send your order">
              <pre className="code">{`POST /api/assess
X-Payment-Tx: 0.0.yours@1765000000.000000000

{
  "id": "your-order-id",
  "customer": "0.0.yours",
  "symbol": "AAPL",
  "side": "buy",
  "notionalUsd": 100,
  "maxPremiumBps": 100
}`}</pre>
              <p className="card-copy small muted">Without the payment header you get a 402 response with these instructions.</p>
            </Card>
          </div>
        )}
      </main>

      <DecisionDrawer job={open} network={network} onClose={close} />
    </div>
  );
}
