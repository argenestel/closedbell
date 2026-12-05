import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import type { Tone } from "./format";
import { SPRING } from "./motion";
export { Logo, useTheme } from "./brand";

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
