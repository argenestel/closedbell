import { useEffect, useState } from "react";

/** The bell. Kept out of the desk bundle so the landing page loads light. */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <path d="M16 4.5c-4.6 0-7.5 3.6-7.5 8.1v5.3l-2.7 3.6h20.4l-2.7-3.6v-5.3c0-4.5-2.9-8.1-7.5-8.1z" fill="var(--text)" />
      <circle cx="16" cy="26" r="2.6" fill="var(--desk)" />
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

export const PALETTES = [
  { id: "blue", label: "Blue" },
  { id: "amber", label: "Amber" },
  { id: "mono", label: "Mono" },
] as const;
type Palette = (typeof PALETTES)[number]["id"];
const paletteListeners = new Set<(p: Palette) => void>();
const currentPalette = (): Palette => (document.documentElement.dataset.palette as Palette) ?? "blue";

/** Colour theme picker, beside the light/dark switch. */
export function PalettePicker() {
  const [p, setP] = useState<Palette>(currentPalette);
  useEffect(() => {
    paletteListeners.add(setP);
    return () => void paletteListeners.delete(setP);
  }, []);
  return (
    <select
      value={p}
      aria-label="Colour theme"
      onChange={(e) => {
        const next = e.target.value as Palette;
        document.documentElement.dataset.palette = next;
        localStorage.setItem("cb-palette", next);
        syncMeta();
        paletteListeners.forEach((l) => l(next));
      }}
      className="h-7 rounded-[4px] border bg-background px-1.5 text-[12px] text-muted-foreground hover:text-foreground"
    >
      {PALETTES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
    </select>
  );
}

// Until someone picks a theme, follow the system setting, including when it changes.
if (typeof window !== "undefined") {
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", (e) => { if (!localStorage.getItem("cb-theme")) apply(e.matches ? "light" : "dark"); });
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
    <button className="grid size-7 place-items-center rounded-[4px] text-muted-foreground hover:bg-accent hover:text-foreground" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
      {theme === "dark" ? (
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="3.4" fill="currentColor" /><g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" /></g></svg>
      ) : (
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" fill="currentColor" /></svg>
      )}
    </button>
  );
}
