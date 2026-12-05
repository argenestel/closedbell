/**
 * Consumer-broker building blocks: section headers with a rule, stat grids, change text, the
 * move-coloured pill button, and simple rows. Pages set --move (up or down colour) on their root.
 */
import NumberFlow, { type Format } from "@number-flow/react";
import { ArrowUpRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export const SPRING = {
  snappy: { type: "spring", stiffness: 700, damping: 40, mass: 0.8 },
  panel: { type: "spring", stiffness: 420, damping: 36 },
  soft: { type: "spring", stiffness: 260, damping: 30 },
} as const;
export const USD: Format = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 };

export function Num({ value, format = USD, className }: { value: number; format?: Format; className?: string }) {
  return <NumberFlow className={cn("tabular-nums", className)} locales="en-US" value={Number.isFinite(value) ? value : 0} format={format} willChange />;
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

/** Sets the page's move colour: green when the day is up, orange-red when it's down. */
export const moveStyle = (up: boolean | null): CSSProperties => ({ ["--move" as string]: up === false ? "var(--down)" : "var(--up)" });

export function Section({ title, right, className, children }: { title: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("mt-10", className)}>
      <div className="flex items-end justify-between gap-4 border-b pb-3">
        <h2 className="text-[22px] font-bold tracking-tight">{title}</h2>
        {right && <div className="text-sm text-muted-foreground">{right}</div>}
      </div>
      <div className="pt-4">{children}</div>
    </section>
  );
}

/** Two- or three-column grid of label over value, each with a hairline under it. */
export function Stats({ items, cols = 3 }: { items: { k: ReactNode; v: ReactNode }[]; cols?: 2 | 3 | 4 }) {
  return (
    <dl className={cn("grid gap-x-8", cols === 2 ? "grid-cols-2" : cols === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-3")}>
      {items.map((it, i) => (
        <div key={i} className="border-b py-3">
          <dt className="text-[13px] text-muted-foreground">{it.k}</dt>
          <dd className="mt-0.5 text-[17px] font-semibold tabular-nums">{it.v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Row({ k, children, className, strong }: { k: ReactNode; children: ReactNode; className?: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-2", strong && "font-semibold", className)}>
      <span className={cn(!strong && "text-muted-foreground")}>{k}</span>
      <span className="min-w-0 truncate text-right tabular-nums">{children}</span>
    </div>
  );
}

export function Change({ value, pct, label, className }: { value?: number | null; pct?: number | null; label?: ReactNode; className?: string }) {
  if (pct == null || !Number.isFinite(pct)) return null;
  const up = pct >= 0;
  return (
    <p className={cn("text-[15px] font-semibold tabular-nums", up ? "text-up" : "text-down", className)}>
      {value != null && `${signed(value)} `}({pctText(pct)}){label && <span className="ml-1.5 font-normal text-muted-foreground">{label}</span>}
    </p>
  );
}

export function Pnl({ value, className, digits = 2 }: { value: number | null | undefined; className?: string; digits?: number }) {
  if (value == null || !Number.isFinite(value)) return <span className={cn("text-muted-foreground", className)}>—</span>;
  return <span className={cn("tabular-nums", value >= 0 ? "text-up" : "text-down", className)}>{signed(value, digits)}</span>;
}

/** The page's main action: a full-width pill in the move colour. */
export function MoveButton({ children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className={cn("h-12 w-full rounded-full bg-move text-[15px] font-bold text-white transition-[filter,opacity] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 dark:text-black", className)}>
      {children}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-muted-foreground">{children}</p>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />;
}

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 py-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-4" />)}
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  return (
    <button className="text-sm font-semibold text-muted-foreground hover:text-foreground" onClick={() => { void navigator.clipboard?.writeText(text); toast.success("Copied"); }}>
      {label}
    </button>
  );
}

export function ExtLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-0.5 font-semibold hover:underline", className)}>
      {children}
      <ArrowUpRight className="size-3.5 opacity-60" />
    </a>
  );
}

/** Text tabs with an underline in the move colour (chart ranges, page tabs). */
export function TextTabs<T extends string>({ value, options, onChange, label, className }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex gap-6", className)}>
      {options.map((o) => (
        <button
          key={o.v}
          role="tab"
          aria-selected={value === o.v}
          onClick={() => onChange(o.v)}
          className={cn("relative pb-2 text-sm font-bold transition-colors", value === o.v ? "text-move" : "text-muted-foreground hover:text-foreground")}
        >
          {o.l}
          {value === o.v && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-move" />}
        </button>
      ))}
    </div>
  );
}
