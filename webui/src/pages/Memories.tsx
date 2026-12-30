import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { ArchiveRestore, CalendarRange, ChevronDown, Download, Library, ListFilter, ListPlus, Lock, Plus, RefreshCw, Replace, Rows3, Search, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { api, type Digest, type Memory, type Namespace } from "../api";
import { Empty, ErrorNote, Page, useAction } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { KIND, memWhen, memYear, platformLabel } from "../labels";
import { NO_FILTER, exported, filtersOn, isGuess, placesFor, planSwap, platformOf, readNotes, sift, spaceName, type Filter, type Sort, type State } from "../lib/memories";
import { LEVEL } from "../lib/time";
import { Segmented } from "../motion";
import { useApp, type MemView } from "../store";
import { MemoryRow } from "./MemoryRow";
import { MergeDialog, RecycleBin } from "./MemoryTools";
import { useMemoryEdit } from "./useMemoryEdit";
import "./memories.css";
import { asYou } from "../lib/personal";

type Subject = { id: string; name: string; note: string; spaces: { id: string; title?: string; hint?: string }[]; digest?: string; kind: "all" | "me" | "soul" | "app" | "project" };
const STATES: Record<State, string> = { all: "全部", guess: "没确认过的", cued: "有触发词的", faded: "快淡忘的", locked: "锁定的", expired: "已过期的" };
const SORTS: Record<Sort, string> = { created: "最近记下的在前", date: "最近发生的在前", importance: "重要的在前" };
const MOST = 200;

export default function Memories() {
  const { mems, chars, agents, namespaces, overview, digests, route, go, setCreating } = useApp();
  const view: MemView = route.page === "memories" && route.view === "years" ? "years" : "owners";
  const wanted = (route.page === "memories" && route.subject) || "all";
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [more, showMore] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [trash, setTrash] = useState(false);
  const [swapping, setSwapping] = useState<Memory[]>();
  const [adding, setAdding] = useState(false);

  const subjects = useMemo<Subject[]>(() => {
    const projects = namespaces.filter(n => n.kind === "project" && n.owner_principal_id === overview.owner_id);
    return [
      { id: "all", kind: "all", name: "全部", note: "所有伙伴和应用记住的，都在这里。", spaces: [] },
      { id: "global", kind: "me", name: "关于我", note: "你自己的事实和偏好。只有你允许的伙伴才能读到。", spaces: [{ id: overview.global_namespace_id }], digest: "global" },
      ...chars.map((c): Subject => ({ id: c.id, kind: "soul", name: c.name, note: "你们之间的事，和 TA 自己的设定，分开存放。", digest: c.id, spaces: [
        ...(c.character_namespace_id ? [{ id: c.character_namespace_id, title: "关于你和 TA" }] : []),
        ...(c.self_namespace_id ? [{ id: c.self_namespace_id, title: c.name + "自己的设定", hint: "背景和经历，不当作现实" }] : [])] })),
      ...agents.map((a): Subject => ({ id: a.id, kind: "app", name: a.name, digest: a.id, spaces: a.namespace_id ? [{ id: a.namespace_id }] : [],
        note: "在 " + platformLabel(a.platform) + " 里记下的，" + (a.share_global ? "也能读「关于我」。" : "看不到「关于我」。") })),
      ...projects.map((n): Subject => ({ id: n.id, kind: "project", name: n.title, note: "这个项目的笔记，换伙伴时会留下来。", spaces: [{ id: n.id }] })),
    ];
  }, [chars, agents, namespaces, overview.global_namespace_id, overview.owner_id]);
  const subject = subjects.find(s => s.id === wanted) ?? subjects[0];
  const counts = useMemo(() => {
    const by = new Map<string, number>();
    for (const m of mems) by.set(m.namespace_id, (by.get(m.namespace_id) ?? 0) + 1);
    return by;
  }, [mems]);
  const count = (s: Subject) => s.kind === "all" ? mems.length : s.spaces.reduce((n, p) => n + (counts.get(p.id) ?? 0), 0);

  const own = useMemo(() => subject.kind === "all" ? mems : mems.filter(m => subject.spaces.some(s => s.id === m.namespace_id)), [mems, subject]);
  const settled = useDeferredValue(filter);
  const list = useMemo(() => sift(own, settled), [own, settled]);
  const guesses = useMemo(() => own.filter(isGuess).length, [own]);
  const change = (next: Partial<Filter>) => setFilter(f => ({ ...f, ...next }));

  // Another place or another filter is another list, so nothing out of sight stays picked.
  useEffect(() => setPicked([]), [subject.id, settled]);
  const rows = useMemo(() => { const on = new Set(picked); return list.filter(m => on.has(m.id)); }, [list, picked]);
  const pick = useCallback((m: Memory, on: boolean) => setPicked(p => {
    if (on && p.length >= MOST) { toast("一次最多选 " + MOST + " 条"); return p; }
    return on ? [...p, m.id] : p.filter(id => id !== m.id);
  }), []);
  const visit = (to: string, as = view) => go("memories/" + as + (to === "all" ? "" : "/" + to));
  const on = filtersOn(filter);

  const save = (as: "md" | "json", from: Memory[]) => {
    const text = exported(from, as, m => spaceName(m.namespace_kind, m.namespace_title), k => KIND[k] ?? k);
    const url = URL.createObjectURL(new Blob([text], { type: as === "json" ? "application/json" : "text/markdown;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "记忆-" + subject.name.replace(/[\\/:*?"<>|]/g, "") + "." + as });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("导出了 " + from.length + " 条");
  };

  const options = (key: "kind" | "year" | "platform", label: (v: string) => string) => {
    const all = [...new Set(own.map(m => key === "kind" ? m.kind : key === "year" ? String(memYear(m)) : platformOf(m)))].sort();
    return (key === "year" ? all.reverse() : all).map(v => [v, label(v)] as const);
  };
  const groups: [string, Subject[]][] = [["伙伴", subjects.filter(s => s.kind === "soul")], ["应用", subjects.filter(s => s.kind === "app")], ["项目", subjects.filter(s => s.kind === "project")]];
  const item = (s: Subject) => <button key={s.id} onClick={() => visit(s.id)} aria-current={s.id === subject.id ? "true" : undefined}>
    {s.kind === "all" ? <Library/> : s.kind === "me" ? <UserRound/> : <SoulAvatar id={s.id} name={s.name} size={24}/>}<span>{s.name}</span><small>{count(s)}</small></button>;

  return <Page title="全部记忆">
    {trash && <RecycleBin close={() => setTrash(false)}/>}
    {swapping && <SwapDialog rows={swapping} close={() => setSwapping(undefined)}/>}
    {adding && <ManyDialog subject={subject} close={() => setAdding(false)}/>}
    <div className="mem-page">
      <nav aria-label="记忆归属" className="subject-list no-sb">
        {item(subjects[0])}{item(subjects[1])}
        {groups.map(([title, all]) => all.length > 0 && <section key={title} aria-label={title}><h3>{title}</h3>{all.map(item)}</section>)}
      </nav>
      <div className="min-w-0">
        <header className="mem-head"><h2>{subject.name}</h2><p>{subject.note}</p></header>
        <WriteLine key={"write-" + subject.id} subject={subject} full={() => setCreating(true)}/>
        <div className="mem-tools">
          <label className="mem-search"><Search/><input type="search" aria-label="在这些记忆里找" placeholder="找字，或找触发词" value={filter.q} onChange={e => change({ q: e.target.value })}/></label>
          {guesses > 0 && <button type="button" className="mem-tool" aria-pressed={filter.state === "guess"} onClick={() => change({ state: filter.state === "guess" ? "all" : "guess" })}>等你核对 {guesses}</button>}
          <button type="button" className="mem-tool" aria-expanded={more} onClick={() => showMore(!more)}><ListFilter/>筛选{on > 0 && " " + on}</button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><button type="button" className="mem-tool">工具<ChevronDown/></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onSelect={() => setAdding(true)}><ListPlus/>一次加很多条</DropdownMenuItem>
              <DropdownMenuItem disabled={!list.length} onSelect={() => setPicked(list.slice(0, MOST).map(m => m.id))}><Rows3/>选中{on || filter.q ? "筛出的" : "这里的"} {Math.min(MOST, list.length)} 条</DropdownMenuItem>
              <DropdownMenuItem disabled={!list.length} onSelect={() => setSwapping(list)}><Replace/>查找并替换</DropdownMenuItem>
              <DropdownMenuItem disabled={!list.length} onSelect={() => save("md", list)}><Download/>导出成文档</DropdownMenuItem>
              <DropdownMenuItem disabled={!list.length} onSelect={() => save("json", list)}><Download/>导出成数据（JSON）</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTrash(true)}><ArchiveRestore/>回收站</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Segmented id="memview" value={view === "years" ? "years" : "owners"} onChange={k => visit(subject.id, k)} items={[{ k: "owners", l: "列表", icon: <Rows3/> }, { k: "years", l: "按月份", icon: <CalendarRange/> }]}/>
        </div>
        {more && <div className="mem-filters">
          <Choose label="状态" value={filter.state} set={v => change({ state: v as State })} all={Object.entries(STATES)}/>
          <Choose label="层级" value={filter.level} set={v => change({ level: v as Filter["level"] })} all={[["all", "全部"], ...Object.entries(LEVEL)]}/>
          <Choose label="类型" value={filter.kind} set={v => change({ kind: v })} all={[["all", "全部"], ...options("kind", k => KIND[k] ?? k)]}/>
          <Choose label="来源" value={filter.platform} set={v => change({ platform: v })} all={[["all", "全部"], ...options("platform", platformLabel)]}/>
          <Choose label="年份" value={filter.year} set={v => change({ year: v })} all={[["all", "全部"], ...options("year", y => y)]}/>
          <Choose label="顺序" value={filter.sort} set={v => change({ sort: v as Sort })} all={Object.entries(SORTS)}/>
          {on > 0 && <button type="button" className="text-link" onClick={() => setFilter({ ...NO_FILTER, q: filter.q })}><X/>清掉筛选</button>}
        </div>}
        {subject.digest && digests[subject.digest]?.memory_count > 0 && !filter.q && !on && <DigestLine digest={digests[subject.digest]} subject={subject}/>}
        {!mems.length ? <Empty title="还没有记忆" className="mt-6">
          在上面写一条就行。也可以接上常用的应用，或把以前的聊天记录导进来，让 TA 从里面整理。
          <div className="mt-4 flex flex-wrap justify-center gap-2"><Button size="sm" onClick={() => go("vessels")}>连接应用</Button><Button size="sm" variant="outline" onClick={() => go("import")}>导入聊天记录</Button></div>
        </Empty>
          : !list.length ? <p className="empty-line mt-6">{filter.q || on ? "没有符合的记忆。" : "这里还是空的，写下第一条吧。"}</p>
          : view === "years" ? <Months list={list} place={subject.kind === "all"} picked={picked} pick={pick}/>
          : subject.spaces.length > 1 ? subject.spaces.map(s => { const part = list.filter(m => m.namespace_id === s.id); return part.length > 0 && <Lines key={s.id} title={s.title} hint={s.hint} rows={part} picked={picked} pick={pick}/>; })
          : <Lines key={subject.id} rows={list} place={subject.kind === "all"} picked={picked} pick={pick}/>}
        {rows.length > 0 && <Picked rows={rows} all={list} clear={() => setPicked([])} pickAll={() => setPicked(list.slice(0, MOST).map(m => m.id))} swap={() => setSwapping(rows)} save={as => save(as, rows)}/>}
      </div>
    </div>
  </Page>;
}

function Choose({ label, value, set, all }: { label: string; value: string; set: (v: string) => void; all: (readonly [string, string])[] }) {
  return <label><span>{label}</span><select value={value} data-on={(label === "顺序" ? value !== "created" : value !== "all") || undefined} onChange={e => set(e.target.value)}>
    {all.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>;
}

/* One line to write something down, right where it will be kept. */
function WriteLine({ subject, full }: { subject: Subject; full: () => void }) {
  const { namespaces, currentSoul, overview } = useApp();
  const edit = useMemoryEdit();
  const places = namespaces.filter(n => ["global", "character", "character_self", "project"].includes(n.kind));
  const [to, setTo] = useState(() => subject.spaces[0]?.id ?? currentSoul?.character_namespace_id ?? overview.global_namespace_id);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const place = places.find(n => n.id === to), pickable = subject.kind === "all" ? places : places.filter(n => subject.spaces.some(s => s.id === n.id));
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await edit.add(to, text.trim(), place?.kind === "character_self")) { setText(""); toast("记下了"); }
    setBusy(false);
  };
  return <form className="mem-write" onSubmit={e => { e.preventDefault(); void save(); }}>
    <textarea rows={1} aria-label="写一条记忆" placeholder={place?.kind === "character_self" ? "写一条 TA 自己的设定…" : "写一条要记住的事…"} value={text} maxLength={100000} onChange={e => setText(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}/>
    <div>
      {pickable.length > 1 && <select aria-label="记到哪里" value={to} onChange={e => setTo(e.target.value)}>{pickable.map(n => <option key={n.id} value={n.id}>{placeName(n)}</option>)}</select>}
      <button type="button" className="text-link" onClick={full}>填得更细</button>
      <Button size="sm" type="submit" disabled={!text.trim() || busy}><Plus/>记下</Button>
    </div>
  </form>;
}
const placeName = (n: Namespace) => spaceName(n.kind, n.title);

function DigestLine({ digest, subject }: { digest: Digest; subject: Subject }) {
  const { reload } = useApp();
  const act = useAction();
  const again = async () => {
    const d = await act.run(() => api.post<Digest>("/digests/refresh", { scope_kind: subject.kind === "me" ? "global" : subject.kind === "soul" ? "character" : "agent", scope_id: subject.digest, use_llm: true, force: true }));
    if (d) { toast("概括更新了"); await reload(); }
  };
  return <details className="mem-digest"><summary><span>概括</span>{asYou(digest.summary)}</summary>
    <div>{digest.highlights.length > 0 && <p>{asYou(digest.highlights.join("、"))}</p>}
      <button type="button" className="text-link" disabled={act.busy} onClick={() => void again()}><RefreshCw className={act.busy ? "animate-spin" : undefined}/>重新概括</button>
      <small>{act.error ?? "每次说话都会带上这段概括"}</small></div></details>;
}

type Pickable = { picked: string[]; pick: (m: Memory, on: boolean) => void; place?: boolean };
function Lines({ title, hint, rows, picked, pick, place }: Pickable & { title?: string; hint?: string; rows: Memory[] }) {
  const [limit, setLimit] = useState(80);
  return <section className="mem-lines" aria-label={title ?? "记忆"}>
    {title && <h3>{title}<small>{rows.length}</small>{hint && <span>{hint}</span>}</h3>}
    <ul>{rows.slice(0, limit).map(m => <MemoryRow key={m.id} m={m} place={place} picked={picked.includes(m.id)} pick={pick} selecting={picked.length > 0}/>)}</ul>
    {rows.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 80)}>再看 {Math.min(80, rows.length - limit)} 条，还有 {rows.length - limit} 条</Button>}
  </section>;
}

/* The same rows by the month they happened in. */
function Months({ list, ...rest }: Pickable & { list: Memory[] }) {
  const months = useMemo(() => {
    const by = new Map<string, Memory[]>();
    for (const m of [...list].sort((a, b) => +memWhen(b) - +memWhen(a))) {
      const d = memWhen(m), key = d.getFullYear() + " 年 " + (d.getMonth() + 1) + " 月";
      by.set(key, [...(by.get(key) ?? []), m]);
    }
    return [...by];
  }, [list]);
  const [shown, show] = useState(6);
  return <>{months.slice(0, shown).map(([title, rows]) => <Lines key={title} title={title} rows={rows} {...rest}/>)}
    {months.length > shown && <Button size="sm" variant="ghost" onClick={() => show(shown + 12)}>更早的 {months.length - shown} 个月</Button>}</>;
}

/* What can be done with everything that is picked. */
function Picked({ rows, all, clear, pickAll, swap, save }: { rows: Memory[]; all: Memory[]; clear: () => void; pickAll: () => void; swap: () => void; save: (as: "md" | "json") => void }) {
  const { namespaces } = useApp();
  const edit = useMemoryEdit();
  const [busy, setBusy] = useState(false);
  const [merging, setMerging] = useState(false);
  const places = placesFor(rows, namespaces), guess = rows.some(isGuess), locked = rows.every(m => m.locked), pinned = rows.every(m => m.pinned);
  const run = async (what: () => Promise<unknown>) => { setBusy(true); const done = await what(); setBusy(false); if (done) { setMerging(false); clear(); } };
  const alone = rows.length < 2 ? "选两条以上" : new Set(rows.map(m => m.namespace_id + m.realm)).size > 1 ? "要在同一个地方" : guess ? "先确认属实" : rows.some(m => m.temporal === "expired") ? "有已过期的" : "";
  return <div className="mem-picked" role="region" aria-label="选中的记忆">
    {merging && <MergeDialog rows={rows} busy={busy} cancel={() => setMerging(false)} accept={text => void run(() => edit.act("merge", rows, "", text))}/>}
    <strong>选了 {rows.length} 条</strong>
    {rows.length < Math.min(all.length, MOST) && <Button size="sm" variant="ghost" onClick={pickAll}>全选</Button>}
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" disabled={busy || !places.length}>挪到<ChevronDown/></Button></DropdownMenuTrigger>
      <DropdownMenuContent className="mem-menu">{places.map(n => <DropdownMenuItem key={n.id} onSelect={() => void run(() => edit.move(rows, n))}>{placeName(n)}</DropdownMenuItem>)}</DropdownMenuContent>
    </DropdownMenu>
    <Button size="sm" variant="ghost" disabled={busy || !!alone} title={alone || undefined} onClick={() => setMerging(true)}>合并</Button>
    <Button size="sm" variant="ghost" disabled={busy} onClick={swap}>替换文字</Button>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" disabled={busy}>更多<ChevronDown/></Button></DropdownMenuTrigger>
      <DropdownMenuContent>
        {guess && <DropdownMenuItem onSelect={() => void run(() => edit.changeAll(rows, () => ({ epistemic: "user_confirmed" }), "都确认属实了"))}>都属实</DropdownMenuItem>}
        <DropdownMenuItem disabled={guess && !pinned} onSelect={() => void run(() => edit.act(pinned ? "unpin" : "pin", rows, pinned ? "不再铭刻" : "铭刻了 " + rows.length + " 条"))}>{pinned ? "取消铭刻" : guess ? "铭刻（先确认属实）" : "铭刻，永不淡忘"}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run(() => edit.act(locked ? "unlock" : "lock", rows, locked ? "解锁了" : "锁定了，自动整理不会改动"))}><Lock/>{locked ? "解锁" : "锁定，不让自动整理改"}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run(() => edit.changeAll(rows, () => ({ temporal: "expired" }), "标为已过期，不会再想起"))}>已经过期了</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => save("md")}>导出成文档</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => save("json")}>导出成数据（JSON）</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void run(() => edit.act("trash", rows, ""))}>移除</Button>
    <button type="button" className="quiet-icon" aria-label="取消选择" title="取消选择" onClick={clear}><X/></button>
  </div>;
}

/* A whole list at once, typed or from a file. What was read is shown before anything is kept. */
function ManyDialog({ subject, close }: { subject: Subject; close: () => void }) {
  const { namespaces, currentSoul, overview } = useApp();
  const edit = useMemoryEdit();
  const places = namespaces.filter(n => ["global", "character", "character_self", "project"].includes(n.kind));
  const [to, setTo] = useState(() => subject.spaces[0]?.id ?? currentSoul?.character_namespace_id ?? overview.global_namespace_id);
  const [text, setText] = useState("");
  const [done, setDone] = useState<number>();
  const act = useAction();
  const notes = useMemo(() => readNotes(text), [text]), now = notes.slice(0, 500);
  const read = async (file?: File) => {
    if (!file) return;
    if (file.size > 2_000_000) { act.setError("文件太大了，请分成 2 MB 以内的几份"); return; }
    const next = await file.text(); setText(t => (t.trim() && !/^[[{]/.test(next.trim()) ? t.trimEnd() + "\n" : "") + next);
  };
  const save = async () => {
    const own = places.find(n => n.id === to)?.kind === "character_self";
    const left = await act.run(() => edit.addMany(to, now, own, setDone));
    setDone(undefined);
    if (left) close();
  };
  return <Dialog open onOpenChange={o => { if (!o && !act.busy) close(); }}>
    <DialogContent className="mem-swap sm:max-w-[620px]">
      <DialogTitle>一次加很多条</DialogTitle>
      <DialogDescription>一行就是一条。可以直接粘贴，也可以选一个文本、Markdown 或从这里导出的 JSON 文件。</DialogDescription>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <textarea autoFocus aria-label="每行一条" className="scroll-thin" rows={9} value={text} placeholder={"喜欢先看例子再听道理\n每个月最后一个周日去河边走一圈"} onChange={e => setText(e.target.value)}
          onDragOver={e => e.preventDefault()} onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); void read(e.dataTransfer.files[0]); } }}/>
        <label><span>记到</span><select value={to} onChange={e => setTo(e.target.value)}>{places.map(n => <option key={n.id} value={n.id}>{placeName(n)}</option>)}</select></label>
        <ErrorNote error={act.error}/>
        <footer><label className="text-link">选文件<input type="file" className="sr-only" accept=".txt,.md,.json,text/plain" onChange={e => { void read(e.target.files?.[0]); e.target.value = ""; }}/></label>
          <small>{notes.length > 500 ? "认出 " + notes.length + " 条，一次先记 500 条" : notes.length ? "认出 " + notes.length + " 条" : ""}</small>
          <Button type="button" variant="ghost" disabled={act.busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={act.busy || !now.length}>{done !== undefined ? "记下了 " + done + " / " + now.length : now.length ? "记下 " + now.length + " 条" : "记下"}</Button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}

/* Find and replace. Every line that would change is shown first. */
function SwapDialog({ rows, close }: { rows: Memory[]; close: () => void }) {
  const edit = useMemoryEdit();
  const [find, setFind] = useState("");
  const [put, setPut] = useState("");
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => planSwap(rows, find, put), [rows, find, put]), now = plan.slice(0, MOST);
  const apply = async () => {
    setBusy(true);
    const next = new Map(now.map(s => [s.memory.id, s.next]));
    if (await edit.changeAll(now.map(s => s.memory), m => ({ content: next.get(m.id) }), "替换了 " + now.length + " 条")) close();
    setBusy(false);
  };
  return <Dialog open onOpenChange={o => { if (!o && !busy) close(); }}>
    <DialogContent className="mem-swap sm:max-w-[620px]">
      <DialogTitle>查找并替换</DialogTitle>
      <DialogDescription>在这 {rows.length} 条里换字，比如改掉一个写错的名字。换之前先看清楚，换完也能撤销。</DialogDescription>
      <form onSubmit={e => { e.preventDefault(); if (now.length) void apply(); }}>
        <label><span>把</span><Input autoFocus value={find} maxLength={200} onChange={e => setFind(e.target.value)}/></label>
        <label><span>换成</span><Input value={put} maxLength={200} placeholder="留空就是删掉这几个字" onChange={e => setPut(e.target.value)}/></label>
        {find && !plan.length && <p className="mem-hint">没有哪条里有这几个字。</p>}
        {now.length > 0 && <ul className="scroll-thin">{now.slice(0, 60).map(({ memory: m }) => <li key={m.id}>{m.content.split(find).map((part, i) => <span key={i}>{i > 0 && <><del>{find}</del>{put && <ins>{put}</ins>}</>}{part}</span>)}</li>)}
          {now.length > 60 && <li>还有 {now.length - 60} 条</li>}</ul>}
        <footer>{plan.length > MOST && <small>一次换 {MOST} 条，剩下的再点一次</small>}<Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={busy || !now.length}>{now.length ? "换掉 " + now.length + " 条" : "换掉"}</Button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}
