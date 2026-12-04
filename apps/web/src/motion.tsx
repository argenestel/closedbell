/**
 * Motion building blocks. Specs live in docs/ui-components.json (motionPrinciples, components).
 */
import NumberFlow, { type Format } from "@number-flow/react";
import { motion } from "motion/react";
import { useId, type ReactNode } from "react";

export const SPRING = {
  snappy: { type: "spring", stiffness: 700, damping: 40, mass: 0.8 },
  panel: { type: "spring", stiffness: 420, damping: 36 },
  soft: { type: "spring", stiffness: 260, damping: 30 },
} as const;

/** catalog: sliding-segment — one thumb travels between options via a shared layoutId. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
}) {
  const id = useId();
  return (
    <div className={`segmented segmented-${size}`} role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={on}
            className={on ? "is-on" : undefined}
            onClick={() => onChange(o.value)}
          >
            {on && <motion.span layoutId={`seg-${id}`} className="segmented-thumb" transition={SPRING.snappy} />}
            <span className="segmented-label">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** catalog: number-roll — odometer digits on change. */
export function Num({ value, format, prefix, suffix, className }: { value: number; format?: Format; prefix?: string; suffix?: string; className?: string }) {
  return <NumberFlow className={className} locales="en-US" value={Number.isFinite(value) ? value : 0} format={format} prefix={prefix} suffix={suffix} willChange />;
}

export const USD: Format = { style: "currency", currency: "USD", maximumFractionDigits: 2 };

/** catalog: text-shimmer — sweep on the status words while a request is in flight. */
export function Shimmer({ children, active = true }: { children: ReactNode; active?: boolean }) {
  return <span className={active ? "shimmer" : undefined}>{children}</span>;
}

/** catalog: press-feedback. */
export const press = { whileTap: { scale: 0.98 }, transition: SPRING.snappy } as const;
