/**
 * The app's small pictures: the trading week, how money moves through the vault, bars by day, and
 * holdings against their target. Plain SVG in the page's colour tokens, so light and dark both work.
 */
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const H = 3_600_000;

/** One week as a strip: the exchange's open hours in green, everything ClosedBell also quotes in violet. */
export function WeekStrip({ week, now }: { week: { weekStart: string; weekEnd: string; windows: { start: string; end: string }[] }; now: Date }) {
  const start = Date.parse(week.weekStart);
  const span = Date.parse(week.weekEnd) - start;
  const x = (t: number) => ((t - start) / span) * 100;
  const openH = week.windows.reduce((s, w) => s + (Date.parse(w.end) - Date.parse(w.start)) / H, 0);
  const totalH = span / H;
  const nowX = x(now.getTime());
  const days = Array.from({ length: 7 }, (_, i) => new Date(start + i * 24 * H + 12 * H).toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" }));
  return (
    <figure>
      <div className="flex flex-wrap items-end gap-x-12 gap-y-4">
        <div>
          <p className="text-[56px] leading-none font-extrabold tracking-tight text-up tabular-nums">{Math.round(openH)}<span className="text-2xl"> h</span></p>
          <p className="mt-1 text-muted-foreground">the stock exchange is open</p>
        </div>
        <div>
          <p className="text-[56px] leading-none font-extrabold tracking-tight text-night tabular-nums">{Math.round(totalH)}<span className="text-2xl"> h</span></p>
          <p className="mt-1 text-muted-foreground">ClosedBell quotes</p>
        </div>
      </div>
      <div className="relative mt-8">
        <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="block h-14 w-full overflow-visible" role="img" aria-label={`This week the exchange is open ${Math.round(openH)} of ${Math.round(totalH)} hours; ClosedBell quotes all of them.`}>
          <rect x="0" y="0" width="100" height="10" rx="0.6" className="fill-night/25" />
          {week.windows.map((w) => <rect key={w.start} x={x(Date.parse(w.start))} y="0" width={x(Date.parse(w.end)) - x(Date.parse(w.start))} height="10" className="fill-up" />)}
          {Array.from({ length: 6 }, (_, i) => <line key={i} x1={((i + 1) / 7) * 100} x2={((i + 1) / 7) * 100} y1="0" y2="10" className="stroke-background" strokeWidth="0.15" vectorEffect="non-scaling-stroke" />)}
        </svg>
        {nowX >= 0 && nowX <= 100 && (
          <div className="absolute -top-2 -bottom-2 w-0.5 rounded-full bg-foreground" style={{ left: `${nowX}%` }} aria-hidden>
            <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-xs font-bold whitespace-nowrap">Now</span>
          </div>
        )}
        <div className="mt-3 grid grid-cols-7 text-center text-xs font-semibold text-muted-foreground">{days.map((d, i) => <span key={i}>{d}</span>)}</div>
      </div>
      <figcaption className="mt-5 flex flex-wrap gap-6 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><span className="size-3 rounded-sm bg-up" />Exchange open</span>
        <span className="flex items-center gap-2"><span className="size-3 rounded-sm bg-night/25" />Exchange closed, ClosedBell still quotes</span>
      </figcaption>
    </figure>
  );
}

const usd2 = (n: number, dp = 2) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: dp, maximumFractionDigits: dp });

/** A pie with one slice: your part of the vault. */
function Share({ part }: { part: number }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 88 88" className="size-[88px] -rotate-90" aria-hidden>
      <circle cx="44" cy="44" r={r} fill="none" strokeWidth="14" className="stroke-secondary" />
      <circle cx="44" cy="44" r={r} fill="none" strokeWidth="14" strokeDasharray={`${Math.max(0.01, Math.min(1, part)) * c} ${c}`} className="stroke-up" />
    </svg>
  );
}

/**
 * How a deposit earns, as one trade followed through: a trader pays a little over fair value, the vault
 * keeps the difference, your part of the vault is your part of it, and the share price rises. Every
 * number comes from the vault's own figures; `deposit` is what the person typed (or $1,000).
 */
export function EarnSteps({ spreadPct, deposit = 1000, vaultUsd, navPerShare }: { spreadPct: number | null | undefined; deposit?: number; vaultUsd: number | null | undefined; navPerShare?: number | null }) {
  const spread = spreadPct ?? 1;
  const trade = 100;
  const kept = (trade * spread) / 100;
  const vault = (vaultUsd ?? 10_000) + deposit;
  const part = deposit / vault;
  const cut = kept * part;
  const ps = navPerShare ?? 1;
  const psAfter = ps * (1 + kept / vault);
  const step = "flex flex-col gap-4 border-t-2 pt-5";
  const head = (n: number, t: string) => <p className="text-[15px] font-bold"><span className="mr-2 text-muted-foreground tabular-nums">{n}</span>{t}</p>;
  return (
    <div className="grid gap-x-10 gap-y-8 md:grid-cols-3">
      <div className={step}>
        {head(1, "A trader buys after hours")}
        <dl className="text-[15px] tabular-nums">
          <div className="flex justify-between py-1"><dt className="text-muted-foreground">Fair price</dt><dd>{usd2(trade)}</dd></div>
          <div className="flex justify-between border-b py-1"><dt className="text-muted-foreground">They pay</dt><dd>{usd2(trade + kept)}</dd></div>
          <div className="flex justify-between pt-2 font-bold text-up"><dt>The vault keeps</dt><dd>+{usd2(kept)}</dd></div>
        </dl>
      </div>
      <div className={step}>
        {head(2, "You own part of the vault")}
        <div className="flex items-center gap-4">
          <Share part={part} />
          <div>
            <p className="text-[28px] leading-none font-bold tabular-nums">{(part * 100).toFixed(1)}%</p>
            <p className="mt-1 text-sm text-muted-foreground">{usd2(deposit, 0)} of {usd2(vault, 0)}</p>
          </div>
        </div>
        <p className="text-[15px]">So <b className="text-up tabular-nums">+{usd2(cut, cut < 0.1 ? 3 : 2)}</b> of that trade is yours.</p>
      </div>
      <div className={step}>
        {head(3, "Your shares are worth more")}
        <div className="flex items-baseline gap-2 tabular-nums">
          <span className="text-muted-foreground">${ps.toFixed(4)}</span>
          <span className="text-muted-foreground">to</span>
          <span className="text-[28px] leading-none font-bold text-up">${psAfter.toFixed(4)}</span>
        </div>
        <p className="text-[15px] text-muted-foreground">Every trade, day and night, adds a little. Withdraw whenever you like.</p>
      </div>
    </div>
  );
}

export interface Bar { key: string; label: string; value: number; tip: ReactNode }

/** Bars by period with a hover/focus readout; with nothing hovered it shows the total. Positive bars in the up colour, negative in down. */
export function Bars({ data, height = 180, format, label, totalTip }: { data: Bar[]; height?: number; format: (v: number) => string; label: string; totalTip: ReactNode }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1e-9, ...data.map((d) => Math.abs(d.value)));
  const active = hover;
  const a = active != null ? data[active] : { value: data.reduce((s, d) => s + d.value, 0), tip: totalTip };
  return (
    <div>
      <div className="min-h-[52px]" aria-live="polite">
        <p className="text-[28px] leading-tight font-bold tracking-tight tabular-nums">{format(a.value)}</p><p className="text-sm text-muted-foreground">{a.tip}</p>
      </div>
      <div className="mt-3 flex items-end gap-1.5" style={{ height }} role="img" aria-label={`${label}: ${data.map((d) => `${d.label} ${format(d.value)}`).join(", ")}`} onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => {
          const h = Math.max(d.value === 0 ? 0 : 3, (Math.abs(d.value) / max) * (height - 4));
          return (
            <button
              key={d.key}
              type="button"
              aria-label={`${d.label}: ${format(d.value)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onClick={() => setHover(i)}
              className="group flex h-full min-w-0 flex-1 flex-col justify-end outline-none"
            >
              <span
                className={cn("block w-full rounded-t-[4px] transition-opacity", d.value >= 0 ? "bg-up" : "bg-down", active == null || active === i ? "opacity-100" : "opacity-35", d.value === 0 && "bg-border opacity-100")}
                style={{ height: d.value === 0 ? 2 : h }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1.5 text-center text-[11px] text-muted-foreground">
        {data.map((d, i) => <span key={d.key} className={cn("min-w-0 flex-1 truncate", active === i && "font-bold text-foreground")}>{d.label}</span>)}
      </div>
    </div>
  );
}

/** Holding against its target on one track: the bar is what the vault holds, the tick is what it aims for. */
export function TargetBar({ value, target, max, className }: { value: number; target: number; max: number; className?: string }) {
  const p = (v: number) => `${Math.min(100, (v / Math.max(max, 1e-9)) * 100)}%`;
  return (
    <div className={cn("relative h-2.5 w-full rounded-full bg-secondary", className)} aria-hidden>
      <div className="absolute inset-y-0 left-0 rounded-full bg-night" style={{ width: p(value) }} />
      <div className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-foreground" style={{ left: p(target) }} />
    </div>
  );
}

/** Two-part split bar with a legend, e.g. cash against stock. */
export function Split({ parts }: { parts: { label: string; value: number; className: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div>
      <div className="flex h-4 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}>
        {parts.map((p) => <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-2 text-sm">
            <span className={cn("size-3 rounded-sm", p.className)} />
            <span className="font-semibold">{p.label}</span>
            <span className="text-muted-foreground tabular-nums">{Math.round((p.value / total) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Quick-pick chips under an amount field. */
export function Chips<T extends string | number>({ options, active, onPick, label }: { options: { v: T; l: string }[]; active?: T | null; onPick: (v: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" onClick={() => onPick(o.v)} className={cn("h-8 flex-1 rounded-full px-2.5 text-xs font-bold whitespace-nowrap transition-colors", active === o.v ? "bg-move text-white dark:text-black" : "bg-secondary text-muted-foreground hover:text-foreground")}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

/** Two-way switch, e.g. dollars or shares. */
export function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-full bg-secondary p-0.5 text-sm font-semibold">
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)} className={cn("rounded-full px-3 py-1", value === o.v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{o.l}</button>
      ))}
    </div>
  );
}
