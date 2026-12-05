/**
 * ClosedBell building blocks on top of shadcn/ui: stock avatars, stat cards, section cards, deltas,
 * empty states and motion wrappers. Pages compose these; nothing here fetches data.
 */
import NumberFlow, { type Format } from "@number-flow/react";
import { ArrowDownRight, ArrowUpRight, Check, Copy, ExternalLink, type LucideIcon } from "lucide-react";
import { motion, type HTMLMotionProps } from "motion/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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

// Identity colours for the eight stock tokens (avatars only; charts use the theme's chart colours).
const STOCK: Record<string, { bg: string; fg: string; mark: string }> = {
  AAPL: { bg: "linear-gradient(140deg,#e5e7eb,#9ca3af)", fg: "#111827", mark: "A" },
  NVDA: { bg: "linear-gradient(140deg,#84cc16,#3f6212)", fg: "#f7fee7", mark: "N" },
  TSLA: { bg: "linear-gradient(140deg,#f87171,#991b1b)", fg: "#fff1f2", mark: "T" },
  SPY: { bg: "linear-gradient(140deg,#60a5fa,#1e3a8a)", fg: "#eff6ff", mark: "S" },
  QQQ: { bg: "linear-gradient(140deg,#c084fc,#5b21b6)", fg: "#faf5ff", mark: "Q" },
  MSFT: { bg: "linear-gradient(140deg,#22d3ee,#0e7490)", fg: "#ecfeff", mark: "M" },
  GOOGL: { bg: "linear-gradient(140deg,#fbbf24,#b45309)", fg: "#1c1206", mark: "G" },
  AMZN: { bg: "linear-gradient(140deg,#fb923c,#9a3412)", fg: "#fff7ed", mark: "Az" },
};

export function StockAvatar({ symbol, size = 36, className }: { symbol: string; size?: number; className?: string }) {
  const s = STOCK[symbol] ?? { bg: "linear-gradient(140deg,#64748b,#334155)", fg: "#f8fafc", mark: symbol.slice(0, 1) };
  return (
    <span
      aria-hidden="true"
      className={cn("inline-grid shrink-0 place-items-center rounded-full font-extrabold shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_1px_2px_rgb(0_0_0/0.3)]", className)}
      style={{ width: size, height: size, background: s.bg, color: s.fg, fontSize: size * (s.mark.length > 1 ? 0.34 : 0.44) }}
    >
      {s.mark}
    </span>
  );
}

export function CashAvatar({ size = 36 }: { size?: number }) {
  return (
    <span aria-hidden="true" className="inline-grid shrink-0 place-items-center rounded-full bg-[linear-gradient(140deg,#5eead4,#0f766e)] font-extrabold text-[#f0fdfa]" style={{ width: size, height: size, fontSize: size * 0.44 }}>
      $
    </span>
  );
}

/** Up/down change as a soft badge with an arrow. */
export function Delta({ value, suffix = "%", digits = 2, className }: { value: number | null | undefined; suffix?: string; digits?: number; className?: string }) {
  if (value == null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", up ? "bg-up/12 text-up" : "bg-down/12 text-down", className)}>
      <Icon className="size-3.5" strokeWidth={2.5} />
      {Math.abs(value).toFixed(digits)}{suffix}
    </span>
  );
}

export function PageHeader({ title, sub, icon: Icon, actions }: { title: string; sub?: ReactNode; icon?: LucideIcon; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex items-center gap-3">
        {Icon && (
          <span className="grid size-11 place-items-center rounded-2xl bg-primary/12 text-primary ring-1 ring-primary/25">
            <Icon className="size-5" />
          </span>
        )}
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
          {sub && <p className="mt-0.5 text-sm text-muted-foreground">{sub}</p>}
        </div>
      </div>
      {actions}
    </div>
  );
}

/** A number that matters, with what it means underneath. */
export function StatCard({ label, icon: Icon, value, sub, tone, hint, className, children }: {
  label: string;
  icon?: LucideIcon;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "up" | "down" | "brass" | "moon";
  hint?: string;
  className?: string;
  children?: ReactNode;
}) {
  const toneText = tone === "up" ? "text-up" : tone === "down" ? "text-down" : tone === "brass" ? "text-brass" : tone === "moon" ? "text-moon" : "";
  const toneBg = tone === "up" ? "bg-up/12 text-up" : tone === "down" ? "bg-down/12 text-down" : tone === "moon" ? "bg-moon/12 text-moon" : "bg-primary/12 text-primary";
  const body = (
    <Card className={cn("relative gap-0 overflow-hidden py-4 transition-colors hover:border-[var(--line-strong)]", className)}>
      <CardContent className="px-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-muted-foreground">{label}</span>
          {Icon && <span className={cn("grid size-8 place-items-center rounded-xl", toneBg)}><Icon className="size-4" /></span>}
        </div>
        <div className={cn("mt-2 text-2xl font-extrabold tracking-tight tabular-nums", toneText)}>{value}</div>
        {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
        {children}
      </CardContent>
    </Card>
  );
  if (!hint) return body;
  return (
    <Tooltip>
      <TooltipTrigger asChild><div>{body}</div></TooltipTrigger>
      <TooltipContent className="max-w-64">{hint}</TooltipContent>
    </Tooltip>
  );
}

export function SectionCard({ title, icon: Icon, action, className, contentClassName, children }: {
  title: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn("gap-4", className)}>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base font-bold">
          {Icon && <Icon className="size-4 text-muted-foreground" />}
          {title}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground"><Icon className="size-5" /></span>
      <p className="font-bold">{title}</p>
      {children && <p className="max-w-sm text-sm text-muted-foreground">{children}</p>}
      {action}
    </div>
  );
}

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5"><Skeleton className="h-3.5" style={{ width: `${45 + ((i * 17) % 35)}%` }} /><Skeleton className="h-3 w-24" /></div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export function Tone({ tone, children, className }: { tone: "up" | "down" | "warn" | "moon" | "brass" | "muted"; children: ReactNode; className?: string }) {
  const map = {
    up: "border-up/30 bg-up/10 text-up",
    down: "border-down/30 bg-down/10 text-down",
    warn: "border-warn/30 bg-warn/10 text-warn",
    moon: "border-moon/30 bg-moon/10 text-moon",
    brass: "border-primary/30 bg-primary/10 text-brass",
    muted: "bg-muted text-muted-foreground",
  } as const;
  return <Badge variant="outline" className={cn("rounded-full font-bold", map[tone], className)}>{children}</Badge>;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  return (
    <button
      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
      onClick={() => { void navigator.clipboard?.writeText(text); toast.success("Copied", { description: text.length > 60 ? `${text.slice(0, 60)}…` : text }); }}
    >
      <Copy className="size-3" /> {label}
    </button>
  );
}

export function ExtLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-1 font-semibold text-foreground underline-offset-4 hover:underline", className)}>
      {children}
      <ExternalLink className="size-3 opacity-60" />
    </a>
  );
}

/** Fade-and-rise for a page section; children of a <Stagger> rise one after another. */
export function Rise({ delay = 0, className, children, ...rest }: { delay?: number; className?: string; children: ReactNode } & HTMLMotionProps<"div">) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay }} className={className} {...rest}>
      {children}
    </motion.div>
  );
}

export const stagger = {
  container: { hidden: {}, show: { transition: { staggerChildren: 0.04 } } },
  item: { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: SPRING.soft } },
};

/** Three-step strip: how a trade works, lit up as it happens. */
export function Steps({ steps, active, done }: { steps: { icon: LucideIcon; label: string }[]; active: number; done: number }) {
  return (
    <ol className="grid grid-cols-3 gap-2">
      {steps.map((s, i) => {
        const isDone = i < done;
        const isActive = i === active && !isDone;
        const Icon = isDone ? Check : s.icon;
        return (
          <li key={s.label} className="flex flex-col items-center gap-1.5 text-center">
            <motion.span
              className={cn(
                "relative grid size-9 place-items-center rounded-full border transition-colors",
                isDone ? "border-up/40 bg-up/15 text-up" : isActive ? "border-primary/50 bg-primary/15 text-primary" : "border-border bg-muted text-muted-foreground",
              )}
              animate={isActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
              transition={isActive ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" } : SPRING.snappy}
            >
              <Icon className="size-4" strokeWidth={2.2} />
            </motion.span>
            <span className={cn("text-[11px] font-semibold leading-tight", isActive || isDone ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Tooltip rows for the shadcn chart tooltip: colour swatch, series label, value in dollars. */
export function moneyFormatter(labels: Record<string, { label: ReactNode }>, digits = 2) {
  return (value: unknown, name: unknown, item: { color?: string; payload?: { fill?: string } }) => (
    <div className="flex w-full min-w-36 items-center gap-2">
      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: item.color ?? item.payload?.fill }} />
      <span className="text-muted-foreground">{labels[String(name)]?.label ?? String(name)}</span>
      <span className="ml-auto font-bold text-foreground tabular-nums">{money(Number(value), digits)}</span>
    </div>
  );
}
