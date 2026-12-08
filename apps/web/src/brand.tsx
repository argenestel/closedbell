import { useEffect, useState } from "react";

/** The bell. Kept out of the desk bundle so the landing page loads light. */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <path d="M16 4.5c-4.6 0-7.5 3.6-7.5 8.1v5.3l-2.7 3.6h20.4l-2.7-3.6v-5.3c0-4.5-2.9-8.1-7.5-8.1z" fill="currentColor" />
      <circle cx="16" cy="26" r="2.6" fill="var(--night)" />
    </svg>
  );
}

type Theme = "dark" | "light";
const listeners = new Set<(t: Theme) => void>();
const current = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
const syncMeta = () => document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--background").trim());

function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
  syncMeta();
  listeners.forEach((l) => l(t));
}

/** One theme for the whole app: every caller sees the same value and a toggle anywhere updates all of them. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    listeners.add(setTheme);
    return () => void listeners.delete(setTheme);
  }, []);
  const toggle = () => {
    const next: Theme = current() === "dark" ? "light" : "dark";
    localStorage.setItem("cb-theme", next);
    apply(next);
  };
  return { theme, toggle };
}

/** Sun in the dark theme, moon in the light one; plain inline SVG so the landing page needs no icon library. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
      {theme === "dark" ? (
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="3.4" fill="currentColor" /><g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" /></g></svg>
      ) : (
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" fill="currentColor" /></svg>
      )}
    </button>
  );
}

// Five bulbs hung along the wire's curve (the same points as the splash in index.html).
const curve = (t: number) => [(1 - t) ** 2 * 4 + 2 * (1 - t) * t * 84 + t * t * 164, (1 - t) ** 2 * 4 + 2 * (1 - t) * t * 34 + t * t * 4 + 5] as const;
const BULBS = [1, 2, 3, 4, 5].map((n) => curve(n / 6));

/** The loading mark: the bell swings and the stall's string lights come on one by one. Styles live inline in index.html. */
export function Loader({ label = "Loading" }: { label?: string }) {
  return (
    <div className="cb-loader" role="status" aria-label={label}>
      <svg className="cb-bell" viewBox="0 0 32 32" aria-hidden="true">
        <g className="clapper"><circle cx="16" cy="26.2" r="2.6" /></g>
        <g className="body"><path d="M16 4.5c-4.6 0-7.5 3.6-7.5 8.1v5.3l-2.7 3.6h20.4l-2.7-3.6v-5.3c0-4.5-2.9-8.1-7.5-8.1z" fill="currentColor" /></g>
      </svg>
      <svg className="cb-lights" viewBox="0 0 168 30" aria-hidden="true">
        <path className="wire" d="M4 4 Q84 34 164 4" />
        {BULBS.map(([x, y], i) => (
          <g key={i} style={{ ["--i" as string]: i }}>
            <circle className="halo" style={{ ["--i" as string]: i }} cx={x} cy={y} r="8" />
            <circle className="bulb" style={{ ["--i" as string]: i }} cx={x} cy={y} r="3.6" />
          </g>
        ))}
      </svg>
      <span className="cb-word">ClosedBell</span>
    </div>
  );
}
