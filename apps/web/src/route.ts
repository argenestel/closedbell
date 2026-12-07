import { useEffect, useState } from "react";

export type Page = "trade" | "vault" | "activity" | "books" | "pools" | "how";
export type Route = { page: "landing" } | { page: "notfound" } | { page: Page; symbol?: string };

const PAGES = new Set<Page>(["trade", "vault", "activity", "books", "pools", "how"]);
export const SYMBOLS = ["AAPL", "NVDA", "TSLA", "SPY", "QQQ", "MSFT", "GOOGL", "AMZN"];

/** "/" is the landing page; "/trade/NVDA" deep-links a stock (with or without the m prefix). */
export function parse(pathname: string): Route {
  const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts.length === 0) return { page: "landing" };
  const page = parts[0].toLowerCase() as Page;
  if (!PAGES.has(page)) return { page: "notfound" };
  if (page === "trade" && parts[1]) {
    // Strip the token's "m" only when what's left is a stock, so MSFT stays MSFT and mNVDA becomes NVDA.
    const raw = parts[1].toUpperCase();
    const sym = SYMBOLS.includes(raw) ? raw : raw.replace(/^M/, "");
    return SYMBOLS.includes(sym) ? { page, symbol: sym } : { page: "notfound" };
  }
  return parts.length === 1 ? { page } : { page: "notfound" };
}

export const pathFor = (page: Page, symbol?: string) => (page === "trade" && symbol ? `/trade/${symbol}` : `/${page}`);

const listeners = new Set<() => void>();
export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const url = new URL(to, location.href);
  if (url.pathname + url.search === location.pathname + location.search) return;
  history[opts.replace ? "replaceState" : "pushState"](null, "", url.pathname + url.search);
  if (!opts.replace) window.scrollTo({ top: 0 });
  listeners.forEach((l) => l());
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.pathname));
  useEffect(() => {
    const update = () => setRoute(parse(location.pathname));
    listeners.add(update);
    window.addEventListener("popstate", update);
    return () => {
      listeners.delete(update);
      window.removeEventListener("popstate", update);
    };
  }, []);
  return route;
}

/** Intercept same-origin clicks on <a href> so links work with the router, open in new tabs, and are crawlable. */
export function linkProps(to: string) {
  return {
    href: to,
    onClick: (e: React.MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(to);
    },
  };
}
