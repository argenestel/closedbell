/**
 * "What if it opens at $X?" Drag the opening price and see what this order would make or lose,
 * from the desk's own numbers: the quoted price now, the spread it charges once the exchange is open,
 * and the stock's typical move before the next real print. An estimate, not a forecast.
 */
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { DealerQuote } from "./api";
import { signed } from "./kit";

function phi(x: number) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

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
    const span = Math.max(2.5 * step, Math.abs(Math.log(breakEven / F)) * 1.5);
    return { F, sd, hasSd, step, breakEven, chance, pnlAt, lo: F * Math.exp(-span), hi: F * Math.exp(span), openBps: h * 10_000, moveNeeded: breakEven / F - 1 };
  }, [q, side]);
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
