import { cn } from "@/lib/utils";
import { api, type AnalystView, type RiskLevel } from "./api";
import { localDateTime } from "./format";
import { Empty, RowsSkeleton } from "./kit";
import { useLive } from "./useLive";

const RISK: Record<RiskLevel, { word: string; c: string }> = {
  none: { word: "No concern", c: "text-muted-foreground" },
  low: { word: "Low", c: "text-foreground" },
  elevated: { word: "Elevated", c: "text-warn" },
  high: { word: "High", c: "text-down" },
};

const RANK: Record<RiskLevel, number> = { none: 0, low: 1, elevated: 2, high: 3 };

/** How many models back the panel's rating: for a concern, those at that level or above. */
function backing(v: AnalystView) {
  const votes = v.votes ?? [];
  if (!votes.length) return "";
  if (v.risk === "none") return `${votes.filter((x) => x.risk === "none").length} of ${votes.length} models agree, `;
  return `${votes.filter((x) => RANK[x.risk] >= RANK[v.risk]).length} of ${votes.length} models at ${RISK[v.risk].word.toLowerCase()} or above, `;
}

const secs = (ms: number) => `${Math.max(1, Math.round(ms / 1000))} s`;

function effect(v: AnalystView) {
  if (v.pause) return "trading paused";
  if (v.extraBps > 0) return `+${(v.extraBps / 100).toFixed(2)}% on the spread`;
  return "no change to the price";
}

function StockRow({ v }: { v: AnalystView }) {
  const votes = v.votes ?? [];
  const author = votes.find((x) => x.model === v.model)?.label;
  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-6">
        <span>
          <span className="block font-semibold">m{v.symbol}</span>
          <span className="block text-sm text-muted-foreground">{v.reason.replace(/\.$/, "")}{author ? ` (${author})` : ""}</span>
        </span>
        <span className="shrink-0 text-right text-sm">
          <span className={cn("block font-bold", RISK[v.risk].c)}>{RISK[v.risk].word}</span>
          <span className="block text-muted-foreground">{backing(v)}{effect(v)}</span>
        </span>
      </div>
      {votes.length > 0 && (
        <>
          <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label={`Each model's rating for m${v.symbol}`}>
            {votes.map((x) => (
              <li key={x.model} className="rounded-full border px-2.5 py-0.5 text-xs">
                {x.label} <span className={cn("font-bold", RISK[x.risk].c)}>{RISK[x.risk].word}</span>
              </li>
            ))}
          </ul>
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">What each model said</summary>
            <ul className="mt-1.5 space-y-1.5">
              {votes.map((x) => (
                <li key={x.model}>
                  <span className="font-semibold">{x.label}</span> <span className={RISK[x.risk].c}>{RISK[x.risk].word.toLowerCase()}{x.extraBps > 0 ? `, +${(x.extraBps / 100).toFixed(2)}%` : ""}{x.pause ? ", pause" : ""}</span>
                  <span className="block text-muted-foreground">{x.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </li>
  );
}

export function AiPanelTab() {
  const a = useLive(api.analyst, 60_000).data;
  if (!a) return <RowsSkeleton rows={6} />;
  if (!a.configured) return <Empty>No model keys are set, so the desk prices on the quote model alone.</Empty>;
  const members = a.panel ?? [];
  const run = a.lastRun;
  return (
    <div className="pt-2">
      <p className="border-b py-3.5 text-sm text-muted-foreground">
        Every {a.intervalMin} minutes {members.length > 1 ? `${members.length} models read` : "the model reads"} the same earnings dates and headlines and rate{members.length > 1 ? "" : "s"} each stock’s risk at the next open.
        {members.length > 1 && " The desk acts on the highest rating at least half of them back, so no single model can widen or pause a price on its own."}
      </p>

      {members.length > 0 && (
        <ul className="flex flex-wrap gap-x-6 gap-y-2 border-b py-3.5 text-sm">
          {members.map((m) => {
            const r = run?.panel?.find((p) => p.model === m.model);
            return (
              <li key={m.model}>
                <span className="block font-semibold">{m.label}</span>
                <span className={cn("block", r && !r.ok ? "text-down" : "text-muted-foreground")}>
                  {!r ? m.provider : r.ok ? `answered in ${secs(r.latencyMs)}` : /401|api-key|unauthor/i.test(r.error ?? "") ? "key refused" : "no answer"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {run && <p className="pt-3 text-sm text-muted-foreground">Last run {localDateTime(run.at)}{run.ok ? "" : `, failed: ${run.error}`}.</p>}

      <ul className="divide-y">
        {a.views.map((v) => <StockRow key={v.symbol} v={v} />)}
      </ul>
    </div>
  );
}
