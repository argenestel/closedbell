/**
 * TimeChart: one series over time, inline SVG, themed by CSS tokens.
 *
 * For stock prices the x-axis is piecewise: each trading session keeps its real duration, while
 * every closure (overnight, weekend, and the stretch from the last print to now) gets a fixed,
 * shaded slot labelled with how long the price has been frozen. That stale slot is the whole
 * reason the desk exists, so it is drawn rather than hidden: the last price runs dashed through
 * it and the desk's live bid/ask band sits on top.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PricePoint } from "./api";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const hoursLabel = (ms: number) => {
  const h = ms / 3_600_000;
  return h >= 36 ? `${Math.round(h / 24)}d` : `${Math.round(h)}h`;
};

type Seg = { kind: "session"; t0: number; t1: number; x0: number; x1: number } | { kind: "gap"; t0: number; t1: number; x0: number; x1: number; stale: boolean };

export function TimeChart({
  points,
  height = 220,
  format,
  timeLabel,
  tickLabel,
  gapMs,
  now,
  band,
  maxSessions = 3,
  gapLabel = "closed",
  label,
}: {
  points: PricePoint[];
  height?: number;
  format: (n: number) => string;
  timeLabel: (t: number) => string;
  tickLabel: (t: number) => string;
  gapMs?: number;
  now?: number;
  band?: { lo: number; hi: number };
  maxSessions?: number;
  gapLabel?: string;
  label: string;
}) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hatch = `hatch-${useId().replace(/:/g, "")}`;
  const PAD = { l: 0, r: 64, t: 22, b: 24 };

  const model = useMemo(() => {
    if (points.length < 2 || width < 120) return null;
    // Split into sessions where consecutive prints are further apart than gapMs.
    let sessions: PricePoint[][] = [[points[0]]];
    for (let i = 1; i < points.length; i++) {
      if (gapMs && points[i].t - points[i - 1].t > gapMs) sessions.push([]);
      sessions[sessions.length - 1].push(points[i]);
    }
    sessions = sessions.filter((s) => s.length > 1).slice(-maxSessions);
    const pts = sessions.flat();
    if (pts.length < 2) return null;
    const last = pts[pts.length - 1];
    const tail = gapMs && now && now - last.t > gapMs ? now : null;

    const sessionDur = sessions.map((s) => s[s.length - 1].t - s[0].t);
    const avg = sessionDur.reduce((a, b) => a + b, 0) / sessionDur.length || 1;
    const gapUnit = avg * 0.32;
    const gaps = sessions.length - 1 + (tail ? 1 : 0);
    const total = sessionDur.reduce((a, b) => a + b, 0) + gaps * gapUnit;
    const plotW = width - PAD.l - PAD.r;
    const k = plotW / total;

    const segs: Seg[] = [];
    let x = PAD.l;
    sessions.forEach((s, i) => {
      const w = sessionDur[i] * k;
      segs.push({ kind: "session", t0: s[0].t, t1: s[s.length - 1].t, x0: x, x1: x + w });
      x += w;
      const next = sessions[i + 1];
      if (next) {
        segs.push({ kind: "gap", t0: s[s.length - 1].t, t1: next[0].t, x0: x, x1: x + gapUnit * k, stale: false });
        x += gapUnit * k;
      }
    });
    if (tail) {
      segs.push({ kind: "gap", t0: last.t, t1: tail, x0: x, x1: x + gapUnit * k, stale: true });
      x += gapUnit * k; // the stale slot is part of the plot: the desk band and the frozen price run across it
    }

    // Sessions first: a gap shares its end time with the next session's first print, and that print
    // belongs to the session, not to the gap's left edge.
    const tx = (t: number) => {
      for (const s of segs) {
        if (s.kind === "session" && t >= s.t0 && t <= s.t1) return s.x0 + ((t - s.t0) / Math.max(1, s.t1 - s.t0)) * (s.x1 - s.x0);
      }
      for (const s of segs) if (t >= s.t0 && t <= s.t1) return s.x0;
      return t < segs[0].t0 ? segs[0].x0 : segs[segs.length - 1].x1;
    };

    const vals = pts.map((p) => p.p).concat(band ? [band.lo, band.hi] : []);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const pad = (hi - lo || hi * 0.01) * 0.12;
    lo -= pad;
    hi += pad;
    const plotH = height - PAD.t - PAD.b;
    const ty = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * plotH;

    const xs = pts.map((p) => tx(p.t));
    const ys = pts.map((p) => ty(p.p));
    // One path per session so closures aren't bridged by a fake straight line.
    const paths = sessions.map((s) => s.map((p, i) => `${i ? "L" : "M"}${tx(p.t).toFixed(1)},${ty(p.p).toFixed(1)}`).join(""));
    const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * (i + 0.5)) / 4);
    return { segs, pts, xs, ys, paths, ticks, ty, last, tail, plotRight: x, sessions };
  }, [points, width, height, gapMs, now, band, maxSessions, gapLabel]);

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!model) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    for (let i = 1; i < model.xs.length; i++) if (Math.abs(model.xs[i] - px) < Math.abs(model.xs[best] - px)) best = i;
    setHover(best);
  }

  const lastY = model ? model.ys[model.ys.length - 1] : 0;
  const h = hover != null && model ? { x: model.xs[hover], y: model.ys[hover], p: model.pts[hover] } : null;

  return (
    <div ref={wrap} className="chart" style={{ height }}>
      {model ? (
        <>
          <svg width={width} height={height} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            <defs>
              <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="6" className="chart-hatch" />
              </pattern>
            </defs>
            {model.ticks.map((v) => (
              <g key={v}>
                <line x1={0} x2={model.plotRight} y1={model.ty(v)} y2={model.ty(v)} className="chart-grid" />
                {/* The last-price tag owns the axis where it sits. */}
                {Math.abs(model.ty(v) - lastY) > 14 && <text x={width - 4} y={model.ty(v) + 4} textAnchor="end" className="chart-axis">{format(v)}</text>}
              </g>
            ))}
            {model.segs.map((s, i) =>
              s.kind === "gap" ? (
                <g key={i}>
                  <rect x={s.x0} y={PAD.t} width={s.x1 - s.x0} height={height - PAD.t - PAD.b} className={s.stale ? "chart-stale" : "chart-closed"} fill={s.stale ? undefined : `url(#${hatch})`} />
                  <text x={(s.x0 + s.x1) / 2} y={PAD.t - 8} textAnchor="middle" className="chart-axis">{s.stale ? `${hoursLabel(s.t1 - s.t0)} stale` : `${gapLabel} ${hoursLabel(s.t1 - s.t0)}`}</text>
                </g>
              ) : (
                <text key={i} x={s.x0 + 2} y={height - 8} className="chart-axis">{tickLabel(s.t0)}</text>
              ),
            )}
            {model.tail && (
              <line x1={model.xs[model.xs.length - 1]} x2={model.plotRight} y1={model.ys[model.ys.length - 1]} y2={model.ys[model.ys.length - 1]} className="chart-stale-line" />
            )}
            {band && (() => {
              const x0 = model.tail ? model.xs[model.xs.length - 1] : Math.max(0, model.plotRight - 28);
              return (
                <g>
                  <rect x={x0} y={model.ty(band.hi)} width={model.plotRight - x0} height={Math.max(2, model.ty(band.lo) - model.ty(band.hi))} className="chart-band" />
                  <line x1={x0} x2={model.plotRight} y1={model.ty(band.hi)} y2={model.ty(band.hi)} className="chart-band-edge" />
                  <line x1={x0} x2={model.plotRight} y1={model.ty(band.lo)} y2={model.ty(band.lo)} className="chart-band-edge" />
                </g>
              );
            })()}
            {model.paths.map((d, i) => <path key={i} d={d} className="chart-line" />)}
            <circle cx={model.xs[model.xs.length - 1]} cy={lastY} r={3.5} className="chart-last-dot" />
            {h && (
              <g>
                <line x1={h.x} x2={h.x} y1={PAD.t} y2={height - PAD.b} className="chart-cross" />
                <circle cx={h.x} cy={h.y} r={4} className="chart-dot" />
              </g>
            )}
          </svg>
          {h && (
            <div className="chart-tip" style={{ left: Math.min(Math.max(h.x, 70), width - 140), top: 0 }}>
              <b className="num">{format(h.p.p)}</b>
              <span>{timeLabel(h.p.t)}</span>
            </div>
          )}
          <div className="chart-last num" style={{ top: lastY - 10, width: PAD.r - 6 }}>{format(model.last.p)}</div>
          {band && !h && (
            <div className="chart-band-label" style={{ top: model.ty(band.lo) + 26 > height - PAD.b ? Math.max(PAD.t, model.ty(band.hi) - 24) : model.ty(band.lo) + 6 }}>
              desk {format(band.lo)} / {format(band.hi)}
            </div>
          )}
        </>
      ) : (
        <div className="chart-empty">{points.length < 2 ? "Price history is loading." : ""}</div>
      )}
    </div>
  );
}
