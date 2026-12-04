import type { SessionReport } from "./api";

const ROWS: { key: string; label: string; note: string }[] = [
  { key: "token-transfer", label: "Token transfer", note: "Hedera, always on" },
  { key: "dex-execution", label: "DEX execution", note: "SaucerSwap pool" },
  { key: "cash-reference", label: "Cash reference", note: "US listing venue" },
  { key: "issuer-mint-redeem", label: "Issuer mint & redeem", note: "Issuer window" },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * The four clocks a stock token lives on, drawn across this week in New York time.
 * Hatched means closed. The brass line is now.
 */
export function WeekStrip({ report, now }: { report: SessionReport; now: Date }) {
  const start = Date.parse(report.week.weekStart);
  const span = Date.parse(report.week.weekEnd) - start;
  const pct = (iso: string) => ((Date.parse(iso) - start) / span) * 100;
  const nowPct = Math.min(100, Math.max(0, ((now.getTime() - start) / span) * 100));
  const dex = report.clocks.find((c) => c.name === "dex-execution");

  return (
    <figure className="strip" aria-label={`Market clocks for ${report.symbol} this week`}>
      <div className="strip-grid">
        <div className="strip-labels">
          <span className="strip-days-spacer" />
          {ROWS.map((r) => (
            <div className="strip-label" key={r.key}>
              <span>{r.label}</span>
              <small>{r.note}</small>
            </div>
          ))}
        </div>

        <div className="strip-body">
          <div className="strip-days" aria-hidden="true">
            {DAYS.map((d, i) => (
              <span key={d} className={i >= 5 ? "weekend" : undefined}>{d}</span>
            ))}
          </div>
          {ROWS.map((r) => {
            const alwaysOn = r.key === "token-transfer" || r.key === "dex-execution";
            const degraded = r.key === "dex-execution" && dex?.state === "degraded";
            const clock = report.clocks.find((c) => c.name === r.key);
            return (
              <div className="strip-track" key={r.key} title={clock?.detail}>
                {alwaysOn ? (
                  <span className={degraded ? "seg degraded" : "seg always"} style={{ left: 0, width: "100%" }} />
                ) : (
                  report.week.windows.map((w) => (
                    <span
                      key={w.start}
                      className={r.key === "cash-reference" ? "seg open" : "seg issuer"}
                      style={{ left: `${pct(w.start)}%`, width: `max(3px, ${pct(w.end) - pct(w.start)}%)` }}
                    />
                  ))
                )}
              </div>
            );
          })}
          {DAYS.slice(1).map((d, i) => (
            <i key={d} className="strip-daybar" style={{ left: `${((i + 1) * 100) / 7}%` }} aria-hidden="true" />
          ))}
          <span className="strip-now" style={{ left: `${nowPct}%` }} aria-hidden="true">
            <b>now</b>
          </span>
        </div>
      </div>
      <figcaption className="strip-caption">
        <span className="key"><i className="swatch open" /> Open</span>
        <span className="key"><i className="swatch closed" /> Closed</span>
        <span className="key-note">New York time. The token rails never close; the information does.</span>
      </figcaption>
    </figure>
  );
}
