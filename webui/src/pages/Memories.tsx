import { useEffect, useMemo, useState } from "react";
import { ArchiveRestore, ArrowRight, CalendarRange, Clock, Cpu, Lock, LockOpen, Merge, Pin, Plus, RefreshCw, Search, Sparkles, Table2, Trash2, User, Users, X } from "lucide-react";
import { toast } from "sonner";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Digest, type Memory } from "../api";
import { useApp, type MemView } from "../store";
import { Bar, EASE, Num, Segmented } from "../motion";
import { Callout, CharMark, Empty, NsTag, Tag, mono, useAction } from "../bits";
import { EPISTEMIC, IMP_NAMES, KIND, TEMPORAL, fmtTime, kindLabel, memDate, memWhen, memYear, platformLabel, toDots } from "../labels";
import { MemTags } from "./Peek";
import { applyBatch, MergeDialog, offerUndo, RecycleBin, type MemoryAction } from "./MemoryTools";

const VIEWS: { k: MemView; l: string; icon: React.ReactNode }[] = [
  { k: "owners", l: "按归属", icon: <Users /> },
  { k: "years", l: "时光", icon: <CalendarRange /> },
  { k: "table", l: "全部", icon: <Table2 /> },
];
const GUESS = (m: Memory) => m.epistemic === "ai_inferred" || m.epistemic === "speculative";
type Filter = { kind?: string; year?: number; platform?: string };

export default function Memories() {
  const { mems, route, go, setCreating } = useApp();
  const view = route.page === "memories" ? route.view : "owners";
  const initialSubject = route.page === "memories" ? route.subject : undefined;
  const [filter, setFilter] = useState<Filter>({});
  const [trash, setTrash] = useState(false);
  const n = (f: (m: Memory) => boolean) => mems.filter(f).length;
  const toTable = (f: Filter) => { setFilter(f); go("memories/table"); };

  return (
    <div className="mx-auto w-full max-w-[1360px] px-5 pb-24 pt-7 md:px-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-light leading-tight tracking-[-0.02em]"><Num value={mems.length} /> 条记忆</h1>
          <p className="mt-1.5 max-w-[640px] text-[14px] text-muted-foreground">
            按归属看谁记住了什么。在「全部」里勾选多条，就能一起整理。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setTrash(true)}><ArchiveRestore />回收站</Button>
          <Button onClick={() => setCreating(true)}><Plus />新建记忆</Button>
        </div>
        {trash && <RecycleBin close={() => setTrash(false)} />}
      </div>
      <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted-foreground">
        <span>常驻 <b className="font-medium text-foreground">{n((m) => !!m.pinned)}</b></span>
        <span>已锁定 <b className="font-medium text-foreground">{n((m) => !!m.locked)}</b></span>
        <span>已过期 <b className="font-medium text-foreground">{n((m) => m.temporal === "expired")}</b></span>
      </div>

      <div className="sticky top-0 z-20 -mx-5 mt-5 flex flex-wrap items-center gap-3 bg-background/95 px-5 py-2.5 md:-mx-10 md:px-10">
        <Segmented id="memview" size="lg" value={view} onChange={(k) => go(`memories/${k}`)} items={VIEWS.map((v) => ({ k: v.k, l: v.l, icon: v.icon }))} />
      </div>

      {mems.length === 0 ? (
        <Empty title="还没有记忆" className="mt-6">
          先手动记一条，或连接常用的 AI。导入聊天记录后，可以在整理页核对提取结果。
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button size="sm" onClick={() => go("vessels")}>前往容器中心</Button>
            <Button size="sm" variant="outline" onClick={() => go("import")}>导入聊天记录</Button>
            <Button size="sm" variant="ghost" onClick={() => setCreating(true)}><Plus />手动记一条</Button>
          </div>
        </Empty>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div key={view} className="mt-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.24, ease: EASE }}>
            {view === "owners" && <Owners initialSubject={initialSubject} />}
            {view === "years" && <Years onAll={(year) => toTable({ year })} />}
            {view === "table" && <MemTable filter={filter} setFilter={setFilter} />}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}

/* 按归属: the clearest, calmest way to read memories — Me vs each Character (about-me / self-lore) vs each Tool/Agent */
function Owners({ initialSubject }: { initialSubject?: string }) {
  const { mems, chars, agents, digests, overview, charColor, agentColor, setPeek, reload, go } = useApp();
  const [selected, setSelected] = useState<string>(initialSubject ?? "global");
  const [platform, setPlatform] = useState<string>("all");
  const act = useAction();

  useEffect(() => {
    if (initialSubject) setSelected(initialSubject);
  }, [initialSubject]);

  const globalMems = useMemo(
    () => mems.filter((m) => m.namespace_id === overview.global_namespace_id),
    [mems, overview.global_namespace_id],
  );
  const char = chars.find((c) => c.id === selected);
  const agent = agents.find((a) => a.id === selected);
  const isGlobal = !char && !agent;

  const platforms = useMemo(() => {
    const s = new Set<string>();
    for (const m of mems) s.add((m.source_platform || "manual").replace(/^import:/, ""));
    return [...s].sort();
  }, [mems]);

  const filterPlat = (list: Memory[]) =>
    platform === "all"
      ? list
      : list.filter((m) => ((m.source_platform || "manual").replace(/^import:/, "")) === platform);

  const aboutMeMems = filterPlat(globalMems);
  const charAboutMe = char ? filterPlat(mems.filter((m) => m.namespace_id === char.character_namespace_id)) : [];
  const charSelfLore = char ? filterPlat(mems.filter((m) => m.namespace_id === char.self_namespace_id)) : [];
  const agentMems = agent ? filterPlat(mems.filter((m) => m.namespace_id === agent.namespace_id)) : [];

  const digestKey = isGlobal ? "global" : char ? char.id : agent!.id;
  const scopeKind: "global" | "character" | "agent" = isGlobal ? "global" : char ? "character" : "agent";
  const digest: Digest | undefined = digests[digestKey];

  const refreshDigest = async () => {
    const d = await act.run(() =>
      api.post<Digest>("/digests/refresh", {
        scope_kind: scopeKind,
        scope_id: digestKey,
        use_llm: true,
        force: true,
      })
    );
    if (d) {
      toast(d.generated_by === "llm" ? "已用模型刷新自动摘要" : "已刷新本地摘要");
      await reload();
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[248px_minmax(0,1fr)]">
      {/* Left quiet subject selector */}
      <aside className="flex flex-col gap-5 lg:sticky lg:top-20 lg:self-start">
        <div>
          <div className={cn(mono, "mb-1.5 px-3 text-faint")}>公用现实</div>
          <button
            onClick={() => setSelected("global")}
            aria-current={isGlobal ? "true" : undefined}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[14px] transition-colors",
              isGlobal ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)] text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
            )}
          >
            <User className="size-4 shrink-0" />
            <span className="flex-1 truncate">关于我</span>
            <span className="font-mono text-[12px] tabular-nums text-faint">{globalMems.length}</span>
          </button>
        </div>

        <div>
          <div className={cn(mono, "mb-1.5 flex items-center justify-between px-3 text-faint")}>
            <span>对话角色</span>
            <span>{chars.length}</span>
          </div>
          {chars.length === 0 ? (
            <p className="px-3 text-[12.5px] text-faint">暂无角色</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {chars.map((c) => {
                const cnt = mems.filter((m) => m.namespace_id === c.character_namespace_id || m.namespace_id === c.self_namespace_id).length;
                const on = selected === c.id;
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => setSelected(c.id)}
                      aria-current={on ? "true" : undefined}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] transition-colors",
                        on ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)] text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
                      )}
                    >
                      <CharMark name={c.name} color={charColor(c.id)} size={22} />
                      <span className="flex-1 truncate">{c.name}</span>
                      <span className="font-mono text-[12px] tabular-nums text-faint">{cnt}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <div className={cn(mono, "mb-1.5 flex items-center justify-between px-3 text-faint")}>
            <span>工具与 Agent</span>
            <button onClick={() => go("vessels")} className="text-primary hover:underline">管理</button>
          </div>
          {agents.length === 0 ? (
            <button onClick={() => go("vessels")} className="px-3 text-left text-[12.5px] text-faint hover:text-primary">
              接入 MCP 或插件后自动出现 →
            </button>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {agents.map((a) => {
                const cnt = mems.filter((m) => m.namespace_id === a.namespace_id).length;
                const on = selected === a.id;
                return (
                  <li key={a.id}>
                    <button
                      onClick={() => setSelected(a.id)}
                      aria-current={on ? "true" : undefined}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] transition-colors",
                        on ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)] text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
                      )}
                    >
                      <span className="grid size-[22px] shrink-0 place-items-center rounded-md border" style={{ borderColor: agentColor(a.id) + "99", color: agentColor(a.id) }}>
                        <Cpu className="size-3" />
                      </span>
                      <span className="flex-1 truncate">{a.name}</span>
                      <span className="font-mono text-[12px] tabular-nums text-faint">{cnt}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Right calm reading pane */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div>
            <h2 className="text-[21px] font-light">
              {isGlobal ? "关于我" : char ? char.name : agent!.name}
            </h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {isGlobal
                ? "所有被授权的角色和工具共同看到的现实画像。"
                : char
                  ? "清晰区分「TA 对我的记忆」与「TA 自己的设定」，不混为一谈。"
                  : `来自 ${platformLabel(agent!.platform)} · 专属工作偏好与上下文，${agent!.share_global ? "同时可读「关于我」" : "未开启读取「关于我」"}。`}
            </p>
          </div>

          {platforms.length > 1 && (
            <Select value={platform} onValueChange={setPlatform}>
              <SelectTrigger size="sm" aria-label="按来源平台筛选" className="h-8 w-auto gap-1.5">
                <span className="text-muted-foreground">来源</span><SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部平台</SelectItem>
                {platforms.map((p) => <SelectItem key={p} value={p}>{platformLabel(p)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>

        {/* Auto-Digest summary card: one calm glance, zero manual digging */}
        {digest && digest.memory_count > 0 && (
          <section className="mt-4 rounded-2xl border bg-card/85 px-5 py-4">
            <div className="flex items-center justify-between gap-2 text-[12px] text-faint">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-primary" />
                自动总结 · {digest.generated_by === "llm" ? "模型归纳" : "本地汇总"}
              </span>
              <button
                disabled={act.busy}
                onClick={() => void refreshDigest()}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw className={cn("size-3", act.busy && "animate-spin")} />更新摘要
              </button>
            </div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-foreground">{digest.summary}</p>
            {digest.highlights.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {digest.highlights.map((h) => (
                  <span key={h} className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] text-muted-foreground">
                    {h}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Crisp, uncluttered lists */}
        {isGlobal && (
          <MemorySection
            title="关于我的现实记忆"
            count={aboutMeMems.length}
            empty="当前筛选下还没有公用记忆。"
            items={aboutMeMems}
            onPeek={setPeek}
          />
        )}

        {char && (
          <>
            <MemorySection
              title={`${char.name} 对我的记忆`}
              hint="你们之间的共同经历、约定与专属话题"
              count={charAboutMe.length}
              empty={`还没有记录「${char.name} 对我的记忆」。`}
              items={charAboutMe}
              onPeek={setPeek}
            />
            <MemorySection
              title={`${char.name} 自己的记忆与设定`}
              hint="仅属于角色自身的背景、习惯或虚构世界，不当作现实"
              count={charSelfLore.length}
              empty={`还没有记录「${char.name} 自己的设定」。`}
              items={charSelfLore}
              onPeek={setPeek}
            />
          </>
        )}

        {agent && (
          <MemorySection
            title={`${agent.name} 对我的记忆`}
            hint="此工具 / 插件在交互中沉淀的偏好与上下文"
            count={agentMems.length}
            empty={`「${agent.name}」还没有写入任何专属记忆。`}
            items={agentMems}
            onPeek={setPeek}
          />
        )}
      </div>
    </div>
  );
}

function MemorySection({
  title,
  hint,
  count,
  empty,
  items,
  onPeek,
}: {
  title: string;
  hint?: string;
  count: number;
  empty: string;
  items: Memory[];
  onPeek: (id: string) => void;
}) {
  const [limit, setLimit] = useState(80);
  useEffect(() => setLimit(80), [title, items[0]?.namespace_id]);
  return (
    <section className="mt-7">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 border-b pb-1.5">
        <h3 className="text-[15px] font-medium">
          {title} <span className="ml-1 font-mono text-[12px] font-normal text-faint">{count}</span>
        </h3>
        {hint && <span className="text-[12px] text-faint">{hint}</span>}
      </div>
      {items.length === 0 ? (
        <p className="py-3 text-[13.5px] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-dashed">
          {items.slice(0, limit).map((m) => (
            <li key={m.id}>
              <button
                onClick={() => onPeek(m.id)}
                className="flex w-full items-baseline gap-3 py-2.5 text-left transition-colors hover:bg-hover/40"
              >
                <span className={cn("min-w-0 flex-1 text-[15px] leading-relaxed", m.temporal === "expired" && "text-muted-foreground line-through decoration-border")}>
                  {m.content}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[12px] text-faint">
                  {!!m.pinned && <Pin className="size-3 text-primary" aria-label="常驻" />}
                  {!!m.locked && <Lock className="size-3" aria-label="已锁定" />}
                  <span>{platformLabel(m.source_platform)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.length > limit && <Button size="sm" variant="link" onClick={() => setLimit(limit + 80)}>
        继续查看 · 还有 {items.length - limit} 条
      </Button>}
    </section>
  );
}

/* 时光: pick a year on the left, read it month by month on the right */
function Years({ onAll }: { onAll: (year: number) => void }) {
  const { mems, setPeek } = useApp();
  const years = useMemo(() => {
    const by = new Map<number, Memory[]>();
    for (const m of mems) {
      const y = memYear(m);
      const group = by.get(y);
      if (group) group.push(m);
      else by.set(y, [m]);
    }
    return [...by.entries()].sort((a, b) => b[0] - a[0]);
  }, [mems]);
  const [chosen, setYear] = useState(years[0][0]);
  const [limits, setLimits] = useState<Record<number, number>>({});
  const [year, list] = years.find(([y]) => y === chosen) ?? years[0];
  const peak = Math.max(...years.map(([, l]) => l.length));
  const months = useMemo(() => {
    const parts: Memory[][] = Array.from({ length: 12 }, () => []);
    for (const row of list) parts[memWhen(row).getMonth()]?.push(row);
    for (const part of parts) part.sort((a, b) => memDate(b).localeCompare(memDate(a)));
    return parts.map((l, i) => [i + 1, l] as const).filter(([, l]) => l.length).reverse();
  }, [list]);
  return (
    <div className="grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
      <ol className="flex flex-col lg:sticky lg:top-20 lg:self-start">
        {years.map(([y, l], i) => (
          <li key={y}>
            <button onClick={() => { setYear(y); setLimits({}); }} aria-current={y === year} className={cn("grid w-full grid-cols-[52px_1fr_36px] items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors", y === year ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)]" : "hover:bg-hover")}>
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
              {l.slice(0, limits[mo] ?? 40).map((m) => (
                <li key={m.id}>
                  <button onClick={() => setPeek(m.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-dashed py-2.5 text-left last:border-0 hover:bg-hover/50">
                    <span className={cn("text-[15px] leading-relaxed", m.temporal === "expired" && "text-muted-foreground line-through decoration-border")}>{m.content}</span>
                    <span className="flex items-center gap-2 pt-1 text-[12px] text-faint">
                      <span>{m.namespace_title ?? ""}</span>
                      <span>· {platformLabel(m.source_platform)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {l.length > (limits[mo] ?? 40) && <Button size="sm" variant="link"
              onClick={() => setLimits(v => ({ ...v, [mo]: (v[mo] ?? 40) + 80 }))}>
              继续查看 {mo} 月 · 还有 {l.length - (limits[mo] ?? 40)} 条
            </Button>}
          </section>
        ))}
      </div>
    </div>
  );
}

type Sort = "created" | "date" | "importance";
const SORTS: Record<Sort, string> = { created: "记录时间（新到旧）", date: "发生时间（新到旧）", importance: "重要度（高到低）" };
const STATES: Record<string, string> = { all: "全部", guess: "未经确认", pinned: "常驻", locked: "已锁定", expired: "已过期" };

function MemTable({ filter, setFilter }: { filter: Filter; setFilter: (f: Filter) => void }) {
  const { mems, namespaces, setPeek, reload } = useApp();
  const [ns, setNs] = useState("all");
  const [plat, setPlat] = useState(filter.platform ?? "all");
  const [state, setState] = useState("all");
  const [sort, setSort] = useState<Sort>("created");
  const [q, setQ] = useState("");
  const [selected, setSel] = useState<Memory[]>([]);
  const [merging, setMerging] = useState(false);
  const sel = selected.map(m => m.id);
  const locked = selected.every(m => m.locked);
  const pinned = selected.every(m => m.pinned);
  const [limit, setLimit] = useState(200);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = filter.kind ?? "all", year = filter.year ? String(filter.year) : "all";
  const years = [...new Set(mems.map(memYear))].sort((a, b) => b - a);
  const kinds = [...new Set(mems.map((m) => m.kind))];
  const platforms = [...new Set(mems.map((m) => (m.source_platform || "manual").replace(/^import:/, "")))].sort();
  const list = useMemo(() => {
    let l = mems;
    if (ns !== "all") l = l.filter((m) => m.namespace_id === ns);
    if (plat !== "all") l = l.filter((m) => (m.source_platform || "manual").replace(/^import:/, "") === plat);
    if (kind !== "all") l = l.filter((m) => m.kind === kind);
    if (year !== "all") l = l.filter((m) => String(memYear(m)) === year);
    if (state === "guess") l = l.filter(GUESS);
    if (state === "pinned") l = l.filter((m) => !!m.pinned);
    if (state === "locked") l = l.filter((m) => !!m.locked);
    if (state === "expired") l = l.filter((m) => m.temporal === "expired");
    const t = q.trim().toLowerCase(); if (t) l = l.filter((m) => m.content.toLowerCase().includes(t));
    const key: Record<Sort, (m: Memory) => string | number> = { created: (m) => m.created_at, date: (m) => memDate(m), importance: (m) => m.importance };
    return [...l].sort((a, b) => { const x = key[sort](a), y = key[sort](b); return x < y ? 1 : x > y ? -1 : 0; });
  }, [mems, ns, plat, kind, year, state, q, sort]);
  const shown = list.slice(0, limit);

  useEffect(() => {
    setSel([]); setConfirmDel(false); setMerging(false);
  }, [ns, plat, kind, year, state, q, sort]);

  const bulk = async (action: MemoryAction, label: string, content?: string) => {
    setBusy(true);
    try {
      const result = await applyBatch(action, selected, content);
      setSel([]); setConfirmDel(false); setMerging(false);
      if (action === "trash" || action === "merge") offerUndo(action, result, reload);
      else toast("已" + label + " " + result.count + " 条记忆");
      await reload();
    } catch (e) {
      toast.error((e as Error).message, { action: { label: "刷新", onClick: () => {
        setSel([]); setMerging(false); setConfirmDel(false); void reload();
      } } });
    } finally { setBusy(false); }
  };
  const openMerge = () => {
    if (new Set(selected.map(m => m.namespace_id)).size !== 1 || new Set(selected.map(m => m.realm)).size !== 1) {
      toast.error("只能合并同一空间、同一世界的记忆");
    } else if (selected.some(GUESS)) {
      toast.error("请先逐条确认推测是否属实，再合并记忆");
    } else if (selected.some(m => m.temporal === "expired")) {
      toast.error("请先核对已过期的记忆，避免把历史信息带回当前对话");
    } else setMerging(true);
  };
  const Pick = ({ v, set, opts, label }: { v: string; set: (v: string) => void; opts: Record<string, string>; label: string }) => (
    <Select value={v} onValueChange={set}>
      <SelectTrigger size="sm" className={cn("h-8 gap-1.5", v !== "all" && "border-primary/50 text-primary")}><span className="text-muted-foreground">{label}</span><SelectValue /></SelectTrigger>
      <SelectContent>{Object.entries(opts).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
    </Select>
  );
  const toggleSel = (m: Memory, v: boolean) => {
    if (v && selected.length >= 200) { toast("每次最多整理 200 条记忆"); return; }
    setSel(x => v ? [...x, m] : x.filter(y => y.id !== m.id));
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Pick label="归属" v={ns} set={setNs} opts={{ all: "全部", ...Object.fromEntries(namespaces.map((n) => [n.id, n.title])) }} />
        <Pick label="来源" v={plat} set={setPlat} opts={{ all: "全部", ...Object.fromEntries(platforms.map((p) => [p, platformLabel(p)])) }} />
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

      <ul className="mt-4 pb-16 md:hidden">
        {shown.map((m) => (
          <li key={m.id} className="flex items-start gap-3 border-b py-3">
            <Checkbox className="mt-1" aria-label={"选择 " + m.content.slice(0, 36)} disabled={busy || confirmDel} checked={sel.includes(m.id)} onCheckedChange={(v) => toggleSel(m, !!v)} />
            <button onClick={() => setPeek(m.id)} className="min-w-0 flex-1 text-left">
              <span className="block text-[15.5px] leading-relaxed">{m.content}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5"><MemTags m={m} /><span className="text-[12.5px] text-faint">{platformLabel(m.source_platform)} · {memDate(m).slice(0, 10)}</span></span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-4 hidden overflow-x-auto rounded-xl border md:block">
        <table className="w-full min-w-[960px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b bg-muted/60 text-left text-[12.5px] text-muted-foreground [&>th]:h-10 [&>th]:px-3 [&>th]:font-medium">
              <th className="w-10"><Checkbox aria-label="全选当前列表" disabled={busy || confirmDel} checked={sel.length > 0 && sel.length === shown.length} onCheckedChange={v => { setSel(v ? shown.slice(0, 200) : []); if (v && shown.length > 200) toast("已选前 200 条记忆"); }} /></th>
              <th>内容</th><th className="w-[140px]">归属空间</th><th className="w-[96px]">来源平台</th><th className="w-[70px]">类型</th><th className="w-[86px]">状态</th><th className="w-[80px]">重要度</th><th className="w-[100px]">发生</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} onClick={() => setPeek(m.id)} className={cn("cursor-pointer border-b transition-colors last:border-0 hover:bg-hover/50 [&>td]:px-3 [&>td]:py-2.5", sel.includes(m.id) && "bg-primary/[.06]")}>
                <td onClick={(e) => e.stopPropagation()}><Checkbox aria-label={"选择 " + m.content.slice(0, 36)} disabled={busy || confirmDel} checked={sel.includes(m.id)} onCheckedChange={(v) => toggleSel(m, !!v)} /></td>
                <td><span className="flex items-center gap-2"><span className={cn("line-clamp-1 text-[15px]", m.temporal === "expired" && "text-muted-foreground")}>{m.content}</span>{!!m.locked && <Lock className="size-3.5 shrink-0 text-faint" aria-label="已锁定" />}{!!m.pinned && <Tag color="blue">常驻</Tag>}</span></td>
                <td><NsTag kind={m.namespace_kind ?? ""} title={m.namespace_title} /></td>
                <td className="text-[13px] text-muted-foreground">{platformLabel(m.source_platform)}</td>
                <td className="text-muted-foreground">{kindLabel(m.kind)}</td>
                <td className="text-muted-foreground">{TEMPORAL[m.temporal] ?? m.temporal}{GUESS(m) ? ` · ${EPISTEMIC[m.epistemic]}` : ""}</td>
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

      {merging && selected.length > 1 && <MergeDialog rows={selected} busy={busy} cancel={() => setMerging(false)}
        accept={text => void bulk("merge", "合并", text)} />}
      <AnimatePresence>{sel.length > 0 && (
        <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
          className="fixed bottom-4 max-[900px]:bottom-[calc(70px+env(safe-area-inset-bottom))] left-1/2 z-30 flex w-max max-w-[calc(100%-24px)] justify-center -translate-x-1/2 flex-wrap items-center gap-1 rounded-xl border bg-popover p-1.5 shadow-[0_8px_30px_rgba(15,15,15,.16)]">
          {!confirmDel ? (<>
            <span className="px-2 text-[13.5px] text-primary">已选 {sel.length} 条</span>
            <div className="mx-1 h-5 w-px bg-border" />
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk(locked ? "unlock" : "lock", locked ? "解锁" : "锁定")}>
              {locked ? <LockOpen /> : <Lock />}{locked ? "解锁" : "锁定"}</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk(pinned ? "unpin" : "pin", pinned ? "取消常驻" : "设为常驻")}>
              <Pin />{pinned ? "取消常驻" : "常驻"}</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk("expire", "标记过期")}><Clock />标为过期</Button>
            {sel.length > 1 && <Button variant="ghost" size="sm" disabled={busy} onClick={openMerge}><Merge />合并</Button>}
            <Button variant="ghost" size="sm" disabled={busy} className="text-destructive hover:text-destructive" onClick={() => setConfirmDel(true)}><Trash2 />移除</Button>
            <Button variant="ghost" size="icon" className="size-8" disabled={busy} aria-label="取消选择" onClick={() => setSel([])}><X /></Button>
          </>) : (
            <Callout tone="red" className="mx-2 my-1">将这 {sel.length} 条记忆移到回收站？可以随时恢复。
              <div className="mt-2 flex gap-2"><Button size="sm" variant="destructive" disabled={busy} onClick={() => void bulk("trash", "移除")}>移入回收站</Button><Button size="sm" variant="outline" onClick={() => setConfirmDel(false)}>取消</Button></div>
            </Callout>
          )}
        </motion.div>
      )}</AnimatePresence>
    </div>
  );
}
