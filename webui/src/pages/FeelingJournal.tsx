import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { ErrorNote } from "../bits";
import { fmtRel, fmtTime, PLATFORM } from "../labels";
import { moodLabel } from "../lib/soulHome";
import { useApp } from "../store";
import {
  arcPoints, cardText, displaySource, dispositions, pendingText, previewKey,
  type Disposition, type FeelingPage, type Feelings, type Moment, type ResponsePreview,
} from "../lib/feelings";
import type { Correction, Relationship } from "./RelationshipPanel";

type Props = {
  moment?: string;
  path: string; data: Relationship; soul: string; person: string; busy: boolean; error: string | null;
  save: (changes: Correction, revision: number) => Promise<boolean>; close: () => void;
};

function Changes({ state }: { state: Feelings }) {
  const points = arcPoints(state);
  if (points.length < 2) return null;
  return <ol aria-label="最近的心境变化" className="my-4 flex items-start">
    {points.map((point, index) => {
      const now = index === points.length - 1;
      return <li key={index} className={cn("relative min-w-0 text-xs", !now && "flex-1",
        now ? "font-semibold text-primary" : "text-muted-foreground")} aria-current={now ? "step" : undefined}>
        <span aria-hidden className={cn("mb-2 ml-2 block size-2 rounded-full", now ? "bg-primary ring-4 ring-primary/15" : "bg-primary/40")}/>
        {!now && <span aria-hidden className="absolute top-1 right-0 left-6 h-px bg-primary/30"/>}
        <span title={point.at ? fmtTime(point.at) : undefined}>{moodLabel(point.mood)}</span>
      </li>;
    })}
  </ol>;
}

export function FeelingSummary({ state, open, compact = false }: { state: Feelings; open: () => void; compact?: boolean }) {
  const { status, body } = cardText(state);
  if (!state.enabled) return null;
  if (compact) return <button type="button" onClick={open} className="flex w-full flex-wrap items-center gap-2 py-4 text-left text-sm text-primary hover:underline">
    <img src="/anima-small.svg" className="soul-mark size-6" alt=""/>
    <strong className="font-semibold">{state.mood}</strong>
    <span className="min-w-0 flex-1 text-muted-foreground">{state.locked ? "心境已锁定" : state.pending ? pendingText(state.pending) : status}</span>
    相处记录 →
  </button>;
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-medium text-primary">
        <img src="/anima-small.svg" width={24} height={24} className="soul-mark" alt=""/>此刻心境
        <strong className="text-lg font-semibold text-foreground">{state.mood}</strong>
      </h2>
      <span className="text-xs text-muted-foreground">{state.locked || state.paused || state.inferred ? status :
        state.last_at ? fmtRel(state.last_at) : "等一次私聊"}</span>
    </div>
    <Changes state={state}/>
    <p className="mb-2 mt-2 text-pretty text-sm leading-6 text-muted-foreground">{state.locked ? body :
      state.threads.length > 1 ? "还有 " + state.threads.length + " 件事放在心上。" :
      state.pending ? pendingText(state.pending) + "。" :
      state.last_at ? state.reason : "聊天时，值得在意的片段会留在这里。"}</p>
    <button type="button" className="min-h-8 text-sm font-medium text-primary hover:underline" onClick={open}>
      {state.timeline.length ? "查看相处记录" : "了解心境如何变化"} →
    </button>
  </div>;
}

export function MomentRow({ item, data, save, busy, close, inArchive, initial = false }: Pick<Props, "data" | "save" | "busy" | "close"> & { item: Moment; inArchive?: boolean; initial?: boolean }) {
  const { go } = useApp();
  const [expanded, setExpanded] = useState(initial);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!initial) return;
    const frame = requestAnimationFrame(() => {
      trigger.current?.focus({ preventScroll: true });
      trigger.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [initial]);
  const [choice, setChoice] = useState(item.kind);
  const [revision, setRevision] = useState(data.revision);
  const outdated = data.revision !== revision;
  const reset = () => { setRevision(data.revision); setChoice(item.kind); };
  const apply = async (kind: string) => {
    if (await save({ reading: { id: item.id, kind } }, revision)) setExpanded(false);
  };
  const original = data.feelings.choices[item.original];
  const toggle = () => { if (!expanded) reset(); setExpanded(!expanded); };
  return <li className={cn("relative min-w-0 last:pb-0", !inArchive && "pl-6")}>
    {inArchive ? <Button type="button" size="sm" variant="outline" aria-expanded={expanded} onClick={toggle}>
      {expanded ? "收起修正" : "修正这段经历"}
    </Button> : <>
    <span aria-hidden className={cn("absolute top-4 left-0 size-2 rounded-full", item.ignored || item.calibrated ? "bg-muted-foreground/40" : "bg-primary")}/>
    <button ref={trigger} type="button" aria-expanded={expanded} className="flex min-h-12 scroll-mt-4 w-full items-start gap-3 py-2 text-left hover:text-primary"
      onClick={toggle}>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-sm font-medium", item.ignored && "text-muted-foreground")}>
          {item.label}{item.topic_label && " · " + item.topic_label}
          {!item.ignored && <span className="ml-2 text-primary">{moodLabel(item.mood)}</span>}
        </span>
        <span className="mt-1 block text-xs leading-5 text-muted-foreground">
          <time dateTime={item.at}>{fmtTime(item.at)}</time> · {PLATFORM[item.platform] ?? item.platform} · {displaySource(item)}
          {item.calibrated && " · 校准前"}
        </span>
      </span>
      <span className="shrink-0 text-sm text-primary">{expanded ? "收起" : "查看与修正"}</span>
    </button>
    </>}
    {expanded && <div className="mb-3 space-y-3 rounded-xl bg-muted/60 p-4 text-sm">
      {!inArchive && <blockquote className="whitespace-pre-wrap break-words leading-6 [overflow-wrap:anywhere]">“{item.excerpt}{item.excerpt.length >= 140 ? "…" : ""}”</blockquote>}
      <p className="leading-6 text-muted-foreground">{item.reason}
        {item.correction && original && " 原先识别为「" + original.label + "」。"}
        {item.calibrated && " 这条在上次手动校准之前，保留记录，不再影响当前心境。"}
        {item.excluded && " 原话已从相处学习里排除，重新采用也会恢复说话习惯的学习。"}
      </p>
      {!inArchive && <button type="button" className="text-primary hover:underline" onClick={() => {
        close(); go("timeline/" + item.session_id + "/" + item.id);
      }}>回看这段对话 →</button>}
      {outdated ? <div role="alert" className="space-y-2"><p>这段关系已更新。请核对最新记录，再决定如何修改。</p>
        <Button size="sm" variant="outline" onClick={reset}>重新核对</Button></div> :
        item.excluded ? <div><Button size="sm" disabled={busy} onClick={() => void save({ source_id:item.id, excluded:false }, revision)}>重新采用原话</Button></div> :
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[min(100%,165px)] flex-1 space-y-2">
              <span className="block font-medium">这句话更像什么</span>
              <Select disabled={busy} value={choice} onValueChange={setChoice}>
                <SelectTrigger aria-label="这句话更像什么" className="h-10 w-full bg-card">
                  <SelectValue/>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(data.feelings.choices).map(([key, v]) =>
                    <SelectItem key={key} value={key}>{v.label} · {moodLabel(v.mood)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button disabled={busy || (choice === item.kind && !item.ignored && item.origin !== "model")} onClick={() => void apply(choice)}>
              {item.origin === "model" && item.kind === choice ? "确认解读" : "保存修正"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {!item.ignored && <Button variant="outline" size="sm" disabled={busy} onClick={() => void apply("ignore")}>忽略这次感受</Button>}
            {item.correction && <Button variant="outline" size="sm" disabled={busy} onClick={() => void apply("auto")}>恢复原解读</Button>}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">只调整这次心境的依据。原对话和其他记忆都会保留。</p>
        </>}
    </div>}
  </li>;
}

function History({ path, data, busy, save, close, moment }: Props) {
  const [anchors, setAnchors] = useState<string[]>([]);
  const [previous, setPrevious] = useState<FeelingPage & { revision: number; anchor: string }>();
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState(0);
  const before = anchors.at(-1);
  useEffect(() => {
    setProblem("");
    if (!before) return;
    let active = true;
    void api.get<FeelingPage & { revision: number }>(path + "/moments?before=" + encodeURIComponent(before))
      .then(page => { if (active) setPrevious({ ...page, anchor: before }); })
      .catch(e => { if (active) setProblem((e as Error).message); });
    return () => { active = false; };
  }, [path, before, data.revision, retry]);
  const page = before ? previous?.anchor === before ? previous : null : data.feelings;
  const changed = !!(before && previous && previous.revision !== data.revision);
  const state = data.feelings;
  const last = page?.timeline.at(-1);
  return <>
    {!before && !state.locked && state.threads.length > 0 && <section className="space-y-2 rounded-xl bg-primary/5 p-4">
      <h3 className="font-medium text-primary">还在心上的事</h3>
      <ul className="space-y-1">
        {state.threads.map(t => <li key={t.kind + "/" + t.topic} className="flex flex-wrap justify-between gap-1 text-sm leading-6">
          <span>{pendingText(t)}</span>
          <span className="text-xs leading-6 text-muted-foreground">{t.due ? "原定 " + fmtTime(t.due, false) : fmtRel(t.since)}</span>
        </li>)}
      </ul>
    </section>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">{before ? "较早的经历" : "最近的经历"}</h3>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ paused: !data.paused }, data.revision)}>
        {data.paused ? "继续学习" : "暂停学习"}
      </Button>
    </div>
    {data.paused && <p className="text-sm leading-6 text-muted-foreground">暂停期间保留原有理解，不用新私聊更新这段关系。继续后从下一条开始。</p>}
    {problem && <div><ErrorNote error={problem}/><Button size="sm" variant="outline" onClick={() => setRetry(retry + 1)}>重试</Button></div>}
    {!problem && (!page || changed) && <p role="status" className="text-sm text-muted-foreground">正在核对这段经历…</p>}
    {!problem && page && !changed && (page.timeline.length ?
      <ol className="grid min-w-0 divide-y">
        {page.timeline.map(item => <MomentRow key={item.id} initial={moment === item.id && !item.excluded && !item.ignored && !item.calibrated} item={item} data={data} close={close} save={save} busy={busy}/>)}
      </ol> :
      <div className="space-y-2 rounded-xl bg-muted/60 p-4 text-sm leading-6">
        <h3 className="font-medium">先从一次真实的私聊开始</h3>
        <p className="text-muted-foreground">例如聊起前一晚没睡好，角色可能会挂念。等你说睡好了，这份挂念也会慢慢放下。</p>
        <p className="text-muted-foreground">只参考允许记录、身份已确认的新私聊。群聊、预览和导入的旧消息不会改变心境。</p>
      </div>)}
    {(before || page?.more) && <div className="flex flex-wrap justify-between gap-2">
      <Button variant="outline" size="sm" disabled={!before || busy} onClick={() => setAnchors(anchors.slice(0, -1))}>较新的记录</Button>
      <Button variant="outline" size="sm" disabled={!page?.more || !last || changed || busy}
        onClick={() => { if (last) setAnchors([...anchors, last.id]); }}>更早的记录</Button>
    </div>}
  </>;
}

export function useResponsePreview(data: Relationship, path: string, question: string, setting: Disposition) {
  const [view, setView] = useState<{ key: string; value?: ResponsePreview; error?: string }>();
  const key = JSON.stringify([previewKey(path,data), question, setting]);
  useEffect(() => {
    if (!question.trim()) return;
    let active = true;
    const timer = setTimeout(() => {
      void api.post<ResponsePreview>(path + "/preview", { query: question, voice: data.voice, disposition: setting })
        .then(value => { if (active) setView({key,value}); })
        .catch(e => { if (active) setView({key,error:(e as Error).message}); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [key, path, data.voice, question, setting]);
  const result = view?.key === key ? view : undefined;
  return result;
}

const examples = ["我回来了", "我昨晚没睡好", "先听我说完", "帮我想个新点子"];
function Experiment({ data, path, busy, save }: Props) {
  const [question, setQuestion] = useState(examples[0]);
  const [setting, setSetting] = useState<Disposition>(data.feelings.setting);
  const [revision, setRevision] = useState(data.revision);
  const outdated = revision !== data.revision;
  const result = useResponsePreview(data, path, question, setting);
  const preview = result?.value;
  return <div className="space-y-4">
    <label className="block space-y-2 text-sm font-medium">如果这时说
      <Input value={question} aria-label="试试这句话" maxLength={500} onChange={e => setQuestion(e.target.value)} placeholder="输入一句你会说的话" />
    </label>
    <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {examples.map(ex => <button type="button" key={ex} aria-pressed={question === ex}
        className="text-primary hover:underline aria-pressed:font-semibold" onClick={() => setQuestion(ex)}>{ex}</button>)}
    </div>
    <fieldset>
      <legend className="mb-2 text-sm font-medium">表达感情的方式</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {(Object.keys(dispositions) as Disposition[]).map(k => <button key={k} type="button" aria-pressed={setting === k}
          className="min-h-10 rounded-lg border bg-card px-1 text-sm hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
          onClick={() => setSetting(k)}>{dispositions[k]}</button>)}
      </div>
    </fieldset>
    <div aria-live="polite" className="space-y-2 rounded-xl bg-primary/5 p-4">
      <ErrorNote error={result?.error ?? null}/>
      {!question.trim() ? <p className="text-sm">写一句话，就能在这里预览。</p> : preview ? <>
        <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
          <span>{preview.example ? "可能的开场" : "回应方向"} · {dispositions[preview.disposition]}</span>
          <span>本地示例，不会保存对话</span>
        </div>
        {preview.method && <p className="leading-6">{preview.method}</p>}
        {preview.example && <blockquote className="text-lg font-medium leading-8 text-primary">“{preview.example}”</blockquote>}
        {preview.example ? <details className="text-sm leading-6">
          <summary className="cursor-pointer text-primary">为什么会这样说</summary>
          <p className="mt-2">{preview.why} {preview.direction}</p>
        </details> : <p className="text-sm leading-6">{preview.direction || (preview.method && preview.why) || preview.current || preview.attitude || preview.voice ||
          "跟着眼前的话题自然回应，不特意提起过去。"}</p>}
      </> : !result?.error && <span className="text-sm text-muted-foreground" role="status">正在预览…</span>}
    </div>
    <p className="text-xs leading-5 text-muted-foreground">跟随角色时，先看语气设置，再看角色性格。实际措辞由聊天模型生成。</p>
    {outdated ? <div className="space-y-2 text-sm"><p>这段关系已有修改。请重新查看设置后再保存。</p>
      <Button variant="outline" onClick={() => { setRevision(data.revision); setSetting(data.feelings.setting); }}>载入最新设置</Button></div> :
      <div className="sticky -bottom-4 flex flex-wrap items-center justify-between gap-2 border-t bg-card pt-3 pb-2 sm:-bottom-6">
        <Button variant="ghost" onClick={() => setSetting("auto")}>恢复跟随角色</Button>
        <Button disabled={busy || setting === data.feelings.setting} onClick={async () => {
          if (await save({ disposition:setting },revision)) setRevision(revision + 1);
        }}>保存表达方式</Button>
      </div>}
  </div>;
}

export function FeelingJournal(props: Props) {
  const { data, person, soul, busy, close, error } = props;
  const state = data.feelings;
  const [page, setPage] = useState<"history" | "preview">("history");
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="flex max-h-[90dvh] min-w-0 flex-col gap-3 overflow-hidden rounded-2xl bg-card p-4 sm:max-w-xl sm:p-6 [&>*]:min-w-0">
      <header className="space-y-2 pr-6">
        <DialogTitle className="flex items-center gap-2 break-all text-xl">
          <img src="/anima-small.svg" className="soul-mark size-8 shrink-0" alt=""/><span className="line-clamp-2">{soul}与{person}的相处</span>
        </DialogTitle>
        <DialogDescription className="text-pretty leading-6">此刻{moodLabel(state.mood)} · {state.locked ? "已锁定，可在伙伴设置里校准。" :
          state.inferred ? "模型的推测，可以修正。" : "心情会随时间缓和，已发生的事仍会保留。"}</DialogDescription>
      </header>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
        {(["history","preview"] as const).map(p => <button type="button" key={p} aria-pressed={p === page}
          className="min-h-10 rounded-lg text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:font-medium aria-pressed:text-foreground"
          onClick={() => setPage(p)}>{p === "history" ? "相处记录" : "试一句话"}</button>)}
      </div>
      <div key={page} className="scroll-thin -mx-1 min-h-0 space-y-3 overflow-y-auto overscroll-contain px-1">
        {page === "history" ? <><Changes state={state}/><History {...props}/></> : <Experiment {...props}/>}
      </div>
      <ErrorNote error={error}/>
    </DialogContent>
  </Dialog>;
}
