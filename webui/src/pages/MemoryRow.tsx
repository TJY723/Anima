import { memo, useRef, useState, type KeyboardEvent } from "react";
import { Check, Ellipsis, Gem, Lock, Plus, Repeat2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type Memory } from "../api";
import { ErrorNote, useAction } from "../bits";
import { EPISTEMIC, IMP_NAMES, KIND, TEMPORAL, fmtTime, fromDots, kindLabel, memDate, platformLabel, toDots } from "../labels";
import { addCues, cueText, cuesOf, isAlways, isGuess, linesOf, placesFor, spaceName } from "../lib/memories";
import { asYou } from "../lib/personal";
import { levelOf } from "../lib/time";
import { useApp } from "../store";
import { useMemoryEdit, type MemoryEdit } from "./useMemoryEdit";
import "./memories.css";

type Open = "text" | "model" | "cues" | "split";

/* One memory in a list. Click the words to change them, everything else is one step away. */
export const MemoryRow = memo(function MemoryRow({ m, place, why, picked, pick, selecting }: {
  m: Memory; place?: boolean; why?: string; picked?: boolean; pick?: (m: Memory, on: boolean) => void; selecting?: boolean;
}) {
  const { setPeek, namespaces } = useApp();
  const edit = useMemoryEdit();
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState(false);
  const words = cuesOf(m), always = isAlways(m), core = levelOf(m) === "core", guess = isGuess(m);
  const once = async (run: () => Promise<unknown>) => { setBusy(true); try { return await run(); } finally { setBusy(false); } };
  const places = placesFor([m], namespaces);
  const close = () => setOpen(undefined);
  return <li className="mem" data-open={open} data-old={m.temporal === "expired" || undefined} data-picked={picked || undefined}>
    {pick && <Checkbox className="mem-pick" data-shown={selecting || undefined} aria-label={"选中 " + asYou(m.content).slice(0, 24)} checked={!!picked} onCheckedChange={v => pick(m, !!v)}/>}
    <div className="mem-body">
      {open === "text" ? <TextEdit m={m} edit={edit} close={close}/>
        : <p className="mem-text" role="button" tabIndex={0} title="点一下就能改" onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); setOpen("text"); } }}
          onClick={() => { if (!getSelection()?.toString()) setOpen("text"); }}>{asYou(m.content)}</p>}
      <div className="mem-meta">
        {guess && <span className="mem-guess">{EPISTEMIC[m.epistemic]}
          <button type="button" disabled={busy} onClick={() => void once(() => edit.change(m, { epistemic: "user_confirmed" }, "记下了，这是真的"))}><Check/>属实</button></span>}
        {why && <span className="mem-why">{why}</span>}
        {core && <span><Gem/>铭刻</span>}
        {!!m.locked && <span><Lock/>锁定</span>}
        {m.temporal === "expired" && <span>已过期</span>}
        {place && <span>{spaceName(m.namespace_kind, m.namespace_title)}</span>}
        <span>{kindLabel(m.kind)}</span>
        <span>{fmtTime(memDate(m), false)}</span>
        {m.source_platform && m.source_platform !== "manual" && <span>{platformLabel(m.source_platform)}</span>}
        {(words.length > 0 || always) && <button type="button" className="mem-cues" title="改触发词" onClick={() => setOpen(open === "cues" ? undefined : "cues")}>
          {always && <><Repeat2/>每次都带着</>}{always && words.length > 0 && "，"}{words.length > 0 && "说到" + words.slice(0, 4).join("、") + (words.length > 4 ? "…" : "")}</button>}
      </div>
      {open === "model" && <ModelEdit m={m} edit={edit} close={close}/>}
      {open === "cues" && <CuesEdit m={m} edit={edit} close={close}/>}
      {open === "split" && <SplitEdit m={m} edit={edit} close={close}/>}
    </div>
    <div className="mem-do">
      <button type="button" className="quiet-icon" title="让 AI 帮忙改" aria-label="让 AI 帮忙改" aria-pressed={open === "model"} onClick={() => setOpen(open === "model" ? undefined : "model")}><Sparkles/></button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className="quiet-icon" title="更多" aria-label="更多" disabled={busy}><Ellipsis/></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem onSelect={() => setOpen("cues")}>说到什么就想起…</DropdownMenuItem>
          <DropdownMenuItem disabled={guess && !core} onSelect={() => void once(() => edit.act(core ? "unpin" : "pin", [m], core ? "不再铭刻" : "铭刻了，不会淡忘"))}>{core ? "取消铭刻" : guess ? "铭刻（先确认属实）" : "铭刻，永不淡忘"}</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>重要度</DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuRadioGroup value={String(toDots(m.importance))}
              onValueChange={v => void once(() => edit.change(m, { importance: fromDots(+v) }, "重要度改成「" + IMP_NAMES[+v] + "」"))}>
              {[5, 4, 3, 2, 1].map(n => <DropdownMenuRadioItem key={n} value={String(n)}>{IMP_NAMES[n]}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>类型</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="mem-menu"><DropdownMenuRadioGroup value={m.kind}
              onValueChange={v => void once(() => edit.change(m, { kind: v }, "改成了「" + kindLabel(v) + "」"))}>
              {Object.entries(KIND).map(([k, l]) => <DropdownMenuRadioItem key={k} value={k}>{l}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>现在怎么样了</DropdownMenuSubTrigger>
            <DropdownMenuSubContent><DropdownMenuRadioGroup value={m.temporal}
              onValueChange={v => void once(() => edit.change(m, { temporal: v }, "改成了「" + TEMPORAL[v] + "」"))}>
              {Object.entries(TEMPORAL).map(([k, l]) => <DropdownMenuRadioItem key={k} value={k}>{l}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator/>
          {places.length > 0 && <DropdownMenuSub>
            <DropdownMenuSubTrigger>挪到</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="mem-menu">{places.map(n => <DropdownMenuItem key={n.id} onSelect={() => void once(() => edit.move([m], n))}>
              {spaceName(n.kind, n.title)}</DropdownMenuItem>)}</DropdownMenuSubContent>
          </DropdownMenuSub>}
          <DropdownMenuItem onSelect={() => setOpen("split")}>拆成几条</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setPeek(m.id)}>来源、版本和全部细节</DropdownMenuItem>
          <DropdownMenuSeparator/>
          <DropdownMenuItem variant="destructive" onSelect={() => void once(() => edit.act("trash", [m], ""))}>移除</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </li>;
});

type Panel = { m: Memory; edit: MemoryEdit; close: () => void };

function TextEdit({ m, edit, close }: Panel) {
  const [text, setText] = useState(m.content);
  const over = useRef(false);
  const finish = async (keep: boolean) => {
    if (over.current) return;
    const next = text.trim();
    if (!keep || !next || next === m.content) { over.current = true; close(); return; }
    over.current = true;
    // When it could not be saved, what was typed stays in the field.
    if (await edit.write(m, next)) close(); else over.current = false;
  };
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void finish(false); }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void finish(true); }
  };
  return <div className="mem-edit">
    <textarea autoFocus aria-label="改这条记忆" value={text} maxLength={100000} onChange={e => setText(e.target.value)} onKeyDown={key} onBlur={() => void finish(true)}
      onFocus={e => e.target.setSelectionRange(text.length, text.length)}/>
    <small>{asYou(m.content) !== m.content && "这里的「用户」就是你。"}回车保存，Shift + 回车换行，Esc 放弃</small>
  </div>;
}

const WISHES = ["写短一点", "说清楚一点", "去掉猜测，只留事实", "拆成几条"];

/* A model only proposes. The old words stay until the owner takes the new ones. */
export function ModelEdit({ m, edit, close }: Panel) {
  const [how, setHow] = useState("");
  const [asked, setAsked] = useState("");
  const [parts, setParts] = useState<string[]>();
  const [model, setModel] = useState("");
  const act = useAction();
  const ask = async (wish: string) => {
    if (!wish.trim()) return;
    setAsked(wish.trim());
    const got = await act.run(() => api.post<{ parts: string[]; model: string }>("/memories/" + m.id + "/suggest", { how: wish.trim() }));
    if (got) { setParts(got.parts); setModel(got.model); }
  };
  const take = async () => {
    const next = (parts ?? []).map(p => p.trim()).filter(Boolean);
    if (!next.length) return;
    if (next.length === 1 ? await edit.write(m, next[0]) : await edit.split(m, next)) close();
  };
  return <div className="mem-panel" role="group" aria-label="让 AI 帮忙改">
    <div className="chips">{WISHES.map(w => <button type="button" key={w} aria-pressed={asked === w} disabled={act.busy} onClick={() => void ask(w)}>{w}</button>)}</div>
    <form className="inline-form" onSubmit={e => { e.preventDefault(); void ask(how); }}>
      <Input value={how} maxLength={300} aria-label="想怎么改" placeholder="或者说说想怎么改，例如把日期写全" onChange={e => setHow(e.target.value)}/>
      <Button type="submit" variant="outline" disabled={act.busy || !how.trim()}>{act.busy ? "正在改…" : "改"}</Button>
    </form>
    <ErrorNote error={act.error}/>
    {parts && <div className="mem-new" data-waiting={act.busy || undefined}>
      <small>{parts.length > 1 ? "拆成 " + parts.length + " 条" : "改成这样"}，可以接着改几个字</small>
      {parts.map((p, i) => <Textarea key={i} aria-label={"新的内容 " + (i + 1)} value={p} onChange={e => setParts(parts.map((x, at) => at === i ? e.target.value : x))}/>)}
      <div><Button size="sm" disabled={act.busy} onClick={() => void take()}>用这个</Button>
        <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void ask(asked)}>再来一次</Button>
        <Button size="sm" variant="ghost" onClick={close}>不用</Button><small>{model}</small></div>
    </div>}
    {!parts && <p className="mem-hint">只把这一条和你的要求发给整理用的模型。你点「用这个」之前不会改动。</p>}
  </div>;
}

export function CuesEdit({ m, edit, close, ideas = [] }: Panel & { ideas?: string[] }) {
  const [words, setWords] = useState(() => cuesOf(m));
  const [always, setAlways] = useState(() => isAlways(m));
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const put = (more: string) => { const r = addCues(words, more); setWords(r.next); setNote(r.note); return r.next; };
  const next = cueText(words, always), left = ideas.filter(w => !words.includes(w));
  const save = async () => {
    const all = cueText(text.trim() ? put(text) : words, always);
    if (all === (m.cues ?? "") || await edit.change(m, { cues: all }, all ? "记好了，以后说到就会想起" : "触发词清空了")) close();
  };
  return <div className="mem-panel" role="group" aria-label="说到什么就想起">
    <p className="mem-hint">你说的话里出现这些词，TA 一定会想起这一条，不用靠猜。</p>
    {words.length > 0 && <ul className="cue-list">{words.map(w => <li key={w}>{w}<button type="button" aria-label={"去掉 " + w} onClick={() => setWords(words.filter(x => x !== w))}><X/></button></li>)}</ul>}
    {left.length > 0 && <div className="chips">{left.map(w => <button type="button" key={w} onClick={() => put(w)}><Plus/>{w}</button>)}</div>}
    <form className="inline-form" onSubmit={e => { e.preventDefault(); if (text.trim()) { put(text); setText(""); } else void save(); }}>
      <Input value={text} aria-label="加一个词" placeholder="例如 猫、墨点，几个词用顿号隔开" onChange={e => setText(e.target.value)}/>
      <Button type="submit" variant="outline" disabled={!text.trim()}><Plus/>加上</Button>
    </form>
    {note && <p className="mem-hint">{note}</p>}
    <label className="mem-always"><Switch checked={always} onCheckedChange={setAlways}/><span>每次说话都带着<small>适合一直要记得的事，同时最多带 3 条</small></span></label>
    <div className="mem-panel-do"><Button size="sm" disabled={next === (m.cues ?? "") && !text.trim()} onClick={() => void save()}>保存</Button><Button size="sm" variant="ghost" onClick={close}>取消</Button></div>
  </div>;
}

function SplitEdit({ m, edit, close }: Panel) {
  const [text, setText] = useState(() => { const lines = linesOf(m.content); return (lines.length > 1 ? lines : linesOf(m.content.replace(/([。！？；!?;])\s*/g, "$1\n"))).join("\n"); });
  const parts = linesOf(text);
  return <div className="mem-panel" role="group" aria-label="拆成几条">
    <p className="mem-hint">一行就是一条。来源、日期和重要度都会带上。</p>
    <Textarea aria-label="每行一条" value={text} onChange={e => setText(e.target.value)}/>
    <div className="mem-panel-do"><Button size="sm" disabled={parts.length < 2 || parts.length > 12} onClick={async () => { if (await edit.split(m, parts)) close(); }}>
      {parts.length > 1 ? "拆成 " + parts.length + " 条" : "至少两行"}</Button><Button size="sm" variant="ghost" onClick={close}>取消</Button></div>
  </div>;
}
