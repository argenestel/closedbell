import { cn } from "@/lib/utils";
import { api, type OpenGrade, type ReportCard as Card } from "./api";
import { etTime, localDateTime } from "./format";
import { Empty, ExtLink, money, Stats } from "./kit";
import { hashscanTx } from "./Oracle";
import { useLive } from "./useLive";

const STANCE_WORD = { flat: "Hold none", light: "Hold half", normal: "Normal", heavy: "Hold more" } as const;
const RISK_WORD = { none: "No concern", low: "Low risk", elevated: "Elevated risk", high: "High risk" } as const;
const pct = (x: number, d = 2) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}%`;
const share = (held: number, normal: number) => (normal > 0 ? `${Math.round((held / normal) * 100)}% of normal` : "—");

/** Where the open landed against the half-spread (the tick) and two bands (the end of the bar). */
function GapBar({ g }: { g: OpenGrade }) {
  const scale = Math.max(2 * g.bandPct, g.halfSpreadPct ?? 0, Math.abs(g.gapPct)) * 1.1 || 1;
  const at = 50 + (g.gapPct / scale) * 50;
  const spread = g.halfSpreadPct != null ? (g.halfSpreadPct / scale) * 50 : null;
  return (
    <div className="relative h-5 w-full" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
      <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-night opacity-20" style={{ left: `${50 - (2 * g.bandPct / scale) * 50}%`, width: `${(2 * g.bandPct / scale) * 100}%` }} />
      {spread != null && <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-night opacity-50" style={{ left: `${50 - spread}%`, width: `${2 * spread}%` }} />}
      <div className="absolute top-0 left-1/2 h-5 w-px bg-muted-foreground/50" />
      <div className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background", g.gapPct >= 0 ? "bg-up" : "bg-down")} style={{ left: `${at}%` }} />
    </div>
  );
}

function Graded({ card, network }: { card: Card["cards"][number]; network: string }) {
  const s = card.summary;
  return (
    <div className="mt-2">
      <Stats cols={4} items={[
        { k: "Spread covered the gap", v: `${s.spreadCovered} of ${s.spreadQuoted}` },
        { k: "Opened within two bands", v: `${s.withinTwoBands} of ${s.stocks}` },
        { k: "Holding choices vs normal", v: <span className={s.holdingEffectUsd >= 0 ? "text-up" : "text-down"}>{s.holdingEffectUsd >= 0 ? "+" : "−"}{money(Math.abs(s.holdingEffectUsd))}</span> },
        { k: "Analyst", v: `${s.analystCalled} called, ${s.analystMissed} missed` },
      ]} />
      <ul className="mt-2 divide-y">
        {card.grades.map((g) => (
          <li key={g.symbol} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[13rem_1fr_11rem]">
            <span>
              <span className="block font-semibold">m{g.symbol} <span className={g.gapPct >= 0 ? "text-up" : "text-down"}>{pct(g.gapPct)}</span></span>
              <span className="block text-sm text-muted-foreground">${g.closePrice.toFixed(2)} to ${g.openPrice.toFixed(2)}, {g.bands.toFixed(1)} bands</span>
            </span>
            <span className="order-last col-span-2 sm:order-none sm:col-span-1"><GapBar g={g} /></span>
            <span className="text-right text-sm">
              <span className="block font-semibold">{STANCE_WORD[g.stance]}: {g.holdingEffectUsd === 0 ? "no effect" : <span className={g.holdingEffectUsd > 0 ? "text-up" : "text-down"}>{g.holdingEffectUsd > 0 ? "saved" : "cost"} {money(Math.abs(g.holdingEffectUsd))}</span>}</span>
              <span className="block text-muted-foreground">{g.spreadCovered == null ? "no quote" : g.spreadCovered ? "spread covered it" : "past the spread"}, analyst {g.analystCall}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted-foreground">
        Dot: where it opened. Dark band: the after-hours half-spread. Light band: two bands of expected drift. Saved or cost compares what the vault held with a normal holding.
        {card.hcsTxId && <> <ExtLink href={hashscanTx(network, card.hcsTxId)}>Published to HCS</ExtLink></>}
      </p>
    </div>
  );
}

/** Position agent tab: what the desk carries into the next open, then how each open graded it. */
export function ReportCardSection({ network }: { network: string }) {
  const rc = useLive(api.reportCard, 60_000).data;
  if (!rc) return null;
  const last = rc.cards[0];
  return (
    <>
      {rc.carrying.length > 0 && (
        <>
          <p className="mt-8 border-b pb-2 text-sm font-bold text-muted-foreground">Carrying into the open, {etTime(rc.carrying[0].forOpen)}</p>
          <p className="py-3 text-sm text-muted-foreground">When the exchange opens, the desk grades each of these against the opening price: whether the spread covered the gap, how many bands it moved, what holding more or less than normal made or saved, and whether the analyst’s rating fit the move. The position agent reads the result before its next decision.</p>
          <ul className="divide-y">
            {rc.carrying.map((c) => (
              <li key={c.symbol} className="flex items-start justify-between gap-6 py-3">
                <span>
                  <span className="block font-semibold">m{c.symbol} at ${c.closePrice.toFixed(2)}</span>
                  <span className="block text-sm text-muted-foreground">{RISK_WORD[c.analystRisk]}, band ±{(c.bandBps / 100).toFixed(2)}%{c.halfSpreadBps != null ? `, spread ±${(c.halfSpreadBps / 100).toFixed(2)}%` : ""}</span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className="block font-semibold">{STANCE_WORD[c.stance]}</span>
                  <span className="block text-muted-foreground">holds {share(c.heldTokens, c.normalTokens)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-8 border-b pb-2 text-sm font-bold text-muted-foreground">{last ? `Report card, open of ${localDateTime(last.open)}` : "Report card"}</p>
      {last ? <Graded card={last} network={network} /> : <Empty>The first report card comes a few minutes after the next open.</Empty>}
    </>
  );
}
