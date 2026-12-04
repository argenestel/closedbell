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
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 129600) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} days`;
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

export type Tone = "green" | "amber" | "blue" | "red" | "grey";

export const ACTION: Record<string, { label: string; tone: Tone }> = {
  execute: { label: "Fill", tone: "green" },
  partial: { label: "Partial fill", tone: "green" },
  defer: { label: "Wait", tone: "amber" },
  refuse: { label: "Refuse", tone: "red" },
  buy_evidence: { label: "Buy evidence", tone: "blue" },
};
