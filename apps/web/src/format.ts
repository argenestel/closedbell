export const usd = (n: number | null | undefined, digits = 2) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits });

export const compactUsd = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

export const hbar = (n: number | null | undefined) => (n == null ? "—" : `${n.toFixed(n !== 0 && Math.abs(n) < 1 ? 3 : 2)} HBAR`);

export const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;

export function duration(ms: number): string {
  if (ms <= 0) return "now";
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${min}m`;
  return `${min}m`;
}

export function age(sec: number): string {
  if (sec < 90) return `${sec}s`;
  if (sec < 5400) return `${Math.round(sec / 60)}m`;
  if (sec < 129600) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)} days`;
}

/**
 * One line on where the market stands: live prices, the overnight session (trading, but outside the desk's
 * price feed), or closed with the time until the exchange reopens.
 */
export function marketLine(reports: { cashOpen: boolean; nextCashChange: { at: string; opens: boolean } | null; venue?: { open: boolean; nextChange: { at: string; opens: boolean } | null } }[], now: number): string | null {
  const r = reports[0];
  if (!r) return null;
  if (reports.some((x) => x.cashOpen)) return "Market open, live prices";
  const live = r.nextCashChange?.opens ? r.nextCashChange.at : null;
  if (r.venue?.open) return `Overnight session. Live prices from ${live ? etTime(live) : "4 AM ET"}`;
  const reopen = r.venue?.nextChange?.opens ? r.venue.nextChange.at : live;
  return reopen ? `Exchange closed. Opens in ${duration(Date.parse(reopen) - now)}` : "Exchange closed";
}

/** "Tue 9:30 AM ET" */
export const etTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";

/** "Sat 10:00" in New York time, for compact table cells */
export const etShort = (iso: string) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
  const t = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  return `${day} ${t}`;
};

export const localTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export type Tone = "fill" | "hold" | "stop" | "idle";

/** "Dec 3, 2:08 PM" in local time */
export const localDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Prices across very different magnitudes without scientific notation. */
export function price(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const digits = a >= 1000 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : Math.min(12, 2 - Math.floor(Math.log10(a)) + 3);
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: a >= 1 ? 2 : 0 });
}
