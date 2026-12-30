import { useEffect, useState } from "react";
import { ArrowRight, Check, Feather, MessageCircle, RotateCcw, Waves } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "../api";
import { ErrorNote } from "../bits";
import { previewKey, type ResponsePreview } from "../lib/feelings";
import type { Correction, Relationship } from "./RelationshipPanel";

const tones = { auto: "随情境", gentle: "温和", frank: "坦率", calm: "沉静", playful: "轻松" } as const;
const initiative = { auto: "自然回应", listen: "多听一会", idea: "多给灵感", opinion: "独立判断" } as const;
export type Voice = { tone: keyof typeof tones; initiative: keyof typeof initiative; phrases: string[]; avoid: string[]; tone_own?: string; initiative_own?: string };
export type Signal = { id: string; label: string; meaning: string; response: string; count: number; local_only: boolean; muted: boolean };
type Preview = ResponsePreview;

const empty: Voice = { tone: "auto", initiative: "auto", phrases: [], avoid: [] };
const examples = ["我回来了", "我们一起想想", "先听我说完", "这次分步骤讲"];
const split = (value: string) => value.split(/[、,，]/).map(s => s.trim()).filter(Boolean);

function Options<T extends string>({ label, choices, value, select, own, write, example }:
  { label: string; choices: Record<T, string>; value: T; select: (key: T) => void; own: string; write: (text: string) => void; example: string }) {
  return <fieldset>
    <legend className="mb-2 text-sm font-medium">{label}</legend>
    <div className={Object.keys(choices).length === 5 ? "grid grid-cols-5 gap-1 sm:flex sm:gap-2" : "grid grid-cols-2 gap-1 sm:flex sm:gap-2"}>
      {(Object.keys(choices) as T[]).map(key => <button key={key} type="button" aria-pressed={!own && value === key}
        className="rounded-md border bg-background px-0.5 py-2 text-xs sm:px-3 sm:py-1.5 sm:text-[13px] transition-colors hover:border-primary/50 aria-pressed:border-fill aria-pressed:bg-fill aria-pressed:text-fill-foreground"
        onClick={() => select(key)}>{choices[key]}</button>)}
    </div>
    <Input className="mt-2" aria-label={label + "，自己写"} maxLength={80} value={own} placeholder={"也可以自己写，例如 " + example} onChange={e => write(e.target.value)}/>
  </fieldset>;
}

export function VoiceStudio({ data, person, soul, path, busy, error, save, close }: {
  data: Relationship; person: string; soul: string; path: string; busy: boolean; error: string | null;
  save: (changes: Correction, revision: number) => Promise<boolean>; close: () => void;
}) {
  const [draft, setDraft] = useState(data.voice);
  const [favorites, setFavorites] = useState(data.voice.phrases.join("、"));
  const [avoid, setAvoid] = useState(data.voice.avoid.join("、"));
  const [question, setQuestion] = useState(examples[0]);
  const [result, setResult] = useState<Preview>();
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(data.revision);
  const [page, setPage] = useState<"voice" | "learned">("voice");
  const voice = { ...draft, phrases: split(favorites), avoid: split(avoid) };
  const context = previewKey(path, data);
  const changed = JSON.stringify(voice) !== JSON.stringify(data.voice);
  const reset = (v: Voice) => {
    setDraft(v); setFavorites(v.phrases.join("、")); setAvoid(v.avoid.join("、"));
  };
  useEffect(() => {
    if (page !== "voice") return;
    let active = true;
    setResult(undefined);
    const tick = setTimeout(() => {
      void api.post<Preview>(path + "/preview", { query: question,
        voice: { ...draft, phrases: split(favorites), avoid: split(avoid) } })
        .then(r => { if (active) { setResult(r); setProblem(""); } })
        .catch(e => { if (active) { setResult(undefined); setProblem((e as Error).message); } });
    }, 220);
    return () => { active = false; clearTimeout(tick); };
  }, [path, page, draft, favorites, avoid, question, context]);
  const outdated = revision !== data.revision;
  const toggle = async (signal: Signal) => {
    const muted = signal.muted ? data.muted.filter(id => id !== signal.id) : [...data.muted, signal.id];
    if (await save({ muted }, revision)) setRevision(revision + 1);
  };
  const clearMuted = async () => {
    if (await save({ muted: [] }, revision)) setRevision(revision + 1);
  };
  return <Dialog open onOpenChange={show => { if (!show && !busy) close(); }}>
    <DialogContent className="max-h-[90dvh] gap-4 overflow-auto bg-card sm:max-w-[570px] [&>*]:min-w-0">
      <DialogTitle className="flex items-center gap-2 pr-5"><Waves className="size-5 text-primary" />默契与说话方式</DialogTitle>
      <DialogDescription className="break-words">只影响 {soul} 和{person}的私聊。新的要求优先，平常保留各自的表达习惯。</DialogDescription>
      <div className="grid grid-cols-2 rounded-xl bg-muted p-1">
        {(["voice", "learned"] as const).map(k => <button type="button" key={k} aria-pressed={page === k}
          className="rounded-lg px-2 py-2 text-sm text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
          onClick={() => setPage(k)}>{k === "voice" ? "TA 怎么回应" : "TA 观察到的习惯 · " + data.signals.length}</button>)}
      </div>
      {page === "voice" ? <>
        <Options label="语气" value={draft.tone} choices={tones} select={tone => setDraft({ ...draft, tone, tone_own: "" })}
          own={draft.tone_own ?? ""} write={tone_own => setDraft({ ...draft, tone_own })} example="冷冷的，但句尾会软下来" />
        <Options label="主动程度" value={draft.initiative} choices={initiative} select={value => setDraft({ ...draft, initiative: value, initiative_own: "" })}
          own={draft.initiative_own ?? ""} write={initiative_own => setDraft({ ...draft, initiative_own })} example="我卡住了再出主意" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">TA 的口头禅
            <Input value={favorites} maxLength={80} placeholder="如 慢慢来、我有个想法" onChange={e => setFavorites(e.target.value)} />
          </label>
          <label className="grid gap-2 text-sm font-medium">希望 TA 少说
            <Input value={avoid} maxLength={80} placeholder="如 你说得太对了" onChange={e => setAvoid(e.target.value)} />
          </label>
        </div>
        <p className="-mt-2 text-xs leading-5 text-muted-foreground">每组最多四句，每句不超过 16 个字，用顿号分隔。只在合适时偶尔使用。</p>
        <div className="grid gap-2.5 rounded-2xl border bg-primary/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
            <span className="flex items-center gap-1.5"><MessageCircle className="size-4 text-primary"/>换句话试试</span>
            <span className="text-xs font-normal text-muted-foreground">本地预览 · 不保存对话</span>
          </div>
          <Input aria-label="试一句话" className="bg-card" maxLength={500} value={question} onChange={e => setQuestion(e.target.value)} />
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {examples.map(text => <button type="button" key={text} className="text-xs text-primary hover:underline" onClick={() => setQuestion(text)}>{text}</button>)}
          </div>
          <div aria-live="polite" className="mt-1 border-t pt-3 text-[13px] leading-6">
            <ErrorNote error={problem || null}/>
            {result && <>
              <p className="font-medium text-primary">这次给 TA 的回应建议</p>
              {result.example && <blockquote className="my-2 text-base">“{result.example}” <span className="text-xs text-muted-foreground">开场示例</span></blockquote>}
              {result.direction && <p className="break-words">{result.direction}</p>}
              <p className="break-words">{result.current || result.attitude || (!result.voice && !result.direction && "没有固定建议，按这句话自然回应。")}</p>
              {result.voice && <p className="break-words">{result.voice}</p>}
            </>}
          </div>
        </div>
        <div className="sticky -bottom-6 -mx-2 flex items-center justify-between bg-card px-2 pb-3 pt-2 shadow-[0_-8px_12px_var(--card)]">
          <Button type="button" size="sm" variant="ghost" onClick={() => reset(empty)}><RotateCcw />恢复自然</Button>
          <Button disabled={busy || outdated || !changed} onClick={async () => { if (await save({ voice }, revision)) close(); }}>
            <Check />保存说话方式
          </Button>
        </div>
      </> : <>
        <p className="text-sm leading-6 text-muted-foreground">参考最近 60 条有效私聊，按不同说法计次。可以停用一条判断，保留原话和其他习惯。</p>
        {!data.signals.length && <div className="rounded-xl bg-muted/50 px-5 py-8 text-center">
          <Feather className="mx-auto mb-2 size-6 text-primary" />
          <p className="text-sm">先聊几次。反复提起的偏好和常说的话会出现在这里。</p>
        </div>}
        <div className="divide-y">
          {data.signals.map(s => <div key={s.id} className="grid gap-1.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 break-words text-sm font-medium">{s.label}
                <span className="ml-2 text-xs text-muted-foreground">{s.count} 次{s.muted ? " · 已停用" : ""}</span>
              </div>
              <Button size="xs" variant="outline" disabled={busy || outdated} onClick={() => void toggle(s)}>
                {s.muted ? "重新采用" : "停用这条"}
              </Button>
            </div>
            <p className="text-[13px] leading-6 text-muted-foreground">
              {s.local_only ? "只在本机展示这个观察，不会放进角色的说话建议。" : s.meaning}
            </p>
            {s.response && !s.muted && <div className="flex gap-2 text-[13px] leading-6 text-primary">
              <ArrowRight className="mt-1 size-4 shrink-0" />{s.response}
            </div>}
          </div>)}
        </div>
        {!!data.muted.length && <Button disabled={busy || outdated} variant="outline" onClick={() => void clearMuted()}>重新采用全部已停用的习惯</Button>}
      </>}
      <ErrorNote error={error}/>
      {outdated && <div className="grid gap-2 rounded-xl border p-3 text-sm">
        <span>另一个窗口已保存修改。当前草稿仍在，重新载入会替换草稿。</span>
        <Button variant="outline" onClick={() => { reset(data.voice); setRevision(data.revision); }}>载入最新内容</Button>
      </div>}
    </DialogContent>
  </Dialog>;
}
