import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useInView } from "motion/react";
import { cn } from "@/lib/utils";

export const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 520, damping: 40 } as const;

/* Segmented control: one choice among a few; the white pill slides to the chosen item */
export function Segmented<T extends string>({ id, items, value, onChange, size = "md", className }: {
  id: string; items: { k: T; l: ReactNode; icon?: ReactNode; title?: string }[]; value: T; onChange: (k: T) => void; size?: "sm" | "md" | "lg"; className?: string;
}) {
  const pad = size === "lg" ? "h-10 px-4 text-[14.5px]" : size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-8 px-3 text-[13.5px]";
  return (
    <div role="tablist" className={cn("inline-flex max-w-full overflow-x-auto no-sb rounded-xl bg-muted p-1", className)}>
      {items.map((it) => {
        const on = it.k === value;
        return (
          <button key={it.k} role="tab" aria-selected={on} title={it.title} onClick={() => onChange(it.k)}
            className={cn("relative flex shrink-0 items-center gap-1.5 rounded-lg transition-colors [&_svg]:size-4", pad, on ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {on && <motion.span layoutId={`seg-${id}`} className="absolute inset-0 rounded-lg bg-[var(--pill)] shadow-[inset_0_1px_0_var(--hi),0_1px_3px_rgba(10,20,40,.12)]" transition={SPRING} />}
            <span className="relative flex items-center gap-1.5">{it.icon}{it.l}</span>
          </button>
        );
      })}
    </div>
  );
}

/* Underline tabs: sections of one page; the underline slides */
export function UTabs<T extends string>({ id, items, value, onChange }: { id: string; items: readonly (readonly [T, ReactNode])[]; value: T; onChange: (k: T) => void }) {
  return (
    <div role="tablist" className="no-sb flex gap-1 overflow-x-auto border-b">
      {items.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={cn("relative shrink-0 px-2.5 pb-2.5 text-[14px] transition-colors", value === k ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {l}
          {value === k && <motion.span layoutId={`tab-${id}`} className="absolute inset-x-1 -bottom-px h-[2px] rounded-full bg-primary" transition={SPRING} />}
        </button>
      ))}
    </div>
  );
}

/* Number that counts up when it first appears, and glides when it changes */
export function Num({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  useEffect(() => {
    const c = animate(prev.current, value, { duration: 0.9, ease: EASE, onUpdate: (v) => { if (ref.current) ref.current.textContent = v.toFixed(decimals); } });
    prev.current = value; return () => c.stop();
  }, [value, decimals]);
  return <span ref={ref} className="tabular-nums">{(0).toFixed(decimals)}</span>;
}

/* Fade-and-rise when scrolled into view; i staggers siblings */
export function Reveal({ children, i = 0, className, as = "div" }: { children: ReactNode; i?: number; className?: string; as?: "div" | "li" | "section" }) {
  const C = motion[as];
  return (
    <C className={className} initial={{ opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.45, ease: EASE, delay: Math.min(i, 12) * 0.045 }}>{children}</C>
  );
}

/* Bar that grows to its value */
export function Bar({ pct, color, className, delay = 0 }: { pct: number; color: string; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true });
  return <motion.div ref={ref} className={className} style={{ background: color }} initial={{ width: 0 }} animate={{ width: seen ? `${pct}%` : 0 }} transition={{ duration: 0.8, ease: EASE, delay }} />;
}

export function useMounted() { const [m, setM] = useState(false); useEffect(() => { const t = requestAnimationFrame(() => setM(true)); return () => cancelAnimationFrame(t); }, []); return m; }
