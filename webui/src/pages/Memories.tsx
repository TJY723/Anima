import { useMemo, useState } from "react";
import { ArrowRight, CalendarRange, Lock, LockOpen, Plus, Search, Shapes, Table2, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Memory } from "../api";
import { useApp, type MemView } from "../store";
import { Bar, EASE, Num, Segmented } from "../motion";
import { Callout, Empty, NsTag, Tag, mono } from "../bits";
import { EPISTEMIC, IMP_NAMES, KIND, TEMPORAL, fmtTime, kindLabel, memDate, memWhen, memYear, toDots } from "../labels";
import { MemTags } from "./Peek";

const VIEWS: { k: MemView; l: string; icon: React.ReactNode }[] = [
  { k: "years", l: "时光", icon: <CalendarRange /> },
  { k: "kinds", l: "类别", icon: <Shapes /> },
  { k: "table", l: "全部", icon: <Table2 /> },
];
const GUESS = (m: Memory) => m.epistemic === "ai_inferred" || m.epistemic === "speculative";
type Filter = { kind?: string; year?: number };

export default function Memories() {
  const { mems, route, go, setCreating } = useApp();
  const view = route.page === "memories" ? route.view : "years";
  const [filter, setFilter] = useState<Filter>({});
  const n = (f: (m: Memory) => boolean) => mems.filter(f).length;
  const toTable = (f: Filter) => { setFilter(f); go("memories/table"); };
  return (
    <div className="mx-auto w-full max-w-[1360px] px-5 pb-24 pt-7 md:px-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-light leading-tight tracking-[-0.02em]"><Num value={mems.length} /> 条记忆</h1>
          <p className="mt-1.5 max-w-[640px] text-[14px] text-muted-foreground">每次修改都会留下版本。AI 推断和猜测会单独标出；已过期的记忆召回时默认跳过。</p>
        </div>
        <Button onClick={() => setCreating(true)}><Plus />新建记忆</Button>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted-foreground">
        <span>常驻 <b className="font-medium text-foreground">{n((m) => !!m.pinned)}</b></span>
        <span>已锁定 <b className="font-medium text-foreground">{n((m) => !!m.locked)}</b></span>
        <span>未经确认 <b className="font-medium text-foreground">{n(GUESS)}</b></span>
        <span>已过期 <b className="font-medium text-foreground">{n((m) => m.temporal === "expired")}</b></span>
      </div>

      <div className="sticky top-0 z-20 -mx-5 mt-5 flex flex-wrap items-center gap-3 bg-background/95 px-5 py-2.5 md:-mx-10 md:px-10">
        <Segmented id="memview" size="lg" value={view} onChange={(k) => go(`memories/${k}`)} items={VIEWS.map((v) => ({ k: v.k, l: v.l, icon: v.icon }))} />
      </div>
      {mems.length === 0 ? (
        <Empty title="还没有记忆" className="mt-6">
          可以手动新建。导入的聊天记录会保存在时间线里；从对话中自动提取记忆的功能还没有实现。
          <div className="mt-4 flex justify-center gap-2"><Button size="sm" onClick={() => setCreating(true)}><Plus />新建记忆</Button><Button size="sm" variant="outline" onClick={() => go("import")}>导入聊天记录</Button></div>
        </Empty>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div key={view} className="mt-4" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.28, ease: EASE }}>
            {view === "years" && <Years onAll={(year) => toTable({ year })} />}
            {view === "kinds" && <Kinds onAll={(kind) => toTable({ kind })} />}
            {view === "table" && <MemTable filter={filter} setFilter={setFilter} />}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}

/* 时光: pick a year on the left, read it month by month on the right */
function Years({ onAll }: { onAll: (year: number) => void }) {
  const { mems, setPeek } = useApp();
  const years = useMemo(() => {
    const by = new Map<number, Memory[]>();
    for (const m of mems) { const y = memYear(m); by.set(y, [...(by.get(y) ?? []), m]); }
    return [...by.entries()].sort((a, b) => b[0] - a[0]);
  }, [mems]);
  const [year, setYear] = useState(years[0][0]);
  const list = years.find(([y]) => y === year)?.[1] ?? [];
  const peak = Math.max(...years.map(([, l]) => l.length));
  const months = Array.from({ length: 12 }, (_, i) => list.filter((m) => memWhen(m).getMonth() === i)).map((l, i) => [i + 1, l] as const).filter(([, l]) => l.length).reverse();
  return (
    <div className="grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
      <ol className="flex flex-col lg:sticky lg:top-20 lg:self-start">
        {years.map(([y, l], i) => (
          <li key={y}>
            <button onClick={() => setYear(y)} aria-current={y === year} className={cn("grid w-full grid-cols-[52px_1fr_36px] items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors", y === year ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)]" : "hover:bg-hover")}>
              <span className={cn("font-mono text-[13px]", y === year ? "text-foreground" : "text-muted-foreground")}>{y}</span>
              <span className="h-1 rounded-full bg-border"><Bar className="h-1 rounded-full" pct={(l.length / peak) * 100} color="var(--primary)" delay={i * 0.05} /></span>
              <span className="text-right font-mono text-[12px] tabular-nums text-muted-foreground">{l.length}</span>
            </button>
          </li>
        ))}
        <p className="px-3 pt-2 text-[12px] text-faint">按发生日期归年；没填发生日期的按记录时间。</p>
      </ol>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b pb-2.5">
          <h2 className="text-[20px] font-light">{year} · 这一年留下了 {list.length} 条</h2>
          <button onClick={() => onAll(year)} className="flex items-center gap-1 text-[13px] text-primary hover:underline">在表格中整理<ArrowRight className="size-3.5" /></button>
        </div>
        {months.map(([mo, l]) => (
          <section key={mo} className="mt-6">
            <h3 className={cn(mono, "mb-2 text-muted-foreground")}>{year}.{String(mo).padStart(2, "0")} · {l.length} 条</h3>
            <ul className="flex flex-col">
              {[...l].sort((a, b) => memDate(b).localeCompare(memDate(a))).map((m) => (
                <li key={m.id}>
                  <button onClick={() => setPeek(m.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-dashed py-2.5 text-left last:border-0 hover:bg-hover/50">
                    <span className={cn("text-[15px] leading-relaxed", m.temporal === "expired" && "text-muted-foreground line-through decoration-border")}>{m.content}</span>
                    <span className="flex items-center gap-1.5 pt-1"><MemTags m={m} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/* 类别: one block per kind, the most important ones first */
function Kinds({ onAll }: { onAll: (kind: string) => void }) {
  const { mems, setPeek } = useApp();
  const groups = useMemo(() => {
    const by = new Map<string, Memory[]>();
    for (const m of mems) by.set(m.kind, [...(by.get(m.kind) ?? []), m]);
    return [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [mems]);
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {groups.map(([k, l]) => {
        const top = [...l].sort((a, b) => b.importance - a.importance || memDate(b).localeCompare(memDate(a))).slice(0, 4);
        return (
          <section key={k} className="flex flex-col rounded-2xl border bg-card p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-[20px] font-light">{kindLabel(k)}</h2>
              <span className={cn(mono, "text-muted-foreground")}>{l.length} 条 · 常驻 {l.filter((m) => m.pinned).length}</span>
            </div>
            <ul className="mt-3 flex flex-1 flex-col">
              {top.map((m) => (
                <li key={m.id}>
                  <button onClick={() => setPeek(m.id)} className="flex w-full items-start gap-2.5 border-t py-2.5 text-left text-[14px] leading-snug hover:text-primary">
                    <span className="mt-1.5 inline-flex shrink-0 gap-[2px]" aria-label={`重要度 ${IMP_NAMES[toDots(m.importance)]}`}>
                      {[1, 2, 3, 4, 5].map((d) => <span key={d} className="size-[5px] rounded-full" style={{ background: d <= toDots(m.importance) ? "var(--foreground)" : "var(--border)" }} />)}
                    </span>
                    <span className="line-clamp-2">{m.content}</span>
                  </button>
                </li>
              ))}
            </ul>
            {l.length > top.length && <button onClick={() => onAll(k)} className="mt-2 flex items-center gap-1 self-start text-[13px] text-primary hover:underline">看全部 {l.length} 条<ArrowRight className="size-3.5" /></button>}
          </section>
        );
      })}
    </div>
  );
}

type Sort = "created" | "date" | "importance";
const SORTS: Record<Sort, string> = { created: "记录时间（新到旧）", date: "发生时间（新到旧）", importance: "重要度（高到低）" };
const STATES: Record<string, string> = { all: "全部", guess: "未经确认", pinned: "常驻", locked: "已锁定", expired: "已过期" };

function MemTable({ filter, setFilter }: { filter: Filter; setFilter: (f: Filter) => void }) {
  const { mems, namespaces, setPeek, reload } = useApp();
  const [ns, setNs] = useState("all");
  const [state, setState] = useState("all");
  const [sort, setSort] = useState<Sort>("created");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [limit, setLimit] = useState(200);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = filter.kind ?? "all", year = filter.year ? String(filter.year) : "all";
  const years = [...new Set(mems.map(memYear))].sort((a, b) => b - a);
  const kinds = [...new Set(mems.map((m) => m.kind))];
  const list = useMemo(() => {
    let l = mems;
    if (ns !== "all") l = l.filter((m) => m.namespace_id === ns);
    if (kind !== "all") l = l.filter((m) => m.kind === kind);
    if (year !== "all") l = l.filter((m) => String(memYear(m)) === year);
    if (state === "guess") l = l.filter(GUESS);
    if (state === "pinned") l = l.filter((m) => !!m.pinned);
    if (state === "locked") l = l.filter((m) => !!m.locked);
    if (state === "expired") l = l.filter((m) => m.temporal === "expired");
    const t = q.trim().toLowerCase(); if (t) l = l.filter((m) => m.content.toLowerCase().includes(t));
    const key: Record<Sort, (m: Memory) => string | number> = { created: (m) => m.created_at, date: (m) => memDate(m), importance: (m) => m.importance };
    return [...l].sort((a, b) => { const x = key[sort](a), y = key[sort](b); return x < y ? 1 : x > y ? -1 : 0; });
  }, [mems, ns, kind, year, state, q, sort]);
  const shown = list.slice(0, limit);

  const bulk = async (label: string, fn: (id: string) => Promise<unknown>) => {
    setBusy(true); let ok = 0; const fails: string[] = [];
    for (const id of sel) { try { await fn(id); ok++; } catch (e) { fails.push((e as Error).message); } }
    setBusy(false); setSel([]); setConfirmDel(false); await reload();
    if (fails.length) toast.error(`${label}：成功 ${ok} 条，失败 ${fails.length} 条`, { description: fails[0] }); else toast(`已${label} ${ok} 条记忆`);
  };
  const Pick = ({ v, set, opts, label }: { v: string; set: (v: string) => void; opts: Record<string, string>; label: string }) => (
    <Select value={v} onValueChange={set}>
      <SelectTrigger size="sm" className={cn("h-8 gap-1.5", v !== "all" && "border-primary/50 text-primary")}><span className="text-muted-foreground">{label}</span><SelectValue /></SelectTrigger>
      <SelectContent>{Object.entries(opts).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
    </Select>
  );
  const toggleSel = (id: string, v: boolean) => setSel((x) => (v ? [...x, id] : x.filter((y) => y !== id)));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Pick label="空间" v={ns} set={setNs} opts={{ all: "全部", ...Object.fromEntries(namespaces.map((n) => [n.id, n.title])) }} />
        <Pick label="类型" v={kind} set={(v) => setFilter({ ...filter, kind: v === "all" ? undefined : v })} opts={{ all: "全部", ...Object.fromEntries(kinds.map((k) => [k, KIND[k] ?? k])) }} />
        <Pick label="年份" v={year} set={(v) => setFilter({ ...filter, year: v === "all" ? undefined : +v })} opts={{ all: "全部", ...Object.fromEntries(years.map((y) => [String(y), String(y)])) }} />
        <Pick label="状态" v={state} set={setState} opts={STATES} />
        <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
          <SelectTrigger size="sm" className="h-8 gap-1.5"><span className="text-muted-foreground">排序</span><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(SORTS) as Sort[]).map((k) => <SelectItem key={k} value={k}>{SORTS[k]}</SelectItem>)}</SelectContent>
        </Select>
        <label className="ml-auto flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-muted-foreground focus-within:border-primary/50">
          <Search className="size-4" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索内容" aria-label="搜索记忆内容" className="w-36 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground" />
        </label>
      </div>

      <ul className="mt-4 md:hidden">
        {shown.map((m) => (
          <li key={m.id} className="flex items-start gap-3 border-b py-3">
            <Checkbox className="mt-1" aria-label="选择" checked={sel.includes(m.id)} onCheckedChange={(v) => toggleSel(m.id, !!v)} />
            <button onClick={() => setPeek(m.id)} className="min-w-0 flex-1 text-left">
              <span className="block text-[15.5px] leading-relaxed">{m.content}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5"><MemTags m={m} /><span className="text-[12.5px] text-faint">{memDate(m).slice(0, 10)}</span></span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-4 hidden overflow-x-auto rounded-xl border md:block">
        <table className="w-full min-w-[960px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b bg-muted/60 text-left text-[12.5px] text-muted-foreground [&>th]:h-10 [&>th]:px-3 [&>th]:font-medium">
              <th className="w-10"><Checkbox aria-label="全选当前列表" checked={sel.length > 0 && sel.length === shown.length} onCheckedChange={(v) => setSel(v ? shown.map((m) => m.id) : [])} /></th>
              <th>内容</th><th className="w-[130px]">空间</th><th className="w-[70px]">类型</th><th className="w-[90px]">可信度</th><th className="w-[80px]">时间状态</th><th className="w-[84px]">重要度</th><th className="w-[100px]">发生</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} onClick={() => setPeek(m.id)} className={cn("cursor-pointer border-b transition-colors last:border-0 hover:bg-hover/50 [&>td]:px-3 [&>td]:py-2.5", sel.includes(m.id) && "bg-primary/[.06]")}>
                <td onClick={(e) => e.stopPropagation()}><Checkbox aria-label="选择" checked={sel.includes(m.id)} onCheckedChange={(v) => toggleSel(m.id, !!v)} /></td>
                <td><span className="flex items-center gap-2"><span className={cn("line-clamp-1 text-[15px]", m.temporal === "expired" && "text-muted-foreground")}>{m.content}</span>{!!m.locked && <Lock className="size-3.5 shrink-0 text-faint" aria-label="已锁定" />}{!!m.pinned && <Tag color="blue">常驻</Tag>}</span></td>
                <td><NsTag kind={m.namespace_kind ?? ""} title={m.namespace_title} /></td>
                <td className="text-muted-foreground">{kindLabel(m.kind)}</td>
                <td>{GUESS(m) ? <Tag color="yellow">{EPISTEMIC[m.epistemic]}</Tag> : <span className="text-muted-foreground">{EPISTEMIC[m.epistemic]}</span>}</td>
                <td className="text-muted-foreground">{TEMPORAL[m.temporal] ?? m.temporal}</td>
                <td><span className="inline-flex gap-[3px]" aria-label={`重要度 ${IMP_NAMES[toDots(m.importance)]}`}>{[1, 2, 3, 4, 5].map((d) => <span key={d} className="size-[7px] rounded-full" style={{ background: d <= toDots(m.importance) ? "var(--foreground)" : "var(--border)" }} />)}</span></td>
                <td className="whitespace-nowrap text-[13px] text-muted-foreground">{fmtTime(memDate(m), false)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <div className="py-12 text-center text-muted-foreground">没有符合条件的记忆。</div>}
      </div>
      <div className="flex items-center gap-3 pt-2 text-[13px] text-faint">
        共 {list.length} 条{list.length > limit && <>，显示前 {limit} 条 <button onClick={() => setLimit(limit + 200)} className="text-primary hover:underline">再显示 200 条</button></>}
      </div>

      <AnimatePresence>{sel.length > 0 && (
        <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
          className="fixed bottom-6 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center gap-1 rounded-xl border bg-popover p-1.5 shadow-[0_8px_30px_rgba(15,15,15,.16)]">
          {!confirmDel ? (<>
            <span className="px-2 text-[13.5px] text-primary">已选 {sel.length} 条</span>
            <div className="mx-1 h-5 w-px bg-border" />
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk("锁定", (id) => api.put(`/memories/${id}/lock`, { locked: true }))}><Lock />锁定</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk("解除锁定", (id) => api.put(`/memories/${id}/lock`, { locked: false }))}><LockOpen />解锁</Button>
            <Button variant="ghost" size="sm" disabled={busy} className="text-destructive hover:text-destructive" onClick={() => setConfirmDel(true)}><Trash2 />删除</Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label="取消选择" onClick={() => setSel([])}><X /></Button>
          </>) : (
            <Callout tone="red" className="mx-2 my-1">删除这 {sel.length} 条？所有角色会立刻读不到；当前版本还没有在界面里恢复的入口。
              <div className="mt-2 flex gap-2"><Button size="sm" variant="destructive" disabled={busy} onClick={() => void bulk("删除", (id) => api.del(`/memories/${id}`))}>确认删除</Button><Button size="sm" variant="outline" onClick={() => setConfirmDel(false)}>取消</Button></div>
            </Callout>
          )}
        </motion.div>
      )}</AnimatePresence>
    </div>
  );
}
