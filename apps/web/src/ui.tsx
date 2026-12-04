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
  AAPL: "#8e8e93",
  NVDA: "#5e9e0b",
  TSLA: "#cc2a36",
  SPY: "#3466c2",
  HBAR: "#2b2b2b",
  WHBAR: "#2b2b2b",
  USDC: "#2775ca",
  SAUCE: "#1e9e7e",
  HBARX: "#0f7a60",
};

/** Letter-mark avatar. Stock tokens carry a small "m" badge: they are testnet mocks. */
export function TokenIcon({ symbol, size = 28, mock = false }: { symbol: string; size?: number; mock?: boolean }) {
  const clean = symbol.replace(/^HTS-/, "").replace(/\[.*\]$/, "");
  const bg = TOKEN_COLORS[clean] ?? `hsl(${[...clean].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 30% 40%)`;
  return (
    <span className="token-icon" style={{ width: size, height: size, background: bg, fontSize: size * 0.4 }} aria-hidden="true">
      {clean.charAt(0)}
      {mock && <i className="token-mock">m</i>}
    </span>
  );
}

export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-layer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={SPRING.panel}
          >
            <header className="modal-head">
              <h2>{title}</h2>
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <svg viewBox="0 0 20 20" width="16" height="16"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </header>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">(() => (localStorage.getItem("cb-theme") as "dark" | "light") ?? "dark");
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

/** Solid bell mark, no gradient. */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <path d="M16 7.5c-3.7 0-6 2.9-6 6.5v4.2l-2.1 2.9h16.2L22 18.2V14c0-3.6-2.3-6.5-6-6.5z" fill="var(--accent-ink)" />
      <circle cx="16" cy="24" r="2" fill="var(--accent-ink)" />
    </svg>
  );
}
