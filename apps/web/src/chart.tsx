/**
 * One clean line, no axes or grid. Points are spaced by index so closed hours don't stretch the line;
 * a time gap longer than `gapMs` breaks it. Hovering scrubs: the page shows the hovered price instead
 * of the last one. After the last real print, a dotted line holds the price to the right edge.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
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

export function LineChart({ points, height = 260, reference, gapMs = 2 * 3_600_000, held = true, onHover, timeLabel, label }: {
  points: PricePoint[];
  height?: number;
  /** Dashed horizontal line, e.g. the previous close. */
  reference?: number | null;
  gapMs?: number;
  /** Extend a dotted line from the last point to the right edge (the price the desk holds while closed). */
  held?: boolean;
  onHover?: (p: PricePoint | null) => void;
  timeLabel?: (t: number) => string;
  label: string;
}) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = 8;
  const heldW = held ? Math.min(80, width * 0.12) : 0;

  const geo = useMemo(() => {
    if (points.length < 2 || width < 10) return null;
    const vals = points.map((p) => p.p).concat(reference != null ? [reference] : []);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const span = hi - lo || hi * 0.01 || 1;
    const usable = width - heldW;
    // Index spacing, with a little extra room at each gap so a break reads as a break.
    const GAP = 10;
    const gaps = points.reduce((n, p, i) => n + (i > 0 && p.t - points[i - 1]!.t > gapMs ? 1 : 0), 0);
    const step = (usable - gaps * GAP) / (points.length - 1);
    let x = 0;
    const xs = points.map((p, i) => {
      if (i > 0) x += step + (p.t - points[i - 1]!.t > gapMs ? GAP : 0);
      return x;
    });
    const y = (v: number) => pad + (1 - (v - lo) / span) * (height - pad * 2);
    let d = "";
    points.forEach((p, i) => {
      const brk = i === 0 || p.t - points[i - 1]!.t > gapMs;
      d += `${brk ? "M" : "L"}${xs[i]!.toFixed(1)},${y(p.p).toFixed(1)}`;
    });
    return { xs, y, d, last: { x: xs[xs.length - 1]!, y: y(points[points.length - 1]!.p) } };
  }, [points, width, height, reference, gapMs, heldW]);

  const pick = (clientX: number) => {
    if (!geo || !wrap.current) return;
    const rx = clientX - wrap.current.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < geo.xs.length; i++) if (Math.abs(geo.xs[i]! - rx) < Math.abs(geo.xs[best]! - rx)) best = i;
    setHover(best);
    onHover?.(points[best]!);
  };
  const leave = () => { setHover(null); onHover?.(null); };
  const hp = hover != null && geo ? { x: geo.xs[hover]!, y: geo.y(points[hover]!.p), t: points[hover]!.t } : null;

  return (
    <div ref={wrap} className="relative w-full select-none" style={{ height }} onPointerMove={(e) => pick(e.clientX)} onPointerLeave={leave} role="img" aria-label={label}>
      {geo ? (
        <svg width={width} height={height} className="block overflow-visible">
          {reference != null && <line x1={0} x2={width} y1={geo.y(reference)} y2={geo.y(reference)} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeDasharray="1 4" strokeLinecap="round" strokeWidth={1.5} />}
          <path d={geo.d} fill="none" stroke="var(--move)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {held && <line x1={geo.last.x} x2={width} y1={geo.last.y} y2={geo.last.y} stroke="var(--night)" strokeWidth={2} strokeDasharray="2 5" strokeLinecap="round" />}
          {!hp && <circle cx={geo.last.x} cy={geo.last.y} r={4} fill="var(--move)" stroke="var(--background)" strokeWidth={2} />}
          {hp && (
            <>
              <line x1={hp.x} x2={hp.x} y1={0} y2={height} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
              <circle cx={hp.x} cy={hp.y} r={5} fill="var(--move)" stroke="var(--background)" strokeWidth={2} />
            </>
          )}
        </svg>
      ) : (
        <div className="h-full animate-pulse rounded-xl bg-muted" />
      )}
      {hp && timeLabel && (
        <span className="pointer-events-none absolute -top-6 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground" style={{ left: Math.min(Math.max(hp.x, 50), width - 50) }}>
          {timeLabel(hp.t)}
        </span>
      )}
    </div>
  );
}
