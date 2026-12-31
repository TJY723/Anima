import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookMarked, BookOpen, ChevronLeft, ChevronRight, Feather, HeartHandshake, Images, LockKeyhole, PencilLine, Search, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApp } from "../store";
import { api, type Memory, type SoulProfile } from "../api";
import { EPISTEMIC, KIND, TEMPORAL, clarityStateOf, fmtTime, kindLabel, platformLabel } from "../labels";
import { asYou, personalMemories } from "../lib/personal";
import { archiveEntries, linkedTerms, attachHistory, bookPage, splitNote, type Entry, type HistoryPart } from "../lib/archive";
import { LEVEL, LEVEL_DESC, levelOf, shelfOf, type Shelf } from "../lib/time";
import { isGuess, LevelPick, levelWords } from "../companion/LevelPick";
import { MemoryWords } from "../companion/RawWords";
import { Remember } from "../companion/Remember";
import { ErrorNote, useAction } from "../bits";
import { displaySource, type FeelingPage, type Moment } from "../lib/feelings";
import type { Relationship } from "./RelationshipPanel";
import "../personal-archive.css";
import { entryLabel as label, entryTitle as title } from "../entryText";
import { Memoirs, useMemoirCount } from "./Memoirs";
import { SharedTime } from "./SoulHome";
import { useHome } from "../companion/useHome";
import { OwnTime } from "../companion/OwnTime";

function SharedAlbum({ soul }: { soul: SoulProfile }) {
  const at = useHome(soul.id);
  return <SharedTime soul={soul} at={at} initialView="photos"><OwnTime soul={soul} at={at}/></SharedTime>;
}

type Props = {
  data?: Relationship; path?: string; children?: ReactNode;
  correct?: (item: Relationship["insights"][number]) => ReactNode;
  review?: (item: Moment) => ReactNode;
};

const shelves: Record<Shelf,string> = { all: "全部", ...LEVEL, about: "关于我" };

function useMoments(data?: Relationship, path?: string) {
  const [older, setOlder] = useState<HistoryPart>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const f = data?.feelings;
  const head = f?.enabled ? f : { timeline: [], more: false };
  const page = attachHistory(head, older, data?.revision ?? 0, path ?? "");
  async function more() {
    if (loading || !path || !data || !page.more) return;
    const before = page.timeline.at(-1)?.id;
    if (!before) return;
    setLoading(true);
    setError("");
    try {
      const next = await api.get<FeelingPage & {revision:number}>(path + "/moments", {before});
      if (next.revision !== data.revision) throw new Error("相处记录刚刚更新，请刷新后再试。");
      if (next.more && (!next.timeline.length || next.timeline.at(-1)?.id === before))
        throw new Error("较早的记录无法继续加载，请重试。");
      setOlder({ ...next, path, first:head.timeline[0].id, timeline:[...page.timeline, ...next.timeline] });
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }
  return { page, loading, error, more };
}

function preview(row: Entry, query: string) {
  const needle = query.trim().toLowerCase();
  const full = row.type === "memory" ? asYou(row.text) : row.text;
  let text = row.type === "moment" ? row.item.excerpt : row.type === "insight" ?
    row.item.category === "用语" ? row.item.meaning : row.item.excerpt : asYou(row.item.content.replace(/^[^\n]*\n+/, ""));
  if (needle && !title(row).toLowerCase().includes(needle)) {
    const pos = full.toLowerCase().indexOf(needle);
    text = (pos > 12 ? "…" : "") + full.slice(Math.max(0,pos-12));
  }
  return title(row) === text ? "" : text.slice(0,120);
}

/* Where a note is kept, how clear it still is, and the words it came from. */
function Keeping({ note }: { note: Memory }) {
  const { reload } = useApp();
  const [raw, showRaw] = useState(false);
  const act = useAction();
  const path = "/memories/" + note.id, state = clarityStateOf(note);
  const change = async (work: () => Promise<unknown>) => { if (await act.run(work)) await reload(); };
  return <div className="archive-keeping">
    <LevelPick memory={note} busy={act.busy} change={tier => void change(() =>
      api.patch(path, { changes: { tier }, reason: levelWords(tier), revision: note.revision }))}/>
    {isGuess(note) && <p>这条是推测，还没经你确认。<button disabled={act.busy} onClick={() => void change(() =>
      api.patch(path, { changes: { epistemic: "user_confirmed" }, reason: "你确认属实", revision: note.revision }))}>确认属实</button></p>}
    {(state === "fading" || state === "dormant") && <p>{state === "fading" ? "这件事正在变淡。" : "这件事快要想不起来了。"}
      <button disabled={act.busy} onClick={() => void change(() => api.post(path + "/wake", {}))}>唤醒它</button></p>}
    {platformLabel(note.source_platform) !== "手动" && <button aria-expanded={raw} onClick={() => showRaw(!raw)}>{raw ? "收起原话" : "看原话"}</button>}
    <ErrorNote error={act.error}/>
    {raw && <MemoryWords id={note.id}/>}
  </div>;
}

function Note({ note, query }: { note: Memory; query: string }) {
  const { setPeek } = useApp();
  const { title, body } = splitNote(asYou(note.content));
  const word = query.trim();
  const at = word ? body.toLowerCase().indexOf(word.toLowerCase()) : -1;
  const hit = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hit.current) hit.current.scrollIntoView({ block:"nearest" });
  }, [at, word]);
  const edit = <button onClick={() => setPeek(note.id)}><PencilLine/>编辑与来源</button>;
  return <>
    <div className="archive-meta">
      <span>{platformLabel(note.source_platform)}</span>
      <span>{EPISTEMIC[note.epistemic]}</span>
      {note.temporal !== "timeless" && <span>{TEMPORAL[note.temporal]}</span>}
      {!!note.locked && <span><LockKeyhole/>已锁定</span>}
      <span>{Array.from(note.content).length.toLocaleString()} 字符</span>
      {note.content.length > 360 && edit}
    </div>
    {title && <h2>{title}</h2>}
    <div className="archive-prose">{at < 0 ? body : <>
      {body.slice(0,at)}<mark ref={hit}>{body.slice(at,at+word.length)}</mark>{body.slice(at+word.length)}
    </>}</div>
    <div className="archive-origin">
      <span>更新于 {fmtTime(note.updated_at)} · 版本 {note.current_version}</span>
      {note.content.length <= 360 && edit}
    </div>
    <Keeping key={note.id} note={note}/>
  </>;
}

function Experience({ row, review }: { row: Extract<Entry,{type:"moment"}>; review: Props["review"] }) {
  const { go } = useApp();
  const { item, plan } = row;
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function read() {
    setLoading(true);
    setError("");
    try {
      const result = await api.get<{events:{id:string;content:string;mine:boolean}[]}>(
        "/sessions/" + encodeURIComponent(item.session_id) + "/window", {anchor:item.id,limit:1});
      const source = result.events.find(e => e.id === item.id && e.mine);
      if (!source) throw new Error("无法核对原话，请回看对话。");
      setText(source.content);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }
  return <>
    <div className="archive-meta">
      <span>{platformLabel(item.platform)}</span><span>{displaySource(item)}</span>
      <span>当时的心境 · {item.mood}</span>{item.calibrated && <span>校准前</span>}
    </div>
    <h2>{title(row)}</h2>
    {plan && <p className="archive-plan">{plan.inferred && "推测 · "}{plan.status === "overdue" ? "结果待确认" : "计划中"}
      {plan.due && " · 原定 " + fmtTime(plan.due,false)}</p>}
    <blockquote className="archive-prose">{text || item.excerpt}</blockquote>
    {!text && Array.from(item.excerpt).length >= 140 && <button onClick={read} disabled={loading}>
      {loading ? "读取中…" : "展开完整原话"}</button>}
    {error && <p role="alert">{error}</p>}
    <button onClick={() => go("timeline/" + item.session_id + "/" + item.id)}>回看这段对话<ArrowUpRight/></button>
    {review?.(item)}
  </>;
}

function Reading({ row, query, correct, review }: Props & {row:Entry; query:string}) {
  if (row.type === "memory") return <Note note={row.item} query={query}/>;
  if (row.type === "moment") return <Experience row={row} review={review}/>;
  const i = row.item;
  return <>
    <div className="archive-meta">
      <span>{i.retention === "temporary" ? "暂时参考" : i.retention === "confirmed" ? "本人确认" :
        i.tentative ? "推测" : i.retention === "reinforced" ? "多次印证" : "日常观察"}</span>
      {i.count > 1 && <span>提及 {i.count} 次</span>}
      {i.situation && <span>{i.situation}</span>}
    </div>
    {i.category === "用语" && <h2>「{i.term}」</h2>}
    <div className="archive-prose">{i.meaning}</div>
    <h3>我的原话{Array.from(i.excerpt).length >= 220 ? "摘录" : ""}</h3>
    <blockquote className="archive-prose">{i.excerpt}</blockquote>
    {correct?.(i)}
  </>;
}

export function PersonalArchive({data, path, children, correct, review}: Props) {
  const { currentSoul: soul, overview, mems, setCreating, go, route } = useApp();
  const topic = route.page === "shared" && route.soulId === soul?.id ? route.topic : undefined;
  const [tab, pick] = useState<Shelf>(route.page === "shared" && route.level || "all");
  const [mode, browse] = useState<"notes" | "stories" | "photos">(topic !== undefined ? "stories" : "notes");
  const inBook = !!(mode === "stories" && soul && path && data);
  const album = !!(mode === "photos" && soul);
  const [query, search] = useState("");
  const [kind, filter] = useState("");
  const [oldest, sort] = useState(false);
  const [limit, show] = useState(40);
  const [selected, select] = useState("");
  const [reading, read] = useState(!!topic);
  const [settings, configure] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLElement>(null);
  const history = useMoments(data,path);
  const globalId = overview.global_namespace_id;
  const about = !soul || (tab === "about" && soul.share_global);
  const chapter: Shelf = about ? "about" : tab === "about" ? "all" : tab;
  useEffect(() => {
    if (tab === "about" && !about) { pick("all"); search(""); filter(""); select(""); read(false); }
  }, [tab, about]);
  const privateNotes = useMemo(() => personalMemories(mems, soul, globalId), [mems,soul,globalId]);
  const ownerNotes = useMemo(() => !soul || soul.share_global ? personalMemories(mems,undefined,globalId) : [], [mems,soul,globalId]);
  const entries = useMemo(() => archiveEntries(privateNotes,data,history.page.timeline), [privateNotes,data,history.page.timeline]);
  const ownerEntries = useMemo(() => archiveEntries(ownerNotes), [ownerNotes]);
  const revision = [data?.revision,data?.messages,privateNotes.length,privateNotes[0]?.updated_at].join("/");
  const storiesPath = path && data && soul ? path+"/stories" : undefined;
  const [total, countChapters] = useMemoirCount(storiesPath,revision,inBook);
  const rows = useMemo(() => bookPage((about ? ownerEntries : entries).filter(e => about || chapter === "all" || shelfOf(e) === chapter),"all",query,kind,oldest),
    [entries,ownerEntries,about,chapter,query,kind,oldest]);
  const idx = Math.max(0,rows.findIndex(e => e.key === selected));
  const current = rows[idx];
  const related = useMemo(() => current && !about ? linkedTerms(entries, current) : [], [entries,current,about]);
  const mobileOpen = !!current && reading && selected === current.key;
  const notes = about ? ownerNotes : privateNotes;
  const shown = Math.max(limit,idx+1);
  const counts: Record<Shelf,number> = { all:entries.length, core:0, milestone:0, habit:0, daily:0, about:ownerNotes.length };
  for (const row of entries) counts[shelfOf(row)]++;
  // Older chat moments can only add milestones and everyday entries.
  const hasOlder = !about && history.page.more && !["core","habit"].includes(chapter) && !kind;
  function reset() {
    read(false);
    show(40);
    select("");
    if (list.current) list.current.scrollTop=0;
  }
  function open(entry: Entry, linked = false) {
    if (linked) {
      pick(shelfOf(entry));
      filter("");
      search("");
    }
    select(entry.key);
    read(true);
    if (linked) show(40);
    requestAnimationFrame(() => {
      list.current?.querySelector("[aria-current=true]")?.scrollIntoView({block:"nearest"});
      if (window.matchMedia("(max-width: 760px)").matches) reader.current?.focus({preventScroll:true});
    });
  }
  // The two levels that never fade are written in the same short form as on the home page.
  const keepable = !!soul && !about && !inBook && (chapter === "core" || chapter === "milestone");
  const writing = inBook ? "note" : about && soul ? "note" : kind && Object.hasOwn(KIND, kind) ? kind :
    chapter === "milestone" ? "agreement" : "note";
  const action = about && soul ? "写专属手记" : writing === "note" ? "写手记" : "记" + kindLabel(writing);
  const compose = <Button className="archive-compose" variant="outline" onClick={() => keepable ? setKeeping(true) : setCreating(true,writing)}>
    <Feather/>{keepable ? chapter === "core" ? "铭刻一件事" : "记约定" : action}</Button>;
  return <div className="personal-archive page" data-reading={inBook ? reading : !album && mobileOpen}>
    {!soul && <header className="page-head"><div><h1>关于我</h1></div><div className="page-actions">{compose}</div></header>}
    {soul && <div className="archive-nav">
      <div className="archive-mode-bar" role="tablist" aria-label="浏览方式">
        <button type="button" role="tab" aria-selected={!inBook && !album} aria-pressed={!inBook && !album} onClick={() => { browse("notes"); reset(); }}>
          <BookOpen/>点滴<span>{counts.all}{history.page.more ? "+" : ""} 条</span>
        </button>
        <button type="button" role="tab" aria-selected={album} aria-pressed={album} onClick={() => { browse("photos"); reset(); }}>
          <Images/>时光与照片
        </button>
        {path && data && (
          <button type="button" role="tab" aria-selected={inBook} aria-pressed={inBook} onClick={() => { browse("stories"); reset(); }}>
            <BookMarked/>长篇回忆{total !== undefined && <span>{total} 篇</span>}
          </button>
        )}
      </div>
      {!inBook && !album && (
        <nav className="archive-subtabs" aria-label="按层级看">
          {(Object.keys(shelves) as Shelf[]).filter(c => c !== "about" || soul.share_global).map(c => (
            <button key={c} type="button" aria-pressed={chapter === c} onClick={() => { pick(c); filter(""); if (about !== (c === "about")) search(""); reset(); }}>
              {c === "about" && <LockKeyhole/>}{shelves[c]}
              <span>{counts[c]}{history.page.more && ["all","milestone","daily"].includes(c) ? "+" : ""}</span>
            </button>
          ))}
        </nav>
      )}
      {children && <Button variant="ghost" onClick={() => configure(true)}><Settings2/>相处设置</Button>}
      {!inBook && !album && (keepable || writing !== "note") && compose}
    </div>}
    {album && soul ? <SharedAlbum key={soul.id} soul={soul}/> : inBook && storiesPath && data ? <Memoirs initialTopic={topic} key={storiesPath} path={storiesPath} paused={data.paused}
      revision={revision} onCount={countChapters}
      read={read} settings={()=>configure(true)}/> : <div className="archive-pages">
      <section className="archive-index" aria-label="目录">
        <div className="archive-search">
          <Search/>
          <input type="search" value={query} aria-label="搜索共同记忆" placeholder="搜索正文、用语、原话摘录…" onChange={e=>{search(e.target.value);reset();}}/>
          {query && <button aria-label="清空搜索" onClick={()=>{search("");reset();}}><X/></button>}
        </div>
        <div className="archive-tools">
          {chapter !== "habit" && (
            <Select value={kind || "__all__"} onValueChange={v => { filter(v === "__all__" ? "" : v); reset(); }}>
              <SelectTrigger size="sm" aria-label="记忆类型" className="h-8 min-w-[104px] bg-card text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">全部类型</SelectItem>
                {[...new Set(notes.map(n=>n.kind))].map(k=><SelectItem key={k} value={k}>{kindLabel(k)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select value={oldest ? "old" : "new"} onValueChange={v => { sort(v === "old"); reset(); }}>
            <SelectTrigger size="sm" aria-label="时间顺序" className="h-8 min-w-[104px] bg-card text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">从新到旧</SelectItem>
              <SelectItem value="old">从旧到新</SelectItem>
            </SelectContent>
          </Select>
          <span role="status">{rows.length}{hasOlder && "+"} 条</span>
        </div>
        {!about && chapter !== "all" && <p className="archive-shelf">{LEVEL_DESC[chapter as keyof typeof LEVEL_DESC]}</p>}
        <div ref={list} className="archive-list">
          {rows.slice(0,shown).map(row => {
            const excerpt=preview(row,query);
            return <button key={row.key} className="archive-item" aria-current={row===current} onClick={()=>open(row)}>
              <span className="archive-stamp">
                {row.type === "memory" && ["core","milestone"].includes(levelOf(row.item)) && <i data-kept=""/>}
                {label(row)}<time dateTime={row.at}>{fmtTime(row.at,false)}</time>
              </span>
              <strong>{title(row).slice(0,140)}</strong>
              {excerpt && <span className="archive-excerpt">{excerpt}</span>}
            </button>;
          })}
          {!rows.length && <p className="archive-empty">{query || kind ? "没有匹配的记录" : "还没有这类记录"}</p>}
          {shown < rows.length && <Button variant="ghost" onClick={()=>show(shown+40)}>加载更多 · 还有 {rows.length-shown} 项</Button>}
          {hasOlder && <Button variant="ghost" disabled={history.loading} onClick={history.more}>
            {history.loading ? "读取中…" : "加载更早的相处记录"}</Button>}
          {history.error && hasOlder && <p role="alert">{history.error}</p>}
        </div>
      </section>
      <section className="archive-reader" aria-label="阅读全文" tabIndex={-1} ref={reader}>
        {current ? <>
          <div className="archive-bar">
            <button className="archive-back" onClick={()=>{read(false); requestAnimationFrame(()=>list.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus());}}><ArrowLeft/>目录</button>
            <span>{about ? "关于我 · " + label(current) : label(current)} · {fmtTime(current.at,false)}</span>
            <div>
              <button aria-label="上一篇" disabled={idx===0} onClick={()=>open(rows[idx-1])}><ChevronLeft/></button>
              <span>{idx+1} / {rows.length}</span>
              <button aria-label="下一篇" disabled={idx+1===rows.length} onClick={()=>open(rows[idx+1])}><ChevronRight/></button>
            </div>
          </div>
          <article key={current.key} tabIndex={0} aria-label="档案正文">
            <Reading row={current} query={query} correct={correct} review={review}/>
            {related.length > 0 && <div className="archive-links">
              <h3>{current.type === "insight" ? "提到这个说法的记忆" : "文中的默契"}</h3>
              {related.map(link => <button key={link.key} onClick={() => open(link,true)}>
                <span>{title(link).slice(0,80)}</span>
                {link.type === "insight" ? <span>{link.item.meaning}</span> : <time>{fmtTime(link.at, false)}</time>}
                <ArrowUpRight/>
              </button>)}
            </div>}
          </article>
        </> : <div className="archive-blank"><BookMarked/>
          {query || kind ? <Button variant="outline" onClick={()=>{filter("");search("");reset();}}>清除筛选</Button>
            : <Button variant="outline" onClick={()=>keepable ? setKeeping(true) : setCreating(true,writing)}>{about && soul ? "写专属手记" : "记一件事"}</Button>}
        </div>}
      </section>
    </div>}
    {keeping && soul && <Remember soul={soul} first={chapter === "milestone" ? "promise" : "core"} close={() => setKeeping(false)} saved={() => {}}/>}
    {children && <Dialog open={settings} onOpenChange={configure}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle><HeartHandshake className="mr-2 inline size-5"/>相处设置</DialogTitle>
        <DialogDescription className="sr-only">印象、语气、称呼和学习记录</DialogDescription>
        <div className="aside-impression">{children}</div>
        <Button variant="outline" onClick={()=>{configure(false);go("people/"+soul?.id);}}>设置不同场合的称呼<ArrowRight/></Button>
      </DialogContent>
    </Dialog>}
  </div>;
}
