export const usd = (n: number | null | undefined, digits = 2) =>
  n == null ? "n/a" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits });

export const compactUsd = (n: number | null | undefined) =>
  n == null ? "n/a" : n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

export const hbar = (n: number | null | undefined) => (n == null ? "n/a" : `${n.toFixed(n !== 0 && Math.abs(n) < 1 ? 3 : 2)} ℏ`);

export function duration(ms: number): string {
  if (ms <= 0) return "now";
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return `${d}d ${h}h ${min}m`;
  if (h > 0) return `${h}h ${min}m`;
  const s = Math.floor((ms % 60000) / 1000);
  return `${min}m ${s.toString().padStart(2, "0")}s`;
}

export function age(sec: number): string {
  if (sec < 90) return `${sec}s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 129600) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} days`;
}

/** "Sat 10:00 ET" */
export const etShort = (iso: string) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
  const t = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${t} ET`;
};

export const etTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";

export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export const ACTION_LABEL: Record<string, string> = {
  execute: "Filled",
  partial: "Partly filled",
  defer: "Waiting",
  refuse: "Refused",
  buy_evidence: "Bought evidence",
};
