/**
 * Terminal building blocks: panels separated by hairlines, key-value rows, coloured numbers that
 * flash when they move, small tags. Pages lay panels in a grid with `gap-px bg-border` so the
 * grid lines are the only dividers. No cards, icons-as-decoration, shadows or gradients.
 */
import NumberFlow, { type Format } from "@number-flow/react";
import { ArrowUpRight, Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export const SPRING = {
  snappy: { type: "spring", stiffness: 700, damping: 40, mass: 0.8 },
  panel: { type: "spring", stiffness: 420, damping: 36 },
  soft: { type: "spring", stiffness: 260, damping: 30 },
} as const;

export const USD: Format = { style: "currency", currency: "USD", maximumFractionDigits: 2 };

export function Num({ value, format, prefix, suffix, className }: { value: number; format?: Format; prefix?: string; suffix?: string; className?: string }) {
  return <NumberFlow className={cn("tabular-nums", className)} locales="en-US" value={Number.isFinite(value) ? value : 0} format={format} prefix={prefix} suffix={suffix} willChange />;
}

/** Small sums matter (a signal sells for a fraction of a cent): show enough digits to see them. */
export const money = (n: number, min = 2) => {
  const a = Math.abs(n);
  const digits = Math.max(min, a === 0 ? 2 : a < 0.01 ? 4 : a < 1 ? 3 : 2);
  return `${n < 0 ? "−" : ""}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
};
export const signed = (n: number, d = 2) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const pctText = (n: number, d = 2) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(d)}%`;
export const short = (a: string) => (a.length > 13 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/** A grid whose 1px gaps are the panel dividers. */
export function Grid({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("grid gap-px border bg-border", className)}>{children}</div>;
}

export function Panel({ title, right, className, bodyClassName, flush, children }: {
  title?: ReactNode;
  right?: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** No body padding (tables, charts that run edge to edge). */
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col bg-card", className)}>
      {(title || right) && (
        <header className="flex h-9 shrink-0 items-center justify-between gap-3 border-b px-3">
          <h2 className="truncate text-[12px] font-semibold text-foreground">{title}</h2>
          {right && <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">{right}</div>}
        </header>
      )}
      <div className={cn("min-w-0 flex-1", !flush && "p-3", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Label above value, for header strips. */
export function Stat({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="truncate text-[11px] text-muted-foreground">{label}</div>
      <div className="truncate text-[15px] font-semibold tabular-nums">{children}</div>
    </div>
  );
}

/** Label left, value right. */
export function Row({ k, children, className }: { k: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-1", className)}>
      <span className="shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 truncate text-right font-medium tabular-nums">{children}</span>
    </div>
  );
}

export function Chg({ value, digits = 2, className }: { value: number | null | undefined; digits?: number; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return <span className={cn("tabular-nums", value >= 0 ? "text-up" : "text-down", className)}>{pctText(value, digits)}</span>;
}

export function Pnl({ value, digits = 2, className }: { value: number | null | undefined; digits?: number; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return <span className={cn("tabular-nums", value >= 0 ? "text-up" : "text-down", className)}>{signed(value, digits)}</span>;
}

/** Renders `text`, tinting the cell green or red for a moment when `value` moves. */
export function Tick({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const prev = useRef(value);
  const [flash, setFlash] = useState<"" | "flash-up" | "flash-down">("");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (value != null && prev.current != null && value !== prev.current) {
      setFlash(value > prev.current ? "flash-up" : "flash-down");
      setN((x) => x + 1);
    }
    prev.current = value;
  }, [value]);
  return <span key={n} className={cn("rounded-[2px] tabular-nums", flash, className)}>{children}</span>;
}

export function Tag({ tone = "muted", children, className }: { tone?: "up" | "down" | "warn" | "moon" | "desk" | "muted"; children: ReactNode; className?: string }) {
  const map = {
    up: "border-up/40 text-up",
    down: "border-down/40 text-down",
    warn: "border-warn/40 text-warn",
    moon: "border-moon/40 text-moon",
    desk: "border-primary/50 text-brass",
    muted: "border-border text-muted-foreground",
  } as const;
  return <span className={cn("inline-flex h-[18px] items-center rounded-[3px] border px-1.5 text-[11px] font-medium whitespace-nowrap", map[tone], className)}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-3 text-muted-foreground">{children}</p>;
}

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2 py-1" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-3 animate-pulse rounded-[2px] bg-muted" style={{ width: `${55 + ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

export function CopyButton({ text, label = "copy" }: { text: string; label?: string }) {
  return (
    <button className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => { void navigator.clipboard?.writeText(text); toast("Copied", { description: text.length > 60 ? `${text.slice(0, 60)}…` : text }); }}>
      {label}
    </button>
  );
}

export function ExtLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-0.5 underline-offset-2 hover:text-foreground hover:underline", className)}>
      {children}
      <ArrowUpRight className="size-3 opacity-70" />
    </a>
  );
}

/** Table cell classes, so every table lines up the same way. */
export const th = "h-7 px-3 text-left text-[11px] font-normal text-muted-foreground whitespace-nowrap";
export const td = "h-8 px-3 whitespace-nowrap tabular-nums";

/** Three-segment progress for a trade or deposit: each step fills as it completes. */
export function Steps({ steps, active, done }: { steps: string[]; active: number; done: number }) {
  return (
    <ol className="grid grid-cols-3 gap-1">
      {steps.map((label, i) => {
        const isDone = i < done;
        const isActive = i === active && !isDone;
        return (
          <li key={label} className="flex flex-col gap-1">
            <span className={cn("h-[3px] rounded-full", isDone ? "bg-up" : isActive ? "animate-pulse bg-primary" : "bg-border")} />
            <span className={cn("flex items-center gap-1 text-[11px]", isDone || isActive ? "text-foreground" : "text-muted-foreground")}>
              {isDone && <Check className="size-3 text-up" strokeWidth={3} />}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Tooltip rows for the shadcn chart tooltip: swatch, series label, value in dollars. */
export function moneyFormatter(labels: Record<string, { label: ReactNode }>, digits = 2) {
  return (value: unknown, name: unknown, item: { color?: string; payload?: { fill?: string } }) => (
    <div className="flex w-full min-w-32 items-center gap-2">
      <span className="size-2 shrink-0 rounded-[1px]" style={{ background: item.color ?? item.payload?.fill }} />
      <span className="text-muted-foreground">{labels[String(name)]?.label ?? String(name)}</span>
      <span className="ml-auto font-medium text-foreground tabular-nums">{money(Number(value), digits)}</span>
    </div>
  );
}
