import { useEffect, useState } from "react";

/** The bell. Kept out of ui.tsx so the landing page loads without the animation library. */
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

/** One theme for the whole app: every caller sees the same value and a toggle anywhere updates all of them. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    listeners.add(setTheme);
    return () => void listeners.delete(setTheme);
  }, []);
  const toggle = () => {
    const next: Theme = current() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cb-theme", next);
    listeners.forEach((l) => l(next));
  };
  return { theme, toggle };
}
