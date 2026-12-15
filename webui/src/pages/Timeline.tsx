import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, FileUp, MessagesSquare, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, type ChatEvent } from "../api";
import { useApp } from "../store";
import { Empty, ErrorNote, Loading, Page, Tag } from "../bits";
import { FORMAT, fmtTime } from "../labels";
import "./timeline.css";

type Entry = {
  id: string; platform: string; title: string; event_count: number; sort_at: string;
  partner: string | null; event_id: string | null; snippet: string | null;
};
type Results = { items: Entry[]; total: number };
type Slice = { total: number; offset: number; events: (ChatEvent & { mine: boolean; speaker: string })[] };
const LIST = 40;
const MESSAGES = 50;
const entryKey = (s: Entry) => s.event_id ?? s.id;

export default function Timeline() {
  const { route } = useApp();
  const focus = route.page === "timeline" ? route.id : undefined;
  const anchor = route.page === "timeline" ? route.eventId : undefined;
  return <Archive key={focus + "/" + anchor} focus={focus} anchor={anchor}/>;
}

function Archive({ focus, anchor }: { focus?: string; anchor?: string }) {
  const { chars, go } = useApp();
  const [who, setWho] = useState("all");
  const [draft, setDraft] = useState("");
  const [q, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [results, setResults] = useState<Results>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState<string[]>(focus ? [focus] : []);
  const filters = [["all", "全部"], ...chars.map(c => [c.id, c.name]), ["none", "未关联角色"]];
  useEffect(() => {
    let current = true;
    setResults(undefined);
    setError("");
    void api.post<Results>("/timeline", {
      q, session_id: focus, offset, limit: LIST, unassigned: who === "none",
      character_id: who === "none" || who === "all" ? null : who,
    }).then(value => {
      if (!current) return;
      if (!value.items.length && offset > 0) setOffset(0);
      else setResults(value);
    }).catch((e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [focus, who, q, offset, retry]);
  const reset = (query: string, filter: string) => {
    setOffset(0);
    setQuery(query);
    setDraft(query);
    setWho(filter);
    setOpen([]);
    setRetry(n => n + 1);
  };
  const groups = new Map<string, Entry[]>();
  for (const entry of results?.items ?? []) {
    const date = fmtTime(entry.sort_at, false);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(entry);
  }
  const pager = results && results.total > LIST && <Pager offset={offset} total={results.total} size={LIST} label="对话列表"
    move={next => { setOffset(next); setOpen([]); document.querySelector("main")?.scrollTo(0, 0); }}/>;
  const back = <Button variant="outline" size="sm" onClick={() => go("timeline")}><ArrowLeft/>全部对话</Button>;
  return <Page title="时间线" desc={focus ? "已定位到原始对话。你可以翻页查看当时的上下文。" :
    "本机搜索不调用模型。删除记忆会保留原文，导入记录可按批次撤销。"}
    actions={focus ? back : <Button size="sm" variant="outline" onClick={() => go("import")}><FileUp/>导入聊天记录</Button>}>
    {!focus && <div className="timeline-tools">
      <form role="search" onSubmit={e => { e.preventDefault(); reset(draft.trim(), who); }}>
        <Search aria-hidden size={17}/>
        <input aria-label="搜索标题或原文" value={draft} onChange={e => setDraft(e.target.value)} maxLength={256}
          placeholder="搜索对话标题或一句原话" autoComplete="off"/>
        {(draft || q) && <button aria-label="清空搜索" type="button" onClick={() => reset("", who)}><X size={16}/></button>}
        <Button size="sm" type="submit">搜索</Button>
      </form>
      <div className="timeline-filters" aria-label="按角色筛选">
        {filters.map(([id, name]) => <button key={id} onClick={() => reset(draft.trim(), id)}
          aria-pressed={who === id}>{name}</button>)}
      </div>
    </div>}
    {error ? <><ErrorNote error={error}/><Button variant="outline" onClick={() => setRetry(n => n + 1)}>重新加载</Button></> :
      !results ? <Loading/> : !results.total ? (
        <Empty title={focus ? "找不到这段原文，可能已撤销导入" : q || who !== "all" ? "没有匹配的原文" : "还没有对话记录"}>
          {focus ? "回到全部对话，试试按关键词查找。" : q || who !== "all" ?
            <button onClick={() => reset("", "all")} className="text-primary">清空搜索和筛选</button> :
            "可以导入旧记录，也可以在试聊里打开保存对话。"}
        </Empty>
      ) : <>
        {!focus && <div className="timeline-meta">
          <span role="status">{q ? <>“{q}” · {results.total.toLocaleString()} 处匹配</> : <>共 {results.total.toLocaleString()} 段对话</>}</span>
          {pager}
        </div>}
        {Array.from(groups, ([day, list]) => <section className="timeline-day" key={day}>
          <h2>{day}</h2>
          {list.map(s => {
            const key = entryKey(s);
            const expanded = open.includes(key);
            const format = s.platform.replace("import:", "");
            return <article key={key} data-expanded={expanded}>
              <button className="timeline-summary" type="button" aria-expanded={expanded}
                onClick={() => setOpen(prev => expanded ? prev.filter(id => id !== key) : [...prev, key])}>
                <ChevronRight className={cn("size-4 shrink-0 text-faint transition-transform", expanded && "rotate-90")}/>
                <MessagesSquare className="hidden size-4 shrink-0 text-muted-foreground sm:block"/>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate font-medium">{s.title || "未命名对话"}</strong>
                  {s.snippet && <span className="mt-1 line-clamp-2 text-[13px] text-muted-foreground"><Mark text={s.snippet} q={q}/></span>}
                  <small>{s.partner || "未关联角色"} · {s.event_count.toLocaleString()} 条{q && !s.event_id && " · 标题匹配"}</small>
                </span>
                <span className="hidden shrink-0 sm:flex"><Tag>{FORMAT[format] ?? s.platform}</Tag></span>
                <time>{fmtTime(s.sort_at).slice(-5)}</time>
              </button>
              {expanded && <Conversation id={s.id} anchor={s.event_id ?? anchor} q={q}/>}
            </article>;
          })}
        </section>)}
        {pager && <div className="flex justify-end">{pager}</div>}
      </>}
  </Page>;
}

function Pager({ total, offset, size, move, label }: {
  total: number; offset: number; size: number; move: (next: number) => void; label: string;
}) {
  const current = Math.floor(offset / size) + 1;
  const pages = Math.ceil(total / size);
  return <form className="timeline-pager" key={current} onSubmit={e => {
      e.preventDefault();
      const n = Number(new FormData(e.currentTarget).get("page"));
      if (Number.isInteger(n) && n >= 1 && n <= pages) move((n - 1) * size);
    }}>
    <button type="button" aria-label={label + "上一页"} disabled={current <= 1} onClick={() => move(offset - size)}><ArrowLeft size={15}/></button>
    <input name="page" aria-label={label + "页码"} type="number" min={1} max={pages} required defaultValue={current}
      onFocus={e => e.target.select()}/>
    <span>/ {pages}</span>
    <button type="submit" aria-label={label + "跳转"}>跳转</button>
    <button type="button" aria-label={label + "下一页"} disabled={current >= pages} onClick={() => move(offset + size)}><ArrowRight size={15}/></button>
  </form>;
}

function Mark({ text, q }: { text: string; q: string }) {
  const start = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  return start < 0 ? <>{text}</> : <>{text.slice(0, start)}<mark>{text.slice(start, start + q.length)}</mark>{text.slice(start + q.length)}</>;
}

function Conversation({ id, anchor, q }: { id: string; anchor?: string; q: string }) {
  const [request, setRequest] = useState<{ offset?: number; anchor?: string }>({ anchor });
  const [page, setPage] = useState<Slice>();
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    setError("");
    setPage(undefined);
    void api.get<Slice>("/sessions/" + encodeURIComponent(id) + "/window", { ...request, limit: MESSAGES })
      .then(next => { if (current) setPage(next); })
      .catch((e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [id, request]);
  useEffect(() => {
    if (!page) return;
    const frame = requestAnimationFrame(() => {
      const region = box.current;
      if (!region) return;
      const card = region.closest("article");
      if (target.current) {
        const item = target.current.getBoundingClientRect();
        const gap = Math.max(0, (region.clientHeight - item.height) / 2);
        region.scrollTop += item.top - region.getBoundingClientRect().top - gap;
        card?.scrollIntoView({ block: "center" });
      } else {
        region.scrollTop = 0;
        if (region.getBoundingClientRect().top > window.innerHeight * .65)
          card?.scrollIntoView({ block: "center" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  if (error) return <div className="p-4"><ErrorNote error={error}/>
    <Button size="sm" variant="outline" onClick={() => setRequest({ offset: 0 })}>从头查看</Button></div>;
  if (!page) return <Loading/>;
  if (!page.events.length) return <p role="status" className="p-4 text-sm text-muted-foreground">本页没有原始消息。</p>;
  return <div className="timeline-conversation">
    <div className="timeline-meta">
      <span role="status">第 {page.offset + 1}–{page.offset + page.events.length} 条，共 {page.total.toLocaleString()} 条</span>
      {page.total > MESSAGES && <Pager label="消息" offset={page.offset} total={page.total} size={MESSAGES}
        move={offset => setRequest({ offset })}/>}
    </div>
    <div ref={box} role="region" aria-label="原始对话" tabIndex={0} className="timeline-conversation-body scroll-thin">
      {page.events.map((e, i) => {
        const selected = anchor === e.id;
        return <div key={e.id} ref={selected ? target : undefined} data-mine={e.mine} data-selected={selected}>
          <div className="timeline-speaker">
            <span>{e.speaker}</span>
            <time>{e.time_estimated ? "原文无时间" : fmtTime(e.occurred_at)}</time>
            <span>#{page.offset + i + 1}</span>
          </div>
          <p><Mark text={e.content} q={q}/></p>
        </div>;
      })}
    </div>
  </div>;
}
