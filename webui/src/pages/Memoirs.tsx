import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, History, Quote, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { api } from "../api";
import { fmtTime, platformLabel } from "../labels";
import { StoryWriter } from "./StoryWriter";
import "./memoirs.css";

type Chapter = { id:string; title:string; count:number; start:string; end:string; preview:string };
export type Passage = {
  id:string; version:string; edited:boolean; at:string; estimated:boolean; platform:string;
  kind:"event"|"memory"; text:string;
};
type Page = {
  chapters:Chapter[]; writer_grants?:string[]; topic:string; hidden:number; paragraphs:Passage[][];
  offset:number; next:number|null; previous:number|null;
};
type Source = { original:string; text:string; version:string; phrase?:string; interpretation?:string };
type Action = "correct"|"reset"|"remove"|"restore";
type Position = {topic:string; offset:number};

function SourceReader({path, rows, chapter, titles, close, saved,suggestion}: {
  suggestion?:string;
  path:string; rows:Passage[]; chapter?:Chapter; titles:string[];
  close:()=>void; saved:(topic:string, action:Action)=>void;
}) {
  const [index, pick] = useState(0);
  const item = rows[index];
  const [source, show] = useState<Source>();
  const [editing, edit] = useState(false);
  const [draft, change] = useState("");
  const [meaning, explain] = useState("");
  const [title, rename] = useState(chapter?.title ?? "");
  const [error, report] = useState("");
  const [saving, busy] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<Source>(path+"/"+encodeURIComponent(item.id)).then(value => {
      if (!active) return;
      if (value.version !== item.version) { report("这段已经更新。关闭后请刷新回忆。"); return; }
      show(value);
      change(value.text);
      explain(value.interpretation ?? "");
    }).catch(e => { if (active) report(e.message); });
    return () => { active = false; };
  }, [path, item]);
  const phrase=suggestion || source?.phrase;
  async function save(action:Action) {
    if (saving || !source) return;
    busy(true); report("");
    try {
      const result = await api.patch<{topic:string}>(path, {
        id:item.id, version:item.version, action,
        ...(action==="correct" && meaning.trim() && phrase ? {phrase,interpretation:meaning.trim()} : {}),
        ...(action==="correct" ? {text:draft.trim(), topic:title.trim()} : {}),
      });
      saved(result.topic, action);
    } catch (err) { report((err as Error).message); busy(false); }
  }
  const raw = item.kind === "event" ? "私聊原话" : "手记原文";
  return <Dialog open onOpenChange={open => { if (!open && !saving) close(); }}>
    <DialogContent className="memoir-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogTitle>{editing ? "纠正这段回忆" : raw}</DialogTitle>
      <DialogDescription>{item.kind==="event" ? platformLabel(item.platform) : "专属手记"} · {item.estimated ? "时间不详" : fmtTime(item.at)}</DialogDescription>
      {rows.length>1 && !editing && <div className="memoir-controls">
        {rows.map((entry,i)=><Button key={entry.id} size="sm" disabled={saving} variant={i===index ? "default":"outline"}
          onClick={()=>{if (i!==index) {show(undefined); report(""); pick(i);}}}>第 {i+1} 条</Button>)}
      </div>}
      {source ? <>
        <blockquote tabIndex={0}>{source.original}</blockquote>
        {editing ? <>
          <label>所属主题<input value={title} list="existing-topics" maxLength={48} onChange={e=>rename(e.target.value)}/>
            <datalist id="existing-topics">{titles.map(t=><option key={t} value={t}/>)}</datalist></label>
          {phrase && <label>我当时说「{phrase}」的意思
            <input value={meaning} placeholder="用自己的话解释，留空可清除" maxLength={200} onChange={e=>explain(e.target.value)}/>
          </label>}
          <label>回忆正文<textarea rows={phrase ? 3 : 5} maxLength={2000} value={draft} onChange={e=>change(e.target.value)}/></label>
          <small>只改长篇回忆，保留原始记录。填写已有主题名可以合并到同一篇。</small>
        </> : item.edited && <div className="memoir-revision"><small>纠正后</small><p>{source.text}</p>{source.phrase && <p>「{source.phrase}」 · {source.interpretation}</p>}</div>}
        <div className="memoir-controls memoir-actions">
          {!chapter ? <Button disabled={saving} onClick={()=>void save("restore")}>恢复到回忆</Button>
          : editing ? <>
            <Button disabled={saving} variant="ghost" onClick={()=>{edit(false);rename(chapter.title);change(source.text);explain(source.interpretation??"");report("");}}>取消</Button>
            <Button disabled={saving || !draft.trim() || !title.trim()} onClick={()=>void save("correct")}>保存纠正</Button>
          </> : <>
            <Button disabled={saving} variant="ghost" onClick={()=>void save("remove")}>移出长篇</Button>
            {item.edited && <Button disabled={saving} variant="outline" onClick={()=>void save("reset")}>恢复自动整理</Button>}
            <Button disabled={saving} onClick={()=>edit(true)}>纠正</Button>
          </>}
        </div>
      </> : !error && <p>正在核对原始记录…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>;
}

function period(chapter:Chapter) {
  const {start,end} = chapter;
  if (!start) return end ? "至 "+fmtTime(end,false) : "时间不详";
  const first = fmtTime(start,false);
  return !end || fmtTime(end,false)===first ? first : first + "  —  " + fmtTime(end,false);
}

export function Memoirs({path, paused, revision, read, settings}:{
  path:string; paused:boolean; revision:string; read:(open:boolean)=>void; settings:()=>void;
}) {
  const [page, show] = useState<Page>();
  const [position, move] = useState<Position>({topic:"",offset:0});
  const [source, inspect] = useState<Passage[]>();
  const [suggestion, suggest]=useState<string>();
  const [error, report] = useState("");
  const [query, search] = useState("");
  const [status, announce] = useState("");
  const [loading, wait] = useState(true);
  const [flow, continuous] = useState(false);
  const [stopPrompt,stop]=useState(false);
  const reader = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef(position);
  const sequence = useRef(0);
  useEffect(() => {
    if (source) return;
    const seq = ++sequence.current;
    report(""); wait(true);
    api.get<Page>(path, {...latest.current}).then(next => {
      if (seq !== sequence.current) return;
      latest.current={topic:next.topic,offset:next.offset};
      show(next);
      if (!next.paragraphs.length) read(false);
    }).catch(e=>{ if (seq===sequence.current) { report(e.message); show(undefined); read(false); } })
      .finally(()=>{ if (seq===sequence.current) wait(false); });
    return () => { ++sequence.current; };
  }, [path, revision, position, source, read]);
  const chapters = page?.chapters ?? [];
  const singles = chapters.filter(c=>c.count===1).length;
  const current = chapters.find(c=>c.id===page?.topic);
  const removed = page?.topic==="hidden";
  const count = (removed ? page?.hidden : current?.count) ?? 0;
  const needle = query.trim().toLowerCase();
  const filtered = chapters.filter(c=>(c.title+" "+c.preview).toLowerCase().includes(needle));
  const open = (topic:string,offset=0) => {
    announce(""); moveTo({topic,offset}); read(true);
    requestAnimationFrame(()=>reader.current?.focus({preventScroll:true}));
  };
  function moveTo(next:Position) {
    latest.current=next;
    move(next);
  }
  function saved(target:string, action:Action) {
    inspect(undefined);suggest(undefined);
    const newTopic = action==="correct" && target!==page?.topic;
    const leaveBin = removed && page.hidden===1;
    if (newTopic || leaveBin) search("");
    moveTo({topic:newTopic || leaveBin ? target : page?.topic ?? "",offset:newTopic || leaveBin ? 0 : page?.offset ?? 0});
    announce(({correct:"已保存纠正", remove:"已移出，可在目录下方恢复", restore:"已恢复", reset:"已恢复自动整理"})[action]);
  }
  async function stopWriting() {
    if(!stopPrompt) {stop(true);return;}
    try {await api.post(path+"/stop-writing",{});moveTo({...latest.current});}
    catch(e){report((e as Error).message);}
    finally{stop(false);}
  }
  const content = page?.paragraphs.map(rows=>{
    const first=rows[0];
    const label=rows.length>1 ? rows.length+" 条来源" : first.kind==="event" ? "原话" : "原文";
    const revised = rows.some(r=>r.edited);
    return <div className="memoir-passage" key={first.id}>
      <p className="archive-prose">{rows.map(row=><span key={row.id}>{row.text}</span>)}</p>
      <button disabled={loading} onClick={()=>inspect(rows)}>
        <Quote/>{first.estimated ? "时间不详" : fmtTime(first.at,false)} · {label}
        {removed ? " · 恢复" : revised ? " · 已纠正" : "与纠正"}
      </button>
    </div>;
  });
  const empty = paused ? "学习已暂停，之前的回忆会保留。" : "还没有成篇的线索。聊起同一件事时，会在这里慢慢写下去。";
  return <div className="archive-pages memoirs">
    <section className="archive-index" aria-label="回忆目录">
      <div className="archive-search">
        <Search/><input type="search" aria-label="搜索回忆主题" placeholder="搜索主题或开头…" value={query} onChange={e=>search(e.target.value)}/>
        {query && <button aria-label="清空搜索" onClick={()=>search("")}><X/></button>}
      </div>
      <div className="archive-tools">
        <button className="memoir-learning" title="打开相处设置" onClick={settings}>{paused ? "已暂停学习" : "私聊学习中"}</button>
        <span>{chapters.length-singles} 篇{singles ? " · "+singles+" 条线索" : ""}</span>
        <button aria-label="刷新回忆" title="刷新回忆" disabled={loading} onClick={()=>moveTo({...latest.current})}><RefreshCw/></button>
      </div>
      <div ref={list} className="archive-list">
        {filtered.map(ch=><button key={ch.id} className="archive-item" aria-current={current===ch} onClick={()=>open(ch.id)}>
          <span className="archive-stamp">{ch.count===1 ? "正在积累" : ch.count+" 条记录"}<time>{ch.end ? fmtTime(ch.end,false) : "时间不详"}</time></span>
          <strong>{ch.title}</strong><span className="archive-excerpt">{ch.preview}</span>
        </button>)}
        {error && <p role="alert">{error}</p>}
        {!filtered.length && !error && <p className="archive-empty">{loading ? "正在整理…" : needle ? "没有匹配的回忆" : empty}</p>}
      </div>
      {!!page?.writer_grants?.length && <button className="memoir-bin" onClick={()=>void stopWriting()} onBlur={()=>stop(false)}>
        {stopPrompt?"确认停止当前灵魂全部续写":"停止本灵魂全部续写 · "+page.writer_grants.length}
      </button>}
      {!!page?.hidden && <button className="memoir-bin" aria-current={removed} onClick={()=>open("hidden")}><History/>已移出 · {page.hidden}</button>}
    </section>
    <section className="archive-reader" aria-label="长篇回忆" ref={reader} tabIndex={-1} aria-busy={loading}>
      {page && count ? <>
        <div className="archive-bar">
          <button className="archive-back" onClick={()=>{read(false);requestAnimationFrame(()=>list.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus());}}><ArrowLeft/>目录</button>
          <span role="status">{status || (removed ? "可逐条恢复" : count>1 ? "长篇回忆 · 仅自己可见" : "正在积累 · 仅自己可见")}</span>
          <div>
            {page.previous!==null && <button disabled={loading} aria-label="上一页回忆" onClick={()=>open(page.topic,page.previous!)}><ChevronLeft/></button>}
            <span>{page.next!==null || page.previous!==null ? (page.offset+1)+"–"+(page.next??count)+" / " : ""}{count} 条</span>
            {page.next!==null && <button disabled={loading} aria-label="下一页回忆" onClick={()=>open(page.topic,page.next!)}><ChevronRight/></button>}
          </div>
        </div>
        <article key={page.topic+page.offset} aria-label="回忆全文" data-flow={flow && !removed && count>1} tabIndex={0}>
          <header>
            <h2>{current?.title ?? "已移出的片段"}</h2>
            {current && <div>
              <time>{period(current)}</time>
              {count>1 && <button aria-pressed={flow} onClick={()=>continuous(v=>!v)}>
                {flow ? <><Quote/>逐段核对</> : <><BookOpen/>连读</>}
              </button>}
            </div>}
          </header>
          {current ? <StoryWriter key={page.paragraphs.flat().map(r=>r.id+r.version).join("/")} path={path}
            topic={page.topic} offset={page.offset} rows={page.paragraphs.flat()} inspect={(items,phrase)=>{suggest(phrase);inspect(items);}}
            changed={()=>moveTo({...latest.current})} revision={revision+"|"+page.writer_grants?.join("/")}>
            {content}
          </StoryWriter> : content}
          {page.next!==null && <button disabled={loading} onClick={()=>open(page.topic,page.next!)}>继续阅读<ChevronRight/></button>}
        </article>
      </> : <div className="archive-blank"><BookOpen/><span>{loading ? "正在整理…" : error || empty}</span></div>}
    </section>
    {source && <SourceReader path={path} rows={source} chapter={current} titles={chapters.map(c=>c.title)}
      suggestion={suggestion} close={()=>{inspect(undefined);suggest(undefined);}} saved={saved}/>}
  </div>;
}
