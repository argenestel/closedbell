import { useState } from "react";
import type { Job } from "./api";
import { ACTION_LABEL, clockTime, etShort } from "./format";

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function Premium({ bps }: { bps: number | null }) {
  if (bps == null) return null;
  const sign = bps > 0 ? "+" : "";
  return <span className="tape-prem">{sign}{bps} bps vs fair</span>;
}

export function Tape({ jobs, network, highlight }: { jobs: Job[]; network: string; highlight: string | null }) {
  const [open, setOpen] = useState<string | null>(null);

  if (jobs.length === 0) {
    return (
      <p className="empty">
        No decisions yet. Run one of the scenarios, or pay the desk to assess a real mandate.
      </p>
    );
  }

  return (
    <ol className="tape">
      {jobs.map((job) => {
        const d = job.final;
        const id = job.mandate.id;
        const expanded = open === id;
        const steps = job.decisions;
        return (
          <li key={id} className={`tape-row act-${d.chosen.kind}${highlight === id ? " fresh" : ""}`}>
            <button className="tape-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : id)}>
              <time dateTime={d.at}>
                {d.replay ? (<>{etShort(d.at)}<small>Replay</small></>) : clockTime(d.at)}
              </time>
              <span className="tape-sym">{job.mandate.symbol}</span>
              <span className="tape-act">
                {ACTION_LABEL[d.chosen.kind]}
                {d.chosen.fraction > 0 && d.chosen.fraction < 1 && ` ${Math.round(d.chosen.fraction * 100)}%`}
              </span>
              <span className="tape-why">{sentence(d.rationale)}</span>
            </button>
            {expanded && (
              <div className="tape-detail">
                <dl className="tape-facts">
                  <div><dt>Mandate</dt><dd>{job.mandate.side} ${job.mandate.notionalUsd} of {job.mandate.symbol}, cap {job.mandate.maxPremiumBps} bps</dd></div>
                  <div><dt>Customer</dt><dd>{job.paidBy?.payer ?? job.mandate.customer}</dd></div>
                  <div><dt>Fair value per token</dt><dd>${d.fairValuePerToken.toFixed(2)}</dd></div>
                  <div><dt>Decided by</dt><dd>{d.decidedBy === "llm" ? "Claude, within the rails" : "Rule policy"}</dd></div>
                  {d.replay && <div><dt>Data</dt><dd>Staged replay: {d.replay}</dd></div>}
                </dl>

                {steps.length > 1 && (
                  <p className="tape-steps">
                    {sentence(steps.map((s) => ACTION_LABEL[s.chosen.kind].toLowerCase()).join(", then "))}.
                  </p>
                )}

                <h4>What the desk considered</h4>
                <ul className="considered">
                  {d.considered.map((c, i) => (
                    <li key={i} className={c === d.chosen || (c.kind === d.chosen.kind && c.fraction === d.chosen.fraction) ? "chosen" : c.allowed ? "" : "blocked"}>
                      <span className="c-kind">{ACTION_LABEL[c.kind]}</span>
                      <span className="c-reason">{sentence(c.reason)}</span>
                      <Premium bps={c.premiumBps} />
                    </li>
                  ))}
                </ul>

                {d.chosen.plan && (
                  <>
                    <h4>Plan for the rest</h4>
                    <p className="plan-trigger">Starts when the {d.chosen.plan.trigger}.</p>
                    <ol className="plan">
                      {d.chosen.plan.slices.map((s, i) => (
                        <li key={i}><b>{Math.round(s.fraction * 100)}%</b> {s.condition}</li>
                      ))}
                    </ol>
                    <p className="plan-abort">Stops if the {d.chosen.plan.abortIf}{d.chosen.plan.refundUnfilled ? "; unfilled notional is refunded." : "."}</p>
                  </>
                )}

                <p className="tape-proof">
                  {job.hcs.some((h) => !h.offline) ? (
                    job.hcs.filter((h) => !h.offline).map((h) => (
                      <a key={h.sequence} href={`https://hashscan.io/${network}/topic/${h.topicId}`} target="_blank" rel="noreferrer">
                        HCS message #{h.sequence}
                      </a>
                    ))
                  ) : (
                    <span>Not on HCS yet: the desk topic is created once the account is funded.</span>
                  )}
                  {job.signature && <span className="sig" title={job.signature}>Signed by the desk key</span>}
                </p>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
