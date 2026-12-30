import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { homeAttitude } from "../lib/present";
import { SoulHome, retentionText } from "./SoulHome";
import { PersonalArchive } from "./PersonalArchive";
import { FeelingJournal, FeelingSummary, MomentRow } from "./FeelingJournal";
import { cardText, type Disposition, type Feelings } from "../lib/feelings";
import { VoiceStudio, type Signal, type Voice } from "./VoiceStudio";
import { Waves, ChevronLeft, ChevronRight, MessagesSquare, PencilLine, Quote, CirclePause, CirclePlay, Feather, HeartHandshake, History, Pencil, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ErrorNote, Loading, Tag, useAction } from "../bits";
import { fmtTime, PLATFORM } from "../labels";
import { api, ApiError } from "../api";
import { useApp } from "../store";

const fields = [
  { key: "impression", label: "对这个人的印象", placeholder: "例如，遇到不同意见，会认真追问原因。", Icon: Feather },
  { key: "attitude", label: "相处时的态度", placeholder: "例如，可以坦率地提不同意见，先说清自己在担心什么。", Icon: HeartHandshake },
] as const;
type Key = typeof fields[number]["key"];
type Overrides = Record<Key, string | null>;
type Insight = {
  id: string; term: string; category: string; meaning: string; original: string; situation: string;
  excerpt: string; at: string; history: { meaning: string; corrected_at: string }[];
  retention: keyof typeof retentionText;
  active: boolean; excluded: boolean; count: number; tentative: boolean;
};
type Source = { id: string; session_id: string; excerpt: string; platform: string; label: string; at: string; time_estimated: boolean; excluded: boolean };
export type Relationship = {
  revision: number; paused: boolean; messages: number; feelings: Feelings;
  insights: Insight[]; voice: Voice; muted: string[]; signals: Signal[];
  manual: Overrides; automatic: Record<Key, string>; evidence: Source[];
};
export type Correction = Partial<Overrides> & {
  disposition?: Disposition; reading?: { id: string; kind: string };
  insight_id?: string; meaning?: string; voice?: Voice; muted?: string[]; paused?: boolean; source_id?: string; excluded?: boolean };

// The last reading of each pair, so coming back shows it at once while a fresh one is on its way.
const readings = new Map<string, Relationship>();
addEventListener("anima-lock", () => readings.clear());

export function PairMemory({ person, soul, path, chat, featured }: { person: string; soul: string; path: string; featured?: boolean | "archive"; chat?: () => void }) {
  const { overview, reload } = useApp();
  // A saved turn in the embedded chat refreshes the overview before the next polling tick.
  const homeSnapshot = featured === true ? overview : undefined;
  const [data, keep] = useState(() => readings.get(path));
  const setData = useCallback((next: Relationship) => { readings.set(path, next); keep(next); }, [path]);
  const [problem, setProblem] = useState("");
  const sequence = useRef(0);
  const act = useAction();
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const result = await api.get<Relationship>(path);
      if (seq === sequence.current) { setData(result); setProblem(""); }
    } catch (e) { if (seq === sequence.current) setProblem((e as Error).message); }
  }, [path, setData]);
  useEffect(() => {
    if (act.busy) return;
    void load();
    const tick = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(tick, 30000);
    window.addEventListener("focus", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [load, act.busy, homeSnapshot]);
  async function save(changes: Correction, revision: number) {
    ++sequence.current;
    const updated = await act.run(async () => {
      try { return await api.patch<Relationship>(path, { revision, ...changes }); }
      catch (e) { if (e instanceof ApiError && e.status === 409) await load(); throw e; }
    });
    if (!updated) return false;
    setData(updated);
    if (featured) void reload();
    toast(changes.paused ? "已暂停，之后的消息不会参与学习" : changes.paused === false ? "从下一条私聊继续学习" : "已更新这段关系");
    return true;
  }
  return <>
    {problem && <div><ErrorNote error={problem} /><Button variant="outline" size="sm" onClick={() => void load()}>重试</Button></div>}
    {data ? <RelationshipPanel key={path} path={path} person={person} soul={soul} busy={act.busy} data={data} error={act.error} chat={chat} featured={featured}
      refresh={() => void load()} save={save} clearError={() => act.setError(null)} /> : problem ? (featured === "archive" && <PersonalArchive/>) : <Loading />}
  </>;
}

function RelationshipPanel({ path, person, soul, data: source, busy, error, save, clearError, refresh, chat, featured }: {
  path: string; person: string; soul: string; data: Relationship; busy: boolean; error: string | null;
  featured?: boolean | "archive"; chat?: () => void;
  save: (changes: Correction, revision: number) => Promise<boolean>; clearError: () => void; refresh: () => void;
}) {
  // Keep the homepage and its edit/fix controls on the same reading.
  const data = featured === true ? {
    ...source,
    automatic: { ...source.automatic, attitude: homeAttitude(source.feelings, source.voice.initiative) },
  } : source;
  const [draft, setDraft] = useState<{ values: Overrides; original: Overrides; revision: number }>();
  const { go } = useApp();
  const [sources, setSources] = useState(false);
  const [voice, setVoice] = useState(false);
  const [journal, setJournal] = useState<{ moment?: string }>();
  const openJournal = () => { clearError(); setJournal({}); };
  // Towards the owner everything about talking has a page of its own. A friend only has these few settings.
  const speak = () => { clearError(); if (featured || chat) go("workbench/" + path.split("/").pop() + "/voice"); else setVoice(true); };
  const change = (key: Key, value: string | null) => {
    if (draft) setDraft({ ...draft, values: { ...draft.values, [key]: value } });
  };
  const evidence = <div className="space-y-3 py-4 text-sm">
        <p className="leading-6 text-muted-foreground">本地规则参考最近 60 条可用私聊。相同线索至少出现两次，口头习惯至少出现三次。判断有偏差时可以忽略整条原话。忽略后也不再影响心境判断，原对话会保留。</p>
        {data.evidence.map(item => <div key={item.id} className="border-l-2 border-primary/30 pl-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs text-muted-foreground">{item.label} · {PLATFORM[item.platform] ?? item.platform} · {item.time_estimated ? "原文无日期" : fmtTime(item.at)}</span>
            <Button variant="outline" size="xs" disabled={busy}
              onClick={() => void save({ source_id: item.id, excluded: !item.excluded }, data.revision)}>
              {item.excluded ? "重新采用" : "忽略原话"}
            </Button>
          </div>
          <p className="mt-1 break-all leading-6">{item.excerpt}</p>
          <button type="button" className="mt-1 text-xs text-primary hover:underline"
            onClick={() => { setSources(false); go(`timeline/${item.session_id}/${item.id}`); }}>回看这句话的上下文 →</button>
        </div>)}
        {!data.evidence.length && <p>目前没有足够的重复线索。群聊、试用预览和身份未确认的消息不会参与。</p>}
      </div>;
  const hasPattern = !!data.automatic.impression;
  const edit = () => { clearError(); setDraft({ values: data.manual, original: data.manual, revision: data.revision }); };
  return <section className={featured ? "min-w-0" : "min-w-0 rounded-2xl border bg-card shadow-xs"}>
    {featured ? <>
      {featured === "archive" ? <PersonalArchive data={data} path={path}
        correct={item => <Understanding single data={{ ...data, insights:[item] }} busy={busy} error={error} save={save} soul={soul}/>}
        review={item => <><ul><MomentRow inArchive item={item} busy={busy} data={data} save={save} close={clearError}/></ul><ErrorNote error={error}/></>}>
        <Impression journal={openJournal} speak={speak} compact data={data} soul={soul} edit={edit} inspect={() => setSources(true)} chat={chat} busy={busy} />
        <Understanding data={data} busy={busy} error={error} save={save} soul={soul} />
      </PersonalArchive> : <SoulHome path={path} data={data} journal={moment => { clearError(); setJournal({ moment }); }} speak={speak} edit={edit}
        inspect={() => setSources(true)} busy={busy} changed={refresh}>
        <Understanding compact data={data} busy={busy} error={error} save={save} soul={soul} />
      </SoulHome>}
      <Dialog open={sources} onOpenChange={setSources}>
        <DialogContent className="max-h-[88dvh] overflow-auto bg-card sm:max-w-xl">
          <DialogTitle>印象依据</DialogTitle>
          <DialogDescription className="break-all">{soul} · 已观察 {data.messages} 条私聊
            {data.paused && " · 已暂停学习"}。手动固定的内容不会随依据变化。</DialogDescription>
          {evidence}
          <ErrorNote error={error} />
          <div className="flex flex-wrap justify-between gap-2">
            {chat && <Button variant="outline" onClick={chat}>和 TA 聊聊</Button>}
            <Button variant="outline" disabled={busy} onClick={() => void save({ paused: !data.paused }, data.revision)}>
              {data.paused ? <><CirclePlay />继续学习</> : <><CirclePause />暂停学习</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </> : <>
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
      <div className="min-w-0">
        <h3 className="break-all font-semibold">{soul} 眼中的{chat ? "我" : person}</h3>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Tag color={data.paused ? "yellow" : "green"}>{data.paused ? "已暂停学习" : hasPattern ? "已有初步印象" : "正在了解"}</Tag>
          <span>已观察 {data.messages} 条私聊</span>
        </div>
      </div>
      <Button size="sm" onClick={edit} disabled={busy}>
        <Pencil />修改印象与态度
      </Button>
    </div>
    <div className="divide-y px-5">
      <FeelingSummary compact state={data.feelings} open={openJournal}/>
      {data.messages === 0 && !data.paused && <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm leading-6 text-muted-foreground">
        {chat ? <><span>和 TA 私聊几次，就会从相处中慢慢了解你。</span>
          <Button size="sm" variant="outline" onClick={chat}>和 TA 聊聊</Button></>
          : "绑定账号后，需要聊天应用同步带身份和场合的私聊。这里不会主动读取聊天记录。"}
      </div>}
      {data.paused && <p className="py-3 text-sm text-muted-foreground">暂停期间不会补学。已授权的应用仍能保存消息和明确要求记住的内容。</p>}
      {fields.map(({ key, label, Icon }) => {
        const manual = data.manual[key] !== null;
        const value = data.manual[key] ?? data.automatic[key];
        return <div key={key} className="flex gap-3 py-5">
          <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="min-w-0">
            <h4 className="flex flex-wrap items-center gap-2 text-sm font-medium text-muted-foreground">{label}
              {manual && <Tag color="blue">已手动固定</Tag>}
            </h4>
            <p className="mt-1.5 whitespace-pre-line break-words text-[15px] leading-7 [overflow-wrap:anywhere]">
              {value || (manual ? "已设为空，不传给对话。" : key === "impression"
                ? "先多聊几次。反复出现的偏好和共同话题会记在这里。"
                : "还在了解彼此，暂时按角色原有的方式相处。")}
            </p>
          </div>
        </div>;
      })}
      <div className="flex flex-wrap items-center justify-between gap-1 py-3">
        <Button variant="link" size="sm" className="px-0" aria-expanded={sources} onClick={() => setSources(!sources)}>
          <History />{sources ? "收起依据" : "为什么这样想"}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={speak}><Waves />说话方式</Button>
        {chat && data.messages > 0 && <Button variant="ghost" size="sm" onClick={chat}>和 TA 聊聊</Button>}
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save({ paused: !data.paused }, data.revision)}>
          {data.paused ? <><CirclePlay />继续学习</> : <><CirclePause />暂停学习</>}
        </Button>
      </div>
      {!draft && <ErrorNote error={error} />}
      <Understanding data={data} busy={busy} error={error} save={save} soul={soul} />
      {sources && evidence}
    </div>
    </>}
    {journal && <FeelingJournal moment={journal.moment} data={data} person={person} soul={soul} path={path} busy={busy} error={error} save={save}
      close={() => { setJournal(undefined); clearError(); }}/>}
    {voice && <VoiceStudio data={data} person={person} soul={soul} path={path} busy={busy} error={error} save={save}
      close={() => { setVoice(false); clearError(); }} />}
    <Dialog open={!!draft} onOpenChange={show => { if (!show && !busy) { setDraft(undefined); clearError(); } }}>
      {draft && <DialogContent className="max-h-[90dvh] overflow-auto bg-card sm:max-w-xl [&>*]:min-w-0">
        <DialogTitle className="break-all pr-4">{soul} 对{person}的印象与态度</DialogTitle>
        <DialogDescription>只固定你改过的部分。恢复自动后会重新采用相处中积累的观察。</DialogDescription>
        <form className="grid gap-5" onSubmit={async e => {
          e.preventDefault();
          const delta: Correction = {};
          for (const { key } of fields) if (draft.values[key] !== draft.original[key]) delta[key] = draft.values[key];
          if (!Object.keys(delta).length || await save(delta, draft.revision)) setDraft(undefined);
        }}>
          {fields.map(({ key, label, placeholder }) => {
            const manual = draft.values[key] !== null;
            return <div key={key} className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                <label htmlFor={"relationship-" + key} className="text-sm font-medium">{label}</label>
                {manual
                  ? <Button type="button" variant="link" size="sm" onClick={() => change(key, null)}><RotateCcw />恢复自动</Button>
                  : <Button type="button" variant="link" size="sm" onClick={() => change(key, data.automatic[key])}><Sparkles />自动 · 固定当前内容</Button>}
              </div>
              <Textarea id={"relationship-" + key} rows={3} maxLength={280} value={draft.values[key] ?? data.automatic[key]}
                onChange={e => change(key, e.target.value)} placeholder={placeholder} />
              {manual && <p className="mt-1.5 break-all text-xs leading-5 text-muted-foreground">
                手动固定 · 自动观察为「{data.automatic[key] || "线索不足"}」
              </p>}
            </div>;
          })}
          <ErrorNote error={error} />
          {draft.revision !== data.revision && <div className="grid gap-2 rounded-xl bg-secondary p-3 text-sm">
            <p>其他窗口已修改这段关系。你的草稿还在，请先核对当前内容。</p>
            {fields.map(({ key, label }) => <p key={key} className="break-all">{label} · {data.manual[key] ?? data.automatic[key]}</p>)}
            <Button type="button" variant="outline" size="sm" onClick={() => { setDraft({ ...draft, revision: data.revision }); clearError(); }}>已核对，保留我的草稿</Button>
          </div>}
          <Button className="justify-self-end" disabled={busy || draft.revision !== data.revision}>保存修改</Button>
        </form>
      </DialogContent>}
    </Dialog>
  </section>;
}


function Impression({ data, soul, edit, inspect, chat, busy, compact, speak, journal }: {
  speak: () => void; compact: boolean; journal: () => void;
  data: Relationship; soul: string; edit: () => void; inspect: () => void; chat?: () => void; busy: boolean;
}) {
  const Heading = compact ? "h2" : "h1";
  const [position, setPosition] = useState(0);
  const [showQuotes, setShowQuotes] = useState(false);
  const state = data.feelings;
  const intro = cardText(state);
  const hasState = state.enabled && (state.last_at || state.locked || state.pending || state.timeline.length);
  const quotes = data.evidence.filter(e => !e.excluded);
  const i = Math.min(position, Math.max(0, quotes.length - 1));
  const current = quotes[i];
  const manual = data.manual.impression !== null || data.manual.attitude !== null;
  const title = data.manual.impression ?? data.automatic.impression;
  const reply = data.manual.attitude ?? data.automatic.attitude;
  const fragment = quotes.flatMap(q => q.label.split(" · ")).find(label => title.includes(label)) ?? "";
  const start = data.manual.impression !== null || !title ? -1 : title.indexOf(fragment);
  const featured = start >= 0 && fragment.length > 0;
  return <div className="soul-hero">
    <div className="impression">
      <div className="eyebrow"><Feather /><strong className="truncate">{soul} 眼中的我</strong>
        <span>{data.paused ? "已暂停学习" : manual ? "已手动修正" : title ? "来自日常相处" : hasState ? intro.status : "正在了解"}</span></div>
      <Heading className={title.length > 40 ? "long-title" : undefined}>
        {featured ? <>{title.slice(0, start)}<em>{fragment}</em>{title.slice(start + fragment.length)}</>
          : title || (data.manual.impression === "" ? "印象已隐藏" : hasState ? intro.title : "我们还在慢慢熟悉。")}
      </Heading>
      {reply && <p>{reply}</p>}
      {!reply && data.manual.attitude === null && !data.paused &&
        <p>{hasState && !title && data.manual.impression === null ? intro.body : "保存私聊后，反复提到的偏好会逐渐形成印象。"}</p>}
      {compact && <FeelingSummary compact state={state} open={journal}/>}
      {data.paused && !reply && <p>已暂停学习。应用写入需在连接管理中单独关闭。</p>}
      <div className="impression-actions">
        <button onClick={inspect}><MessagesSquare />查看依据{quotes.length > 0 && <span>{quotes.length}</span>}</button>
        <button disabled={busy} onClick={edit}><PencilLine />修正印象</button>
        <button disabled={busy} onClick={speak}><Waves />说话方式</button>
        {!compact && current && state.enabled && <button aria-pressed={showQuotes} onClick={() => setShowQuotes(!showQuotes)}>{showQuotes ? "此刻心境" : "我的原话"}</button>}
        {chat && !current && <button onClick={chat}>和 TA 聊聊</button>}
      </div>
    </div>
    {!compact && state.enabled && !(showQuotes && current) && <aside className="soul-feeling">
      <FeelingSummary state={state} open={journal}/>
    </aside>}
    {!compact && (!state.enabled || (showQuotes && current)) && <aside className="quotation">
      <div className="quote-title"><Quote /><strong>我的原话</strong>
        {current && !current.time_estimated && <time dateTime={current.at} title={fmtTime(current.at)}>{fmtTime(current.at, false).slice(5).replace("-", " / ")}</time>}
      </div>
      <blockquote aria-live="polite">{current?.excerpt ?? (data.evidence.length ? "原话已忽略，可在「查看依据」中恢复。" : "有重复线索后，这里会显示对应的私聊原话。")}</blockquote>
      {quotes.length > 1 && <div className="quote-controls">
        <button aria-label="上一条原话" onClick={() => setPosition((i + quotes.length - 1) % quotes.length)}><ChevronLeft /></button>
        <span>{i + 1} / {quotes.length}</span>
        <button aria-label="下一条原话" onClick={() => setPosition((i + 1) % quotes.length)}><ChevronRight /></button>
      </div>}
    </aside>}
  </div>;
}

function Understanding({ data, soul, busy, save, error, compact, single }: {
  compact?: boolean; single?: boolean;
  data: Relationship; soul: string; busy: boolean; error: string | null;
  save: (changes: Correction, revision: number) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("全部");
  const [draft, setDraft] = useState<{ id: string; text: string; revision: number }>();
  const [limit, setLimit] = useState(10);
  const current = data.insights.filter(item => item.active);
  const featured = current.find(i => i.category === "用语") ?? current[0];
  const categories = ["全部", ...new Set(current.map(i => i.category)), "历史"];
  const rows = filter === "历史" ? data.insights.filter(i => !i.active || i.history.length)
    : current.filter(i => filter === "全部" || i.category === filter);
  return <>
    {single ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Pencil/>核对与纠正</Button>
      : compact ? <button className="text-link" aria-label="我们的默契 · 查看与纠正" type="button" onClick={() => setOpen(true)}>
      查看与纠正<ChevronRight/>
    </button> : <button type="button" onClick={() => setOpen(true)}
      className="my-3 flex w-full min-w-0 items-center gap-3 rounded-2xl bg-[var(--wash)] p-3 text-left transition hover:border-primary/50 sm:p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"><Waves size={20}/></span>
      <span className="grid min-w-0 flex-1 gap-1">
        <strong className="text-sm font-medium">我们的默契　<span className="text-xs text-primary">{current.length ? current.length + " 条理解" : "从日常私聊中学习"}</span></strong>
        <span className="truncate text-[13px] text-muted-foreground">{!featured ? "说过的偏好、想法和特别的说法，会慢慢出现在这里。" :
          (featured.category === "用语" ? "「" + featured.term + "」 · " : "") + featured.meaning}</span>
      </span>
      <span className="hidden text-xs text-primary sm:inline">查看与纠正</span><ChevronRight className="shrink-0 text-primary" size={16}/>
    </button>}
    <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) { setDraft(undefined); setLimit(10); setFilter("全部"); } }}>
      <DialogContent className="max-h-[90dvh] gap-3 overflow-y-auto bg-card sm:max-w-2xl">
        <DialogTitle className="flex items-center gap-2"><Waves className="text-primary"/>我们的默契</DialogTitle>
        <DialogDescription className="break-all leading-relaxed">
          只有{soul}和你之间的私聊会影响这里。线索只在相关时带入对话，有误可以纠正或忽略。
        </DialogDescription>
        {!single && <div className="flex flex-wrap gap-1.5">
          {categories.map(label => <button key={label} disabled={!!draft} aria-pressed={filter === label}
            className="rounded-md border px-3 py-1.5 text-xs aria-pressed:border-fill aria-pressed:bg-fill aria-pressed:text-fill-foreground"
            onClick={() => { setFilter(label); setLimit(10); }}>{label}</button>)}
        </div>}
        <ErrorNote error={error}/>
        {!rows.length && <p className="rounded-xl bg-muted/50 p-5 text-sm leading-relaxed">
          {filter === "历史" ? "纠正或忽略过的线索会留在这里。" : "例如，聊到「我说收帆，就是想安静一会儿」。下次再提收帆，角色就有机会理解你的意思。"}
        </p>}
        {rows.slice(0, limit).map(item => <article key={item.id} className="min-w-0 space-y-2 rounded-xl border bg-background/50 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-md bg-primary/10 px-2 py-1 text-primary">{item.category}</span>
            {item.situation && <span>{item.situation}</span>}
            <span>{item.excluded ? "已忽略" : item.retention === "past" ? "只留在当时" : !item.active ? "旧解释" :
              item.retention !== "stated" ? retentionText[item.retention] : item.history.length ? "已纠正" : item.tentative ? "推测 · " + item.count + " 条依据" : item.count > 1 ? item.count + " 次提及" : "初步理解"}</span>
            <time className="ml-auto">{fmtTime(item.at)}</time>
          </div>
          {item.category === "用语" && <h3 className="break-all text-lg font-medium">「{item.term}」</h3>}
          {draft?.id === item.id ? <>
            <Textarea autoFocus aria-label="修改理解" value={draft.text} maxLength={140} onChange={e => setDraft({ ...draft, text: e.target.value })}/>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !draft.text.trim() || draft.text === item.meaning} onClick={async () => {
                if (await save({ insight_id: item.id, meaning: draft.text.trim() }, draft.revision)) setDraft(undefined);
              }}>保存纠正</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(undefined)}>取消</Button>
            </div>
          </> : <p className="break-words leading-6">{item.meaning}</p>}
          <details className="break-all text-xs leading-6 text-muted-foreground">
            <summary className="cursor-pointer">查看原话{item.history.length > 0 && "和纠正记录"}</summary>
            <blockquote className="mt-2 border-l-2 border-primary/40 pl-3">{item.excerpt}</blockquote>
            {item.history.length > 0 && <p>最初理解　{item.original}</p>}
            {item.history.map(e => <p key={e.corrected_at}>{fmtTime(e.corrected_at)}　{e.meaning}</p>)}
          </details>
          {!draft && <div className="flex flex-wrap justify-end gap-2">
            {item.active && item.retention === "temporary" && <Button size="sm" variant="outline" disabled={busy}
              onClick={() => void save({ insight_id: item.id, meaning: item.meaning }, data.revision)}>确认长期偏好</Button>}
            <Button disabled={busy} size="sm" variant="ghost" onClick={() => void save({ source_id: item.id, excluded: !item.excluded }, data.revision)}>
              {item.excluded ? "恢复依据" : "忽略这条"}
            </Button>
            {item.active && <Button disabled={busy} size="sm" variant="outline" onClick={() => setDraft({ id: item.id, text: item.meaning, revision: data.revision })}><Pencil size={14}/>纠正</Button>}
          </div>}
        </article>)}
        {rows.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 10)}>再看 10 条</Button>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">暂停后保留已有理解。应用写入和聊天记录需在连接管理中单独关闭。</p>
          <Button variant="outline" size="sm" disabled={busy || !!draft} onClick={() => void save({ paused: !data.paused }, data.revision)}>
            {data.paused ? <><CirclePlay/>继续学习</> : <><CirclePause/>暂停学习</>}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
