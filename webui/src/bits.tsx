import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useGlide } from "./feel";
import { NS_COLOR, NS_KIND, type TagColor } from "./labels";

export function Tag({ color = "gray", children, className, title }: { color?: TagColor; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn("tag", className)} style={{ backgroundColor: `var(--tag-${color})`, color: `var(--tag-${color}-fg)` }}>{children}</span>;
}
export const NsTag = ({ kind, title }: { kind: string; title?: string }) => (
  <Tag color={NS_COLOR[kind] ?? "gray"} title={title}>{title ?? NS_KIND[kind] ?? kind}</Tag>
);

/* Pages that belong to one place share a header and tabs. Inside such a frame
   a page keeps only its one-line description and its own actions. */
const Framed = createContext(false);
/* A page can put one control of its own at the end of the tabs. */
const Slot = createContext<HTMLElement | null>(null);
export const useFrameSlot = () => useContext(Slot);
export type FrameTab = { key: string; label: string; icon: ReactNode; to: string; badge?: number };

export function Frame({ lead, title, note, desc, actions, tabs, tools, active, children }: {
  lead?: ReactNode; title: string; note?: ReactNode; desc?: ReactNode; actions?: ReactNode;
  tabs: FrameTab[]; tools?: FrameTab[]; active: string; children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const nav = bar.current, tab = nav?.querySelector<HTMLElement>("[aria-current]");
    if (nav && tab) nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [active]);
  useGlide("tabs/" + tabs.map(t => t.key).join(), bar, active, "::after");
  return <Framed.Provider value={true}>
    <header className="page frame-head">
      {lead}
      <div className="frame-title">
        <h1 title={title}><span>{title}</span>{note}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="frame-actions">{actions}</div>}
    </header>
    <div className="frame-bar">
      <nav ref={bar} className="page frame-tabs no-sb" aria-label={title + "的页面"}>
        {[...tabs, ...(tools ?? [])].map((t, i) => <a key={t.key} href={"#/" + t.to} aria-current={t.key === active ? "page" : undefined}
          data-tool={i >= tabs.length || undefined}>
          {t.label}{!!t.badge && <i>{t.badge}</i>}
        </a>)}
      </nav>
      <div className="frame-slot" ref={setSlot}/>
    </div>
    <Slot.Provider value={slot}>{children}</Slot.Provider>
  </Framed.Provider>;
}

export function Page({ title, desc, bar, actions, children }: {
  title: ReactNode; desc?: ReactNode; bar?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  const framed = useContext(Framed);
  return <div className="page page-body">
    <div className="page-head" data-framed={framed || undefined}>
      <div>
        {framed ? <h2 className="sr-only">{title}</h2> : <h1>{title}</h1>}
        {desc && <p>{desc}</p>}{bar}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
    {children}
  </div>;
}

/* One block of a page: a heading, an optional action, then plain content. */
export function Block({ id, title, hint, action, children, tile, className = "" }: {
  id?: string; tile?: "warm" | "gold" | "rose" | "leaf" | "sky"; title: ReactNode; hint?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string;
}) {
  return <section id={id} className={"part " + className} data-tile={tile}>
    <header><h2>{title}</h2>{action}</header>
    {hint && <p className="part-hint">{hint}</p>}
    {children}
  </section>;
}

export function Level({ value, label }: { value: number; label: string }) {
  return <span className="level" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><i style={{ width: value + "%" }}/></span>;
}

/* A quiet note on a plain tint. */
export function Callout({ icon, children, tone = "default", className }: { icon?: ReactNode; children: ReactNode; tone?: "default" | "yellow" | "blue" | "red"; className?: string }) {
  const tint = tone === "yellow" ? "bg-[var(--tag-yellow)]" : tone === "red" ? "bg-[var(--tag-red)]" : "bg-[var(--wash)]";
  return (
    <div className={cn("flex gap-2.5 rounded-xl px-4 py-3 text-[13.5px] text-muted-foreground", tint, className)} role={tone === "red" ? "alert" : undefined}>
      {icon && <div className="mt-0.5 shrink-0 opacity-80">{icon}</div>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function H2({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return <div className={cn("mb-3 mt-9 flex flex-wrap items-center justify-between gap-x-4 gap-y-1", className)}>
    <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{children}</h2>{right}
  </div>;
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground">{children}</kbd>
);

export const mono = "font-mono text-[11px] tracking-wide";
export const pill = "flex h-9 items-center gap-1.5 rounded-md px-4 text-[13.5px] transition-transform active:scale-[.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5";

export function ErrorNote({ error, className }: { error?: string | null; className?: string }) {
  if (!error) return null;
  return <Callout tone="red" className={cn("my-3 text-destructive", className)}>{error}</Callout>;
}

export function Empty({ title, children, className }: { title: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-2xl bg-muted px-6 py-10 text-center", className)}>
      <div className="text-[15px] font-medium">{title}</div>
      {children && <div className="mt-1.5 text-[13.5px] text-muted-foreground">{children}</div>}
    </div>
  );
}

export const Loading = ({ children = "正在读取……" }: { children?: ReactNode }) => <div role="status" className="late waiting"><span className="sr-only">{children}</span><i/><i/><i/></div>;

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
