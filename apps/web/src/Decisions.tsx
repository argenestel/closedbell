import { useEffect } from "react";
import type { Job } from "./api";
import { ACTION, etShort, etTime, localTime, sentence } from "./format";
import { Empty, Pill } from "./ui";

export function DecisionList({ jobs, onOpen, limit }: { jobs: Job[]; onOpen: (j: Job) => void; limit?: number }) {
  const rows = limit ? jobs.slice(0, limit) : jobs;
  if (rows.length === 0) {
    return <Empty>No decisions yet. Run a scenario, or hire the desk with a paid request.</Empty>;
  }
  return (
    <table className="decisions">
      <thead>
        <tr>
          <th scope="col">Decision</th>
          <th scope="col">Stock</th>
          <th scope="col" className="hide-sm">Reason</th>
          <th scope="col" className="num">Time</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((job) => {
          const d = job.final;
          const a = ACTION[d.chosen.kind];
          const size = d.chosen.fraction > 0 && d.chosen.fraction < 1 ? ` ${Math.round(d.chosen.fraction * 100)}%` : "";
          return (
            <tr key={job.mandate.id} onClick={() => onOpen(job)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen(job)}>
              <td><Pill tone={a.tone}>{a.label}{size}</Pill></td>
              <td className="strong">{job.mandate.symbol}</td>
              <td className="hide-sm muted clip">{sentence(d.rationale)}</td>
              <td className="num muted">
                {d.replay ? <span className="tag">Replay</span> : null}
                {d.replay ? etShort(d.at) : localTime(d.at)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function DecisionDrawer({ job, network, onClose }: { job: Job | null; network: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!job) return null;
  const d = job.final;
  const a = ACTION[d.chosen.kind];
  const onChain = job.hcs.filter((h) => !h.offline);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Decision details">
        <header className="drawer-head">
          <div>
            <p className="muted small meta">
              <span className="strong">{job.mandate.symbol}</span>
              <span>{d.replay ? `Replay, ${etTime(d.at)}` : localTime(d.at)}</span>
            </p>
            <h2>
              <Pill tone={a.tone}>{a.label}{d.chosen.fraction > 0 && d.chosen.fraction < 1 ? ` ${Math.round(d.chosen.fraction * 100)}%` : ""}</Pill>
            </h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close details">✕</button>
        </header>

        <p className="drawer-why">{sentence(d.rationale)}</p>

        <dl className="facts">
          <div><dt>Order</dt><dd>{sentence(job.mandate.side)} ${job.mandate.notionalUsd} of {job.mandate.symbol}</dd></div>
          <div><dt>Price limit</dt><dd>{job.mandate.maxPremiumBps} bps over fair value</dd></div>
          <div><dt>Fair value per token</dt><dd className="num">${d.fairValuePerToken.toFixed(2)}</dd></div>
          <div><dt>Customer</dt><dd>{job.paidBy?.payer ?? job.mandate.customer}</dd></div>
          <div><dt>Decided by</dt><dd>{d.decidedBy === "llm" ? "Claude, within the rules" : "Rule policy"}</dd></div>
          {job.execution && job.execution.status !== "none" && (
            <div><dt>Order sent</dt><dd>{job.execution.status === "sent" ? "Yes" : `Not yet: ${job.execution.reason}`}</dd></div>
          )}
        </dl>

        {job.decisions.length > 1 && (
          <>
            <h3>Steps</h3>
            <ol className="steps">
              {job.decisions.map((s, i) => (
                <li key={i}><Pill tone={ACTION[s.chosen.kind].tone}>{ACTION[s.chosen.kind].label}</Pill> {sentence(s.rationale)}</li>
              ))}
            </ol>
          </>
        )}

        <h3>Options considered</h3>
        <ul className="options">
          {d.considered.map((c, i) => {
            const chosen = c.kind === d.chosen.kind && c.fraction === d.chosen.fraction;
            return (
              <li key={i} className={chosen ? "is-chosen" : c.allowed ? "" : "is-blocked"}>
                <div className="option-head">
                  <span className="strong">{ACTION[c.kind].label}</span>
                  {chosen ? <span className="small accent">Chosen</span> : !c.allowed ? <span className="small muted">Blocked</span> : null}
                </div>
                <p className="small muted">{sentence(c.reason)}</p>
              </li>
            );
          })}
        </ul>

        {d.chosen.plan && (
          <>
            <h3>Plan for the rest</h3>
            <p className="small">Starts when the {d.chosen.plan.trigger}.</p>
            <ol className="plan">
              {d.chosen.plan.slices.map((s, i) => (
                <li key={i}><span className="num strong">{Math.round(s.fraction * 100)}%</span> {s.condition}</li>
              ))}
            </ol>
            <p className="small muted">Stops if the {d.chosen.plan.abortIf}{d.chosen.plan.refundUnfilled ? ". Anything unfilled is refunded." : "."}</p>
          </>
        )}

        <h3>Proof</h3>
        <ul className="proof small">
          <li>
            {onChain.length > 0
              ? onChain.map((h) => (
                  <a key={h.sequence} href={`https://hashscan.io/${network}/topic/${h.topicId}`} target="_blank" rel="noreferrer">HCS message #{h.sequence}</a>
                ))
              : "Not published to HCS yet. The topic is created once the desk account is funded."}
          </li>
          <li>{job.signature ? <>Signed by the desk key <code title={job.signature}>{job.signature.slice(0, 16)}…</code></> : "Unsigned"}</li>
        </ul>
      </aside>
    </>
  );
}
