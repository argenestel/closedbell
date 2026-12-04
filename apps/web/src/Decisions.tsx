import { useEffect } from "react";
import type { Job } from "./api";
import { ACTION, etTime, localTime, sentence } from "./format";
import { Empty, Pill, TokenIcon } from "./ui";

const sizeLabel = (f: number) => (f > 0 && f < 1 ? ` ${Math.round(f * 100)}%` : "");

export function ActivityList({ jobs, onOpen }: { jobs: Job[]; onOpen: (j: Job) => void }) {
  if (jobs.length === 0) {
    return <Empty>No orders yet. Place one on the Trade page or run a demo scenario.</Empty>;
  }
  return (
    <ul className="activity">
      {jobs.map((job) => {
        const d = job.final;
        const a = ACTION[d.chosen.kind];
        return (
          <li key={job.mandate.id}>
            <button className="activity-row" onClick={() => onOpen(job)}>
              <TokenIcon symbol={job.mandate.symbol} size={36} mock />
              <span className="activity-main">
                <span className="activity-title">
                  {sentence(job.mandate.side)} ${job.mandate.notionalUsd} of m{job.mandate.symbol}
                  {d.replay && <span className="tag">Demo</span>}
                </span>
                <span className="activity-why">{sentence(d.rationale)}</span>
              </span>
              <span className="activity-side">
                <Pill tone={a.tone}>{a.label}{sizeLabel(d.chosen.fraction)}</Pill>
                <span className="activity-time">{d.replay ? etTime(d.at) : localTime(d.at)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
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
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Order details">
        <header className="drawer-head">
          <div className="drawer-title">
            <TokenIcon symbol={job.mandate.symbol} size={40} mock />
            <div>
              <h2>{sentence(job.mandate.side)} ${job.mandate.notionalUsd} of m{job.mandate.symbol}</h2>
              <p className="muted small">{d.replay ? `Demo scenario, ${etTime(d.at)}` : localTime(d.at)}</p>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close details">
            <svg viewBox="0 0 20 20" width="16" height="16"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </header>

        <div className={`verdict verdict-${a.tone}`}>
          <div className="verdict-top">
            <span className="verdict-label">Decision</span>
            <Pill tone={a.tone}>{a.label}{sizeLabel(d.chosen.fraction)}</Pill>
          </div>
          <p className="verdict-why">{sentence(d.rationale)}.</p>
        </div>

        <dl className="details">
          <div><dt>Price limit</dt><dd className="num">{(job.mandate.maxPremiumBps / 100).toFixed(2)}% over fair value</dd></div>
          <div><dt>Fair value per token</dt><dd className="num">${d.fairValuePerToken.toFixed(2)}</dd></div>
          <div><dt>Customer</dt><dd>{job.paidBy?.payer ?? job.mandate.customer}</dd></div>
          <div><dt>Decided by</dt><dd>{d.decidedBy === "llm" ? "Claude, within the rules" : "Rule policy"}</dd></div>
          {job.execution && job.execution.status !== "none" && (
            <div><dt>Order sent</dt><dd>{job.execution.status === "sent" ? "Yes" : `Not yet, ${job.execution.reason}`}</dd></div>
          )}
        </dl>

        {job.decisions.length > 1 && (
          <section className="drawer-sec">
            <h3>What happened</h3>
            <ol className="timeline">
              {job.decisions.map((s, i) => (
                <li key={i}>
                  <Pill tone={ACTION[s.chosen.kind].tone}>{ACTION[s.chosen.kind].label}</Pill>
                  <span>{sentence(s.rationale)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="drawer-sec">
          <h3>Options considered</h3>
          <ul className="options">
            {d.considered.map((c, i) => {
              const chosen = c.kind === d.chosen.kind && c.fraction === d.chosen.fraction;
              return (
                <li key={i} className={chosen ? "is-chosen" : c.allowed ? "" : "is-blocked"}>
                  <div className="option-head">
                    <b>{ACTION[c.kind].label}{sizeLabel(c.fraction)}</b>
                    {chosen ? <span className="accent small">Chosen</span> : !c.allowed ? <span className="muted small">Not allowed</span> : null}
                  </div>
                  <p className="small muted">{sentence(c.reason)}</p>
                </li>
              );
            })}
          </ul>
        </section>

        {d.chosen.plan && (
          <section className="drawer-sec">
            <h3>Plan for the rest</h3>
            <p className="small muted">Starts when the {d.chosen.plan.trigger}.</p>
            <ol className="plan">
              {d.chosen.plan.slices.map((s, i) => (
                <li key={i}><b className="num">{Math.round(s.fraction * 100)}%</b><span>{sentence(s.condition)}</span></li>
              ))}
            </ol>
            <p className="small muted">Stops if the {d.chosen.plan.abortIf}{d.chosen.plan.refundUnfilled ? ". Anything unfilled is refunded." : "."}</p>
          </section>
        )}

        <section className="drawer-sec">
          <h3>Proof</h3>
          <ul className="proof">
            <li>
              <span className="muted">Hedera record</span>
              {onChain.length > 0 ? (
                onChain.map((h) => (
                  <a key={h.sequence} href={`https://hashscan.io/${network}/topic/${h.topicId}`} target="_blank" rel="noreferrer">HCS #{h.sequence}</a>
                ))
              ) : (
                <span>Pending desk funding</span>
              )}
            </li>
            <li>
              <span className="muted">Signature</span>
              {job.signature ? <code title={job.signature}>{job.signature.slice(0, 18)}…</code> : <span>None</span>}
            </li>
          </ul>
        </section>
      </aside>
    </>
  );
}
