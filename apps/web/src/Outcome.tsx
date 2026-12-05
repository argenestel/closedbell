/**
 * Profit or loss against the price the stock opens at, from the desk's own numbers: the quoted price
 * now, the spread it charges once the exchange is open, and the stock's typical move before the
 * next real print (the volatility model the spread is built from). An estimate, not a forecast.
 */
import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import type { DealerQuote } from "./api";
import { Pnl, Row, signed } from "./kit";

// Standard normal CDF (Abramowitz-Stegun 7.1.26).
function phi(x: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

const cfg = { pnl: { label: "Profit or loss", color: "var(--chart-1)" } } satisfies ChartConfig;

export function useOutcome(q: DealerQuote | null, side: "buy" | "sell") {
  return useMemo(() => {
    if (!q?.ok || !q.fairValue || !q.tokens || q.bid == null || q.ask == null || !q.notionalUsd) return null;
    const F = q.fairValue, T = q.tokens, N = q.notionalUsd;
    const h = (q.outlook?.openHalfSpreadBps ?? 15) / 10_000;
    const sd = (q.outlook?.moveSdPct ?? 0) / 100;
    const hasSd = sd >= 0.0005;
    // Buying: sell back to the desk at the open at P·(1−h). Selling: compared with selling at the open instead.
    const pnlAt = (P: number) => (side === "buy" ? T * P * (1 - h) - N : N - T * P * (1 - h));
    const breakEven = side === "buy" ? q.ask / (1 - h) : q.bid / (1 - h);
    const z = hasSd ? Math.log(breakEven / F) / sd : null;
    const chance = z == null ? null : side === "buy" ? 1 - phi(z) : phi(z);
    const step = hasSd ? sd : 0.02;
    const span = Math.max(2.4 * step, Math.abs(Math.log(breakEven / F)) * 1.6);
    const lo = F * Math.exp(-span), hi = F * Math.exp(span);
    const data = Array.from({ length: 41 }, (_, i) => { const P = lo + ((hi - lo) * i) / 40; return { P, pnl: pnlAt(P) }; });
    const yMax = Math.max(...data.map((d) => Math.abs(d.pnl)));
    return { F, sd, hasSd, step, breakEven, chance, data, lo, hi, yMax, openBps: h * 10_000, moveNeeded: breakEven / F - 1, flat: pnlAt(F), down: pnlAt(F * Math.exp(-step)), up: pnlAt(F * Math.exp(step)) };
  }, [q, side]);
}

export function Outcome({ q, symbol, side, closed }: { q: DealerQuote; symbol: string; side: "buy" | "sell"; closed: boolean }) {
  const m = useOutcome(q, side);
  if (!m) return null;
  const when = closed ? "opens" : "trades";
  const top = Math.max(...m.data.map((d) => d.pnl)), bottom = Math.min(...m.data.map((d) => d.pnl));
  const zeroAt = top <= 0 ? 0 : bottom >= 0 ? 1 : top / (top - bottom);
  const fmtP = (v: number) => `$${v.toFixed(v >= 1000 ? 0 : 2)}`;
  const mv = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_250px]">
      <ChartContainer config={cfg} className="aspect-auto h-44 w-full">
        <AreaChart data={m.data} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="pnl-stroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset={zeroAt} stopColor="var(--up)" />
              <stop offset={zeroAt} stopColor="var(--down)" />
            </linearGradient>
            <linearGradient id="pnl-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset={zeroAt} stopColor="var(--up)" stopOpacity={0.12} />
              <stop offset={zeroAt} stopColor="var(--down)" stopOpacity={0.12} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          {m.hasSd && <ReferenceArea x1={m.F * Math.exp(-m.sd)} x2={m.F * Math.exp(m.sd)} fill="var(--moon)" fillOpacity={0.08} strokeOpacity={0} ifOverflow="hidden" />}
          <XAxis dataKey="P" type="number" domain={[m.lo, m.hi]} tickFormatter={fmtP} tickLine={false} axisLine={false} tickMargin={6} tickCount={5} fontSize={11} />
          <YAxis domain={[-m.yMax * 1.1, m.yMax * 1.1]} ticks={[-m.yMax, 0, m.yMax]} tickFormatter={(v: number) => signed(v, Math.abs(v) < 10 ? 2 : 0)} tickLine={false} axisLine={false} width={52} fontSize={11} />
          <ReferenceLine y={0} stroke="var(--line-strong)" />
          <ReferenceLine x={m.F} stroke="var(--text-3)" strokeDasharray="2 3" label={{ value: "now", position: "insideBottomRight", fill: "var(--text-3)", fontSize: 10 }} />
          <ReferenceLine x={m.breakEven} stroke="var(--primary)" strokeDasharray="3 3" label={{ value: "break-even", position: "insideTopRight", fill: "var(--brass-text)", fontSize: 10 }} />
          <ChartTooltip
            cursor={{ stroke: "var(--text-3)", strokeDasharray: "2 2" }}
            content={({ active, payload }) => {
              const d = active && (payload?.[0]?.payload as { P: number; pnl: number } | undefined);
              if (!d) return null;
              return (
                <div className="rounded-[4px] border bg-popover px-2.5 py-1.5 text-[11px]">
                  <div className="text-muted-foreground">m{symbol} {when} at {fmtP(d.P)}</div>
                  <div className={cn("text-[13px] font-semibold tabular-nums", d.pnl >= 0 ? "text-up" : "text-down")}>{signed(d.pnl)}</div>
                </div>
              );
            }}
          />
          <Area dataKey="pnl" type="linear" stroke="url(#pnl-stroke)" strokeWidth={1.5} fill="url(#pnl-fill)" isAnimationActive={false} />
        </AreaChart>
      </ChartContainer>
      <div className="flex flex-col text-[12px]">
        <Row k={side === "buy" ? "Break-even" : "Waiting wins above"}><span className="text-brass">{fmtP(m.breakEven)}</span> <span className="text-muted-foreground">{mv(m.moveNeeded)}</span></Row>
        {m.chance != null && <Row k={side === "buy" ? "Chance it gets there" : "Chance selling now wins"}>{Math.round(m.chance * 100)}%</Row>}
        {m.hasSd && <Row k="Typical move by then">±{(m.sd * 100).toFixed(1)}%</Row>}
        <div className="mt-1.5 border-t pt-1.5" />
        <Row k={`If it ${when} ${mv(-m.step)}`}><Pnl value={m.down} /></Row>
        <Row k={`If it ${when} unchanged`}><Pnl value={m.flat} /></Row>
        <Row k={`If it ${when} ${mv(m.step)}`}><Pnl value={m.up} /></Row>
        <p className="mt-auto pt-2 text-[11px] text-muted-foreground">
          {side === "buy" ? "Selling back to the desk" : "Against selling to the desk"} {closed ? "at the open" : "later"}, at its {(m.openBps / 100).toFixed(2)}% open-hours spread. An estimate, not a forecast.
        </p>
      </div>
    </div>
  );
}
