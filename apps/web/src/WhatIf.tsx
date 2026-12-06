/**
 * "What if it opens at $X?" Drag the opening price and see what this order would make or lose,
 * from the desk's own numbers: the quoted price now, the spread it charges once the exchange is open,
 * and the stock's typical move before the next real print. An estimate, not a forecast.
 */
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { DealerQuote } from "./api";
import { signed } from "./kit";
import { outcome } from "./outcome";

export function useOutcome(q: DealerQuote | null, side: "buy" | "sell") {
  return useMemo(() => outcome(q, side), [q, side]);
}

export function WhatIf({ q, symbol, side, closed }: { q: DealerQuote; symbol: string; side: "buy" | "sell"; closed: boolean }) {
  const m = useOutcome(q, side);
  const [P, setP] = useState<number | null>(null);
  useEffect(() => setP(null), [symbol, side]);
  if (!m) return null;
  const at = P ?? m.F;
  const pnl = m.pnlAt(at);
  const pos = (v: number) => ((v - m.lo) / (m.hi - m.lo)) * 100;
  const mv = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`;
  const when = closed ? "opens" : "moves";

  return (
    <div>
      <p className="text-[15px] text-muted-foreground">If m{symbol} {when} at <b className="text-foreground tabular-nums">${at.toFixed(2)}</b> <span className="tabular-nums">({mv(at / m.F - 1)})</span>, {side === "buy" ? "selling back to the desk would" : "selling now instead of then would"}</p>
      <p className={cn("mt-1 text-[40px] leading-tight font-bold tracking-tight tabular-nums", pnl >= 0 ? "text-up" : "text-down")}>{pnl >= 0 ? "make" : "lose"} {signed(pnl).replace(/^[+−]/, "")}</p>

      <div className="mt-6">
        {/* Typical range and break-even sit on the slider track */}
        <div className="relative flex h-6 items-center">
        {m.hasSd && <div className="absolute top-1/2 h-3 -translate-y-1/2 rounded-full bg-night/20" style={{ left: `${pos(m.F * Math.exp(-m.sd))}%`, width: `${pos(m.F * Math.exp(m.sd)) - pos(m.F * Math.exp(-m.sd))}%` }} />}
        <div className="absolute top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-foreground" style={{ left: `${pos(m.breakEven)}%` }} />
        <input
          type="range"
          className="range relative"
          min={m.lo}
          max={m.hi}
          step={(m.hi - m.lo) / 400}
          value={at}
          onChange={(e) => setP(Number(e.target.value))}
          style={{ ["--fill" as string]: `${pos(at)}%` }}
          aria-label={`Opening price of m${symbol}`}
        />
        </div>
        <div className="relative mt-3 h-10 text-xs text-muted-foreground">
          <span className="absolute -translate-x-1/2 text-center" style={{ left: `${pos(m.breakEven)}%` }}>
            <b className="block text-foreground">Break-even</b>${m.breakEven.toFixed(2)}
          </span>
          <span className="absolute left-0">${m.lo.toFixed(2)}</span>
          <span className="absolute right-0">${m.hi.toFixed(2)}</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {[
          { l: `Opens ${mv(-m.step)}`, v: m.F * Math.exp(-m.step) },
          { l: "Unchanged", v: m.F },
          { l: `Opens ${mv(m.step)}`, v: m.F * Math.exp(m.step) },
        ].map((c) => (
          <button key={c.l} onClick={() => setP(c.v)} className="rounded-full border px-3.5 py-1.5 text-sm font-semibold hover:bg-accent">
            {c.l} <span className={cn("tabular-nums", m.pnlAt(c.v) >= 0 ? "text-up" : "text-down")}>{signed(m.pnlAt(c.v))}</span>
          </button>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        {m.chance != null && <>About <b className="text-foreground">{Math.round(m.chance * 100)}%</b> of the time m{symbol} {side === "buy" ? "opens above" : "opens below"} break-even, judging by its typical {(m.sd * 100).toFixed(1)}% move. </>}
        Uses the desk's {(m.openBps / 100).toFixed(2)}% open-hours spread. An estimate, not a forecast.
      </p>
    </div>
  );
}
