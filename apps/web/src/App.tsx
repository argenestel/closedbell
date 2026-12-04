import { useMemo, useState } from "react";
import { api, type Job, type SessionReport } from "./api";
import { Tape } from "./Tape";
import { WeekStrip } from "./WeekStrip";
import { age, compactUsd, duration, etTime, hbar, usd } from "./format";
import { useLive, useNow } from "./useLive";

function Headline({ r, now }: { r: SessionReport; now: Date }) {
  const next = r.nextCashChange;
  const until = next ? duration(Date.parse(next.at) - now.getTime()) : null;
  if (r.cashOpen) {
    return (
      <>
        <h1>The bell has rung. {r.symbol} is trading on the exchange.</h1>
        <p className="lede">
          The cash market is live, so token prices can be checked against a real reference.
          {until && ` It closes in ${until}${r.halfDay ? " (half day)" : ""}.`}
        </p>
      </>
    );
  }
  return (
    <>
      <h1>The bell is closed. {r.symbol} tokens are still trading.</h1>
      <p className="lede">
        {until && next ? `The exchange opens in ${until}, ${etTime(next.at)}. ` : ""}
        Until then a cheap-looking token is measured against a print that is {age(r.reference.ageSec)} old, so the desk waits
        instead of buying it.
      </p>
    </>
  );
}

export function App() {
  const now = useNow(1000);
  const desk = useLive(api.desk, 30_000);
  const market = useLive(api.market, 15_000);
  const tape = useLive(api.tape, 10_000);
  const books = useLive(api.books, 15_000);
  const pools = useLive(api.pools, 60_000);
  const scenarios = useLive(api.scenarios, 300_000);

  const [symbol, setSymbol] = useState("AAPL");
  const [running, setRunning] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const reports = (market.data ?? []).filter((r) => !r.error);
  const report = reports.find((r) => r.symbol === symbol) ?? reports[0];

  async function run(id: string) {
    setRunning(id);
    setRunError(null);
    try {
      const job: Job = await api.runScenario(id);
      setFresh(job.mandate.id);
      await tape.refresh();
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  }

  const payTo = desk.data?.accountId ?? desk.data?.evmAddress ?? "…";
  const curl = useMemo(
    () =>
      `curl -X POST $DESK/api/assess \\
  -H 'content-type: application/json' \\
  -H 'X-Payment-Tx: <your tx id>' \\
  -d '{
    "customer": "0.0.yours",
    "symbol": "${symbol}",
    "side": "buy",
    "notionalUsd": 100,
    "maxPremiumBps": 100
  }'`,
    [symbol],
  );

  const topPools = (pools.data ?? []).slice(0, 8);

  return (
    <div className="page">
      <header className="masthead">
        <a className="wordmark" href="/">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 4c-5 0-8 4-8 9v6l-3 4h22l-3-4v-6c0-5-3-9-8-9z" /><circle cx="16" cy="26" r="3" /></svg>
          ClosedBell
        </a>
        <p className="masthead-desk">
          {desk.data ? (
            <>
              <span>Hedera {desk.data.network}</span>
              <span>{desk.data.accountId ?? "Account not funded yet"}</span>
              {desk.data.balanceHbar != null && <span>{hbar(desk.data.balanceHbar)}</span>}
            </>
          ) : desk.error ? (
            <span className="warn">Desk API unreachable. Start it with pnpm dev:agent.</span>
          ) : (
            <span>Connecting to the desk…</span>
          )}
        </p>
      </header>

      <main>
        <section className="hero" aria-live="polite">
          {report ? (
            <>
              <Headline r={report} now={now} />
              <div className="symbols" role="tablist" aria-label="Stock">
                {reports.map((r) => (
                  <button
                    key={r.symbol}
                    role="tab"
                    aria-selected={r.symbol === report.symbol}
                    className="symbol"
                    onClick={() => setSymbol(r.symbol)}
                  >
                    <span className="symbol-name">{r.symbol}</span>
                    <span className="symbol-px">{usd(r.reference.price)}</span>
                    <span className="symbol-age">{r.cashOpen ? `live, ${age(r.reference.ageSec)}` : `last print ${age(r.reference.ageSec)} ago`}</span>
                  </button>
                ))}
              </div>
              <WeekStrip report={report} now={now} />
            </>
          ) : (
            <h1 className="loading">{market.error ? "Market data is unavailable. Check that the desk API is running." : "Reading the market clocks…"}</h1>
          )}
        </section>

        <section className="desk">
          <div className="desk-tape">
            <h2>Decision tape</h2>
            <p className="section-note">
              Every decision, with the options the desk rejected. Click a row for the full reasoning.
            </p>
            <Tape jobs={tape.data?.jobs ?? []} network={desk.data?.network ?? "testnet"} highlight={fresh} />
          </div>

          <aside className="desk-side">
            <div className="side-block">
              <h2>Try a scenario</h2>
              <p className="section-note">Staged market states, labelled as replays on the tape. Free to run.</p>
              <div className="scenario-list">
                {(scenarios.data ?? []).map((s) => (
                  <button key={s.id} className="scenario" disabled={running !== null} onClick={() => run(s.id)}>
                    <span>{s.title}</span>
                    <small>{running === s.id ? "Deciding…" : `${s.symbol}, $100 mandate`}</small>
                  </button>
                ))}
              </div>
              {runError && <p className="warn">The scenario did not run: {runError}</p>}
            </div>

            <div className="side-block hire">
              <h2>Hire the desk</h2>
              <p>
                Send <b>{desk.data ? hbar(desk.data.assessmentFeeHbar) : "the fee"}</b> to <code>{payTo}</code> on Hedera{" "}
                {desk.data?.network ?? "testnet"}, then post your mandate with the transaction id. Without it you get a 402 with
                these instructions.
              </p>
              <pre><code>{curl}</code></pre>
              <p className="section-note">Answers are signed by the desk key and published to HCS.</p>
            </div>
          </aside>
        </section>

        <section className="books">
          <h2>The books</h2>
          <div className="books-pair">
            <div className="book real">
              <h3>Operating book</h3>
              <p className="book-sub">Real HBAR. Fees from other people in, data and compute out.</p>
              <p className="book-figure">{books.data ? hbar(books.data.operating.profitHbar) : "n/a"}</p>
              <dl className="book-lines">
                <div><dt>Fees earned</dt><dd>{hbar(books.data?.operating.revenueHbar)}</dd></div>
                <div><dt>Costs paid</dt><dd>{hbar(books.data?.operating.costsHbar)}</dd></div>
                <div><dt>Paying customers</dt><dd>{books.data?.operating.independentPayers ?? 0}</dd></div>
                <div><dt>Startup capital</dt><dd>{hbar(books.data?.operating.capitalInHbar)}</dd></div>
              </dl>
              {books.data && books.data.operating.entries.length === 0 && (
                <p className="empty">Nothing yet. The first fee lands here when another agent pays for an assessment.</p>
              )}
            </div>
            <div className="book sim">
              <h3>Strategy book</h3>
              <p className="book-sub">Simulated fills on mock stock tokens. Never counted as revenue.</p>
              <p className="book-figure">{books.data ? usd(books.data.strategy.pnlUsd) : "n/a"}</p>
              <dl className="book-lines">
                <div><dt>Fills</dt><dd>{books.data?.strategy.fills.length ?? 0}</dd></div>
                <div><dt>Network</dt><dd>Hedera testnet</dd></div>
              </dl>
            </div>
          </div>
        </section>

        <section className="pools">
          <h2>SaucerSwap liquidity, mainnet</h2>
          <p className="section-note">Live V2 pools the desk reads for routing and price checks. Read-only.</p>
          {topPools.length > 0 ? (
            <table>
              <thead>
                <tr><th scope="col">Pair</th><th scope="col">Fee</th><th scope="col">Price</th><th scope="col">Liquidity</th></tr>
              </thead>
              <tbody>
                {topPools.map((p) => (
                  <tr key={String(p.id)}>
                    <td>{p.token0.symbol} / {p.token1.symbol}</td>
                    <td>{(p.fee / 10_000).toFixed(2)}%</td>
                    <td>{p.price != null ? p.price.toPrecision(5) : "n/a"}</td>
                    <td>{compactUsd(p.tvlUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="empty">{pools.error ? "Pool data is not available yet." : "Loading pools…"}</p>
          )}
        </section>
      </main>

      <footer className="foot">
        <p>
          ClosedBell, built for ETHGlobal Agentic Markets on Hedera. Stock tokens shown in trades are mocks on testnet;
          reference prices come from {desk.data?.referenceSource === "pyth" ? "Pyth" : "an unofficial Yahoo Finance feed until a Pyth key is set"}.
        </p>
      </footer>
    </div>
  );
}
