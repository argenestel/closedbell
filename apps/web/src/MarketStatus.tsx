import type { SessionReport } from "./api";
import { age, duration, etTime } from "./format";
import { Card, Pill } from "./ui";

const CLOCKS: { key: string; label: string }[] = [
  { key: "token-transfer", label: "Token transfers" },
  { key: "dex-execution", label: "DEX trading" },
  { key: "cash-reference", label: "Stock exchange" },
  { key: "issuer-mint-redeem", label: "Issuer mint and redeem" },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function SessionBar({ r, now }: { r: SessionReport; now: Date }) {
  const start = Date.parse(r.week.weekStart);
  const span = Date.parse(r.week.weekEnd) - start;
  const at = (t: number) => `${((t - start) / span) * 100}%`;
  return (
    <div className="session">
      <div className="session-track" role="img" aria-label="Exchange hours this week, New York time">
        {r.week.windows.map((w) => (
          <span
            key={w.start}
            className="session-open"
            style={{ left: at(Date.parse(w.start)), width: `calc(${at(Date.parse(w.end))} - ${at(Date.parse(w.start))})` }}
          />
        ))}
        <span className="session-now" style={{ left: at(now.getTime()) }} />
      </div>
      <div className="session-days" aria-hidden="true">
        {DAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
    </div>
  );
}

export function MarketStatus({ r, now }: { r: SessionReport; now: Date }) {
  const next = r.nextCashChange;
  const until = next ? duration(Date.parse(next.at) - now.getTime()) : null;

  return (
    <Card className="market">
      <div className="market-top">
        <div>
          <p className="market-kicker">{r.symbol} market status</p>
          <h1 className="market-title">
            {r.cashOpen ? "Exchange open" : "Exchange closed"}
            <Pill tone={r.cashOpen ? "green" : "grey"}>
              {r.cashOpen ? `Closes in ${until}` : until ? `Opens in ${until}` : "Closed"}
            </Pill>
          </h1>
          <p className="market-copy">
            {r.cashOpen
              ? "Token prices can be checked against a live stock price, so the desk can fill orders within each customer's limit."
              : `Tokens keep trading, but the last real stock price is ${age(r.reference.ageSec)} old. The desk waits rather than trusting a price it can't check.`}
            {next && !r.cashOpen && <> Next open: {etTime(next.at)}.</>}
          </p>
        </div>
      </div>

      <ul className="clocks">
        {CLOCKS.map((c) => {
          const clock = r.clocks.find((x) => x.name === c.key);
          const open = clock?.state === "open";
          return (
            <li key={c.key} title={clock?.detail}>
              <span className={`dot ${open ? "dot-on" : clock?.state === "degraded" ? "dot-warn" : "dot-off"}`} />
              <span className="clock-name">{c.label}</span>
              <span className="clock-state">{open ? "Open" : clock?.state === "degraded" ? "Degraded" : "Closed"}</span>
            </li>
          );
        })}
      </ul>

      <SessionBar r={r} now={now} />
    </Card>
  );
}
