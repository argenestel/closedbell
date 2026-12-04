import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import type { Tone } from "./format";
import { SPRING } from "./motion";

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** catalog: skeleton — rows shaped like the real ones. */
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="skeleton-rows" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row">
          <span className="sk sk-circle" />
          <span className="sk sk-line" style={{ width: `${40 + ((i * 17) % 35)}%` }} />
          <span className="sk sk-line sk-short" />
        </div>
      ))}
    </div>
  );
}

const TOKEN_COLORS: Record<string, string> = {
  HBAR: "#4a5568",
  WHBAR: "#4a5568",
  USDC: "#2775ca",
  SAUCE: "#14735c",
  HBARX: "#0f7a60",
};

/** Round letter marks for the crypto tokens in the mainnet pool table. */
export function TokenIcon({ symbol, size = 28 }: { symbol: string; size?: number }) {
  const clean = symbol.replace(/^HTS-/, "").replace(/\[.*\]$/, "");
  const bg = TOKEN_COLORS[clean] ?? `hsl(${[...clean].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 30% 34%)`;
  return (
    <span className="token-icon" style={{ width: size, height: size, background: bg, fontSize: size * 0.4 }} aria-hidden="true">
      {clean.charAt(0)}
    </span>
  );
}

export const LOOKS = [
  { id: "night", label: "After hours" },
  { id: "tape", label: "Ticker tape" },
  { id: "note", label: "Banknote" },
  { id: "mono", label: "Board" },
  { id: "harbor", label: "Harbor" },
] as const;
export type Look = (typeof LOOKS)[number]["id"];

/** The look is booted in index.html before paint; this keeps it in sync when the reader switches. */
export function useLook() {
  const [look, setLook] = useState<Look>(() => (document.documentElement.dataset.look as Look) ?? "night");
  useEffect(() => {
    const d = document.documentElement;
    d.dataset.look = look;
    localStorage.setItem("cb-look", look);
    const fonts = (window as unknown as { __LOOK_FONTS?: Record<string, string> }).__LOOK_FONTS;
    const link = document.getElementById("look-font") as HTMLLinkElement | null;
    if (fonts?.[look] && link) link.href = `https://fonts.googleapis.com/css2?family=${fonts[look]}&display=swap`;
    const url = new URL(location.href);
    url.searchParams.set("look", look);
    history.replaceState(null, "", url);
  }, [look]);
  return { look, setLook };
}

export function LookSwitcher({ look, onChange }: { look: Look; onChange: (l: Look) => void }) {
  return (
    <div className="looks" role="radiogroup" aria-label="Look">
      <span>Look</span>
      {LOOKS.map((l) => (
        <button key={l.id} role="radio" aria-checked={look === l.id} className={look === l.id ? "is-on" : ""} onClick={() => onChange(l.id)}>
          {l.label}
        </button>
      ))}
    </div>
  );
}

export function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">(() => (document.documentElement.dataset.theme as "dark" | "light") ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cb-theme", theme);
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === "dark" ? "light" : "dark")) };
}

export function ThemeToggle({ theme, onToggle }: { theme: "dark" | "light"; onToggle: () => void }) {
  return (
    <button className="icon-btn" onClick={onToggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.svg
          key={theme}
          viewBox="0 0 20 20"
          width="18"
          height="18"
          initial={{ rotate: -60, opacity: 0 }}
          animate={{ rotate: 0, opacity: 1 }}
          exit={{ rotate: 60, opacity: 0 }}
          transition={SPRING.snappy}
        >
          {theme === "dark" ? (
            <>
              <circle cx="10" cy="10" r="3.6" fill="currentColor" />
              <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" /></g>
            </>
          ) : (
            <path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" fill="currentColor" />
          )}
        </motion.svg>
      </AnimatePresence>
    </button>
  );
}

/** Bell in ink; the clapper takes the desk colour. */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <path d="M16 4.5c-4.6 0-7.5 3.6-7.5 8.1v5.3l-2.7 3.6h20.4l-2.7-3.6v-5.3c0-4.5-2.9-8.1-7.5-8.1z" fill="var(--text)" />
      <circle cx="16" cy="26" r="2.6" fill="var(--desk)" />
    </svg>
  );
}
