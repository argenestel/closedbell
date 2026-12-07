import type { RiskLevel, Stance } from "./api";
import { fillEdge, type Fill } from "./fills";

/** The position agent's stance, in the words the app uses everywhere. */
export const STANCE: Record<Stance, { label: string; c: string }> = {
  flat: { label: "Hold none", c: "text-down" },
  light: { label: "Hold less", c: "text-night" },
  normal: { label: "About even", c: "text-muted-foreground" },
  heavy: { label: "Hold more", c: "text-up" },
};

/** The AI panel's risk rating: a word, a text colour and a dot colour. */
export const RISK: Record<RiskLevel, { word: string; c: string; dot: string }> = {
  none: { word: "No concern", c: "text-muted-foreground", dot: "bg-muted-foreground/35" },
  low: { word: "Low", c: "text-night", dot: "bg-night" },
  elevated: { word: "Elevated", c: "text-warn", dot: "bg-warn" },
  high: { word: "High", c: "text-down", dot: "bg-down" },
};

const fillTime = (f: Fill) => Date.parse(f.at ?? f.consensusAt ?? "");
const dayKey = (t: number) => new Date(t).toLocaleDateString("en-CA");

/** Trades rolled up by local day from `since` to today, empty days included. */
export function byDay(fills: Fill[], since: string | null | undefined, now = Date.now()) {
  const first = since ? Date.parse(since) : Math.min(now, ...fills.map(fillTime));
  const days: { key: string; label: string; volume: number; kept: number; trades: number }[] = [];
  const start = new Date(first);
  start.setHours(0, 0, 0, 0);
  for (let t = start.getTime(); t <= now; t += 86_400_000) {
    const d = new Date(t);
    days.push({ key: dayKey(t), label: d.toLocaleDateString("en-US", { weekday: "short", day: "numeric" }), volume: 0, kept: 0, trades: 0 });
  }
  const at = new Map(days.map((d) => [d.key, d]));
  for (const f of fills) {
    const d = at.get(dayKey(fillTime(f)));
    if (!d) continue;
    d.volume += f.notionalUsd;
    d.kept += fillEdge(f);
    d.trades += 1;
  }
  return days;
}
