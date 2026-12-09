import { useCallback, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { NS_COLOR, NS_KIND, type TagColor } from "./labels";

export function Tag({ color = "gray", children, className, title }: { color?: TagColor; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn("tag", className)} style={{ backgroundColor: `var(--tag-${color})`, color: `var(--tag-${color}-fg)` }}>{children}</span>;
}
export const NsTag = ({ kind, title }: { kind: string; title?: string }) => (
  <Tag color={NS_COLOR[kind] ?? "gray"} title={title}>{title ?? NS_KIND[kind] ?? kind}</Tag>
);

/* Anima page frame: crisp clean title, one sentence, actions on the right */
export function Page({ title, desc, actions, children, wide }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("mx-auto w-full px-5 pb-24 pt-7 md:px-10", wide ? "max-w-[1200px]" : "max-w-[1000px]")}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
          {desc && <p className="mt-1.5 max-w-[680px] text-[14.5px] text-muted-foreground">{desc}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="mt-6">{children}</div>
    </div>
  );
}

/* a quiet note: a rule on the left, no fill */
export function Callout({ icon, children, tone = "default", className }: { icon?: ReactNode; children: ReactNode; tone?: "default" | "yellow" | "blue" | "red"; className?: string }) {
  const rule = tone === "yellow" ? "border-[#d9a441]" : tone === "red" ? "border-destructive" : tone === "blue" ? "border-primary" : "border-border";
  return (
    <div className={cn("flex gap-2.5 border-l-2 py-1 pl-3.5 text-[13.5px] text-muted-foreground", rule, className)} role={tone === "red" ? "alert" : undefined}>
      {icon && <div className="mt-0.5 shrink-0 opacity-80">{icon}</div>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function H2({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return <div className={cn("mb-2.5 mt-9 flex items-baseline justify-between gap-3 border-b pb-2", className)}><h2 className="text-[16.5px] font-semibold tracking-[-0.01em]">{children}</h2>{right}</div>;
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground">{children}</kbd>
);

export const mono = "font-mono text-[11px] tracking-wide";
export const pill = "flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] transition-transform active:scale-[.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5";

export function ErrorNote({ error, className }: { error?: string | null; className?: string }) {
  if (!error) return null;
  return <Callout tone="red" className={cn("my-3 text-destructive", className)}>{error}</Callout>;
}

export function Empty({ title, children, className }: { title: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-2xl border border-dashed px-6 py-10 text-center", className)}>
      <div className="text-[15px]">{title}</div>
      {children && <div className="mt-1.5 text-[13.5px] text-muted-foreground">{children}</div>}
    </div>
  );
}

export const Loading = ({ children = "正在读取……" }: { children?: ReactNode }) => <p className="py-6 text-[13.5px] text-muted-foreground">{children}</p>;

/* busy + error state around one async action */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(); }
    catch (e) { setError((e as Error).message); return undefined; }
    finally { setBusy(false); }
  }, []);
  return { busy, error, run, setError };
}

/* the character's mark: its initial in a translucent ring, matching its pearl cocoon in the Soul Field */
export function CharMark({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full border font-light" aria-hidden
      style={{ width: size, height: size, borderColor: color + "99", color, fontSize: size * 0.42, boxShadow: `0 0 18px -6px ${color}` }}>{name.slice(0, 1)}</span>
  );
}
