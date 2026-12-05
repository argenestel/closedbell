/**
 * "Will this make or lose me money?" for one quote. Plots profit or loss against the price the stock
 * opens at, using the desk's own numbers: the quoted price now, the spread it charges once the
 * exchange is open, and the stock's typical move before the next real print (the same volatility
 * model the spread is built from). An estimate, not a forecast; the card says so in one line.
 */
import { Info, Scale, TrendingDown, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { DealerQuote } from "./api";
import { signed, SPRING } from "./kit";

// Standard normal CDF (Abramowitz-Stegun 7.1.26), plenty for a displayed percentage.
function phi(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

const cfg = { pnl: { label: "Profit or loss", color: "var(--chart-1)" } } satisfies ChartConfig;

export function Outcome({ q, symbol, side, closed }: { q: DealerQuote; symbol: string; side: "buy" | "sell"; closed: boolean }) {
  const m = useMemo(() => {
    if (!q.ok || !q.fairValue || !q.tokens || q.bid == null || q.ask == null || !q.notionalUsd) return null;
    const F = q.fairValue;
    const T = q.tokens;
    const h = (q.outlook?.openHalfSpreadBps ?? 15) / 10_000;
    const sd = (q.outlook?.moveSdPct ?? 0) / 100;
    const hasSd = sd >= 0.0005;
    // Buying: sell back to the desk at the open at P·(1−h). Selling: compared with selling at the open instead.
    const pnlAt = (P: number) => (side === "buy" ? T * P * (1 - h) - q.notionalUsd! : q.notionalUsd! - T * P * (1 - h));
    const breakEven = side === "buy" ? q.ask / (1 - h) : q.bid / (1 - h);
    const z = hasSd ? Math.log(breakEven / F) / sd : null;
    const chance = z == null ? null : side === "buy" ? 1 - phi(z) : phi(z);
    const span = hasSd ? Math.max(2.4 * sd, Math.abs(Math.log(breakEven / F)) * 1.6) : Math.max(0.02, Math.abs(Math.log(breakEven / F)) * 2.5);
    const lo = F * Math.exp(-span);
    const hi = F * Math.exp(span);
    const data = Array.from({ length: 41 }, (_, i) => {
      const P = lo + ((hi - lo) * i) / 40;
      return { P, pnl: pnlAt(P) };
    });
    const yMax = Math.max(...data.map((d) => Math.abs(d.pnl)));
    return {
      F, sd, hasSd, breakEven, chance, data, lo, hi, yMax,
      moveNeeded: breakEven / F - 1,
      flat: pnlAt(F),
      down: hasSd ? pnlAt(F * Math.exp(-sd)) : pnlAt(F * 0.98),
      up: hasSd ? pnlAt(F * Math.exp(sd)) : pnlAt(F * 1.02),
      step: hasSd ? sd : 0.02,
    };
  }, [q, side]);

  if (!m) return null;
  const when = closed ? "opens" : "trades";
  // Where zero sits inside the plotted range, for the green-above / red-below fill.
  const top = Math.max(...m.data.map((d) => d.pnl));
  const bottom = Math.min(...m.data.map((d) => d.pnl));
  const zeroAt = top <= 0 ? 0 : bottom >= 0 ? 1 : top / (top - bottom);
  const fmtP = (v: number) => `$${v.toFixed(v >= 1000 ? 0 : 2)}`;
  const scenarios = [
    { key: "down", label: m.hasSd ? `Falls ${(m.step * 100).toFixed(1)}%` : "Falls 2%", v: m.down, icon: TrendingDown },
    { key: "flat", label: "Unchanged", v: m.flat, icon: Scale },
    { key: "up", label: m.hasSd ? `Rises ${(m.step * 100).toFixed(1)}%` : "Rises 2%", v: m.up, icon: TrendingUp },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-md text-[15px] font-semibold leading-snug">
          {side === "buy" ? (
            <>You profit if m{symbol} {when} above <span className="text-brass">{fmtP(m.breakEven)}</span> <span className="text-muted-foreground">({m.moveNeeded >= 0 ? "+" : "−"}{Math.abs(m.moveNeeded * 100).toFixed(2)}%)</span></>
          ) : (
            <>Selling now beats waiting if m{symbol} {when} below <span className="text-brass">{fmtP(m.breakEven)}</span> <span className="text-muted-foreground">({m.moveNeeded >= 0 ? "+" : "−"}{Math.abs(m.moveNeeded * 100).toFixed(2)}%)</span></>
          )}
        </p>
        {m.chance != null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex min-w-36 flex-col gap-1.5 rounded-xl bg-muted px-3 py-2">
                <span className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">Chance, from typical moves <Info className="size-3" /></span>
                <div className="flex items-center gap-2">
                  <span className={cn("text-lg font-extrabold tabular-nums", m.chance >= 0.5 ? "text-up" : "text-foreground")}>{Math.round(m.chance * 100)}%</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-background">
                    <motion.span className={cn("block h-full rounded-full", m.chance >= 0.5 ? "bg-up" : "bg-primary")} initial={{ width: 0 }} animate={{ width: `${Math.max(3, m.chance * 100)}%` }} transition={SPRING.soft} />
                  </span>
                </div>
              </div>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              m{symbol} typically moves {(m.sd * 100).toFixed(1)}% before the next real price (1 standard deviation, from two years of history). This is a rough guide, not a prediction.
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      <ChartContainer config={cfg} className="aspect-auto h-52 w-full">
        <AreaChart data={m.data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="pnl-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor="var(--up)" stopOpacity={0.35} />
              <stop offset={zeroAt} stopColor="var(--up)" stopOpacity={0.04} />
              <stop offset={zeroAt} stopColor="var(--down)" stopOpacity={0.04} />
              <stop offset={1} stopColor="var(--down)" stopOpacity={0.35} />
            </linearGradient>
            <linearGradient id="pnl-stroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset={zeroAt} stopColor="var(--up)" />
              <stop offset={zeroAt} stopColor="var(--down)" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          {m.hasSd && <ReferenceArea x1={m.F * Math.exp(-m.sd)} x2={m.F * Math.exp(m.sd)} fill="var(--moon)" fillOpacity={0.08} strokeOpacity={0} ifOverflow="hidden" label={{ value: "typical range", position: "insideTop", fill: "var(--moon)", fontSize: 11, fontWeight: 600 }} />}
          <XAxis dataKey="P" type="number" domain={[m.lo, m.hi]} tickFormatter={fmtP} tickLine={false} axisLine={false} tickMargin={8} tickCount={5} fontSize={11} />
          <YAxis domain={[-m.yMax * 1.1, m.yMax * 1.1]} ticks={[-m.yMax, -m.yMax / 2, 0, m.yMax / 2, m.yMax]} tickFormatter={(v: number) => signed(v, Math.abs(v) < 10 ? 2 : 0)} tickLine={false} axisLine={false} width={58} fontSize={11} />
          <ReferenceLine y={0} stroke="var(--line-strong)" />
          <ReferenceLine x={m.F} stroke="var(--text-3)" strokeDasharray="2 3" label={{ value: "now", position: "insideBottomRight", fill: "var(--text-3)", fontSize: 11 }} />
          <ReferenceLine x={m.breakEven} stroke="var(--primary)" strokeWidth={1.5} strokeDasharray="4 3" label={{ value: "break-even", position: "insideTopRight", fill: "var(--brass-text)", fontSize: 11, fontWeight: 700 }} />
          <ChartTooltip
            cursor={{ stroke: "var(--text-3)", strokeDasharray: "2 2" }}
            content={({ active, payload }) => {
              const d = active && payload?.[0]?.payload as { P: number; pnl: number } | undefined;
              if (!d) return null;
              return (
                <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl">
                  <div className="text-muted-foreground">If m{symbol} {when} at <b className="text-foreground">{fmtP(d.P)}</b></div>
                  <div className={cn("mt-0.5 text-sm font-bold tabular-nums", d.pnl >= 0 ? "text-up" : "text-down")}>{signed(d.pnl)} {side === "sell" ? "vs waiting" : ""}</div>
                </div>
              );
            }}
          />
          <Area dataKey="pnl" type="linear" stroke="url(#pnl-stroke)" strokeWidth={2.5} fill="url(#pnl-fill)" animationDuration={700} />
        </AreaChart>
      </ChartContainer>

      <div className="grid grid-cols-3 gap-2">
        {scenarios.map((s) => (
          <motion.div key={s.key} layout className={cn("rounded-xl border px-3 py-2.5", s.v >= 0 ? "border-up/25 bg-up/8" : "border-down/25 bg-down/8")}>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground"><s.icon className="size-3.5" />{s.label}</div>
            <div className={cn("mt-0.5 text-base font-extrabold tabular-nums", s.v >= 0 ? "text-up" : "text-down")}>{signed(s.v)}</div>
          </motion.div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {side === "buy" ? "If you sell back to the desk" : "Compared with selling to the desk"} once the exchange {closed ? "opens" : "has moved"}, at its open-hours spread of {((q.outlook?.openHalfSpreadBps ?? 15) / 100).toFixed(2)}%. Estimate, not a forecast.
      </p>
    </div>
  );
}
