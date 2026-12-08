import { animate, useInView } from "motion/react";
import { useEffect, useRef, useState, type ElementType, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Adds "in" the first time the element's top passes the lower fifth of the screen, which plays a .shutter
 * or .lift transition. A margin, not a visible fraction: a shuttered element clips itself to nothing, so
 * the browser reports it as 0% visible until it opens.
 */
export function Reveal({ as: Tag = "div", className, children, ...rest }: { as?: ElementType; className?: string; children?: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  const seen = useInView(ref, { once: true, margin: "0px 0px -20% 0px" });
  return <Tag ref={ref} className={cn(className, seen && "in")} {...rest}>{children}</Tag>;
}

/** A number that counts up from zero the first time it is seen, then follows the live value. */
export function CountUp({ value, format }: { value: number | null | undefined; format: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  const [shown, setShown] = useState<number | null>(null);
  const from = useRef(0);
  useEffect(() => {
    if (value == null || !seen) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void setShown(value);
    const c = animate(from.current, value, { duration: 1.4, ease: [0.2, 0.7, 0.2, 1], onUpdate: (n) => { from.current = n; setShown(n); } });
    return () => c.stop();
  }, [value, seen]);
  return <span ref={ref}>{value == null ? "—" : format(shown ?? 0)}</span>;
}

export function prefersReducedMotion() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
