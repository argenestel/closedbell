import { useEffect, useState, type ReactNode } from "react";
import type { Tone } from "./format";

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

const TOKEN_COLORS: Record<string, string> = {
  AAPL: "#a2aab8",
  NVDA: "#76b900",
  TSLA: "#e31937",
  SPY: "#2f6fde",
  HBAR: "#222222",
  WHBAR: "#222222",
  USDC: "#2775ca",
  SAUCE: "#20c997",
  HBARX: "#0f8a6c",
};

/** Letter-mark token avatar; stock tokens get a small "m" badge to say they're mocks. */
export function TokenIcon({ symbol, size = 28, mock = false }: { symbol: string; size?: number; mock?: boolean }) {
  const clean = symbol.replace(/^HTS-/, "").replace(/\[.*\]$/, "");
  const bg = TOKEN_COLORS[clean] ?? `hsl(${[...clean].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 45% 45%)`;
  return (
    <span className="token-icon" style={{ width: size, height: size, background: bg, fontSize: size * 0.36 }} aria-hidden="true">
      {clean.slice(0, clean.length > 4 ? 3 : 2)}
      {mock && <i className="token-mock">m</i>}
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-layer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 20 20" width="16" height="16"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </header>
        {children}
      </div>
    </div>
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
      {theme === "dark" ? (
        <svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="4" fill="currentColor" /><g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6L16 16M4 16l1.4-1.4M14.6 5.4L16 4" /></g></svg>
      ) : (
        <svg viewBox="0 0 20 20" width="18" height="18"><path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" fill="currentColor" /></svg>
      )}
    </button>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="logo">
      <defs>
        <linearGradient id="cb-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9a85ff" />
          <stop offset="1" stopColor="#5b3ff0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#cb-g)" />
      <path d="M16 7.5c-3.7 0-6 2.9-6 6.5v4.2l-2.1 2.9h16.2L22 18.2V14c0-3.6-2.3-6.5-6-6.5z" fill="#fff" />
      <circle cx="16" cy="24" r="2" fill="#fff" />
    </svg>
  );
}
