import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, MessageCircle, Plus, RotateCcw, ScanText, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Loading, useAction } from "../bits";
import {
  ACTIONS, EMOJI, HEATS, INITIATIVES, LENGTHS, LIMITS, MARKS, MENDS, RATES, TONES, addWords, same, spokenLine, toggled,
  type Draft, type Heard, type Manner, type MannerPage, type Spoken,
} from "../lib/manner";
import { useGlide } from "../feel";
import { zone } from "../lib/time";
import type { Relationship } from "../pages/RelationshipPanel";
import { useApp } from "../store";
import { DrawingBlock } from "./DrawingBlock";
import { VoiceBlock } from "./VoiceBlock";
import "./home.css";
import "./speaking.css";

type Loaded = { page: MannerPage; bond: Relationship; heard: Heard; start: Draft };

/* What was changed but not saved stays while other pages are visited. It is gone once the window is locked or closed. */
const drafts = new Map<string, Draft>();
/* Three short pages instead of one long one. What is not saved yet stays while you change between them. */
const PARTS = [["tone", "语气"], ["voice", "声音和画图"], ["fine", "细调"]] as const;
type Part = typeof PARTS[number][0];
addEventListener("anima-lock", () => drafts.clear());

/* Ready-made choices, and always a line of your own beside them. What you write takes the place of the choice. */
function Pick<K extends string>({ label, hint, choices, value, set, own }: { label: string; hint?: string; choices: [K, string][]; value: K; set: (key: K) => void;
  own?: { text: string; write: (text: string) => void; example: string; max?: number } }) {
  const [writing, write] = useState(false);
  const open = !!own && (writing || !!own.text);
  return <div className="say-row"><span>{label}{hint && <small>{hint}</small>}</span>
    <div><div className="chips" role="group" aria-label={label}>
      {choices.map(([key, text]) => <button key={key} type="button" aria-pressed={!open && value === key} onClick={() => { write(false); own?.write(""); set(key); }}>{text}</button>)}
      {own && <button type="button" aria-pressed={open} onClick={() => write(true)}>自己写</button>}
    </div>
    {open && <Input className="say-own" autoFocus={writing} aria-label={label + "，自己写"} maxLength={own.max ?? 60} value={own.text}
      placeholder={"例如，" + own.example} onChange={e => own.write(e.target.value)}/>}</div></div>;
}

/* Whole sentences of your own, one on each line. */
function OwnLines({ label, lines, max, example, set }: { label: string; lines: string[]; max: number; example: string; set: (next: string[]) => void }) {
  const [text, write] = useState("");
  const add = () => { const line = text.trim(); if (line && !lines.includes(line) && lines.length < max) { set([...lines, line]); write(""); } };
  return <div className="own-lines">
    {lines.length > 0 && <ul aria-label={label}>{lines.map(l => <li key={l}><span>{l}</span>
      <button type="button" className="quiet-icon" aria-label={"去掉「" + l + "」"} onClick={() => set(lines.filter(x => x !== l))}><X/></button></li>)}</ul>}
    {lines.length < max && <div className="inline-form">
      <Input aria-label={label} maxLength={60} value={text} placeholder={"自己写一条，例如 " + example} onChange={e => write(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }}/>
      <Button type="button" variant="outline" disabled={!text.trim()} onClick={add}><Plus/>添加</Button></div>}
  </div>;
}

/* Words as small slips. Enter or a comma adds what was written. */
function Words({ label, words, other, max, placeholder, set, note: aside }: {
  label: string; words: string[]; other: string[]; max: number; placeholder: string; set: (next: string[]) => void; note?: (word: string) => ReactNode;
}) {
  const [text, write] = useState(""), [note, tell] = useState("");
  const add = () => {
    if (!text.trim()) return;
    const { next, note } = addWords(words, text, max, other);
    tell(note); if (next.length > words.length) { set(next); write(""); }
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); add(); }
    if (e.key === "Backspace" && !text && words.length) set(words.slice(0, -1));
  };
  return <div className="words">
    {words.length > 0 && <ul aria-label={label}>{words.map(w => <li key={w}><span>{w}</span>{aside?.(w)}
      <button type="button" aria-label={"去掉「" + w + "」"} onClick={() => set(words.filter(x => x !== w))}><X/></button></li>)}</ul>}
    <div className="inline-form">
      <Input aria-label={"添加" + label} value={text} placeholder={placeholder} onChange={e => { write(e.target.value); tell(""); }} onKeyDown={key}/>
      <Button type="button" variant="outline" disabled={!text.trim()} onClick={add}><Plus/>添加</Button>
    </div>
    {note && <p className="words-note" role="status">{note}</p>}
  </div>;
}

export function Speaking({ soul }: { soul: SoulProfile }) {
  const { overview, reload } = useApp();
  const act = useAction();
  const { run } = act;
  const [part, turn] = useState<Part>("tone");
  const bar = useRef<HTMLDivElement>(null);
  useGlide("say/" + soul.id, bar, part, "::after");
  const [state, setState] = useState<Loaded>();
  const [draft, setDraft] = useState<Draft | undefined>(() => drafts.get(soul.id));
  const path = "/souls/" + soul.id + "/manner", bond = "/people/" + overview.owner_id + "/relationships/" + soul.id;
  const own = soul.soul_type === "character" && soul.modules.persona_facets;
  const load = useCallback(() => run(async () => {
    const [page, relation, heard, full] = await Promise.all([
      api.get<MannerPage>(path), api.get<Relationship>(bond), api.get<Heard>(path + "/habits"), api.get<SoulProfile>("/souls/" + soul.id)]);
    const start: Draft = { manner: page.manner, address: page.address, style: String(full.persona?.speaking_style ?? ""),
      tone: relation.voice.tone, initiative: relation.voice.initiative,
      tone_own: relation.voice.tone_own ?? "", initiative_own: relation.voice.initiative_own ?? "" };
    setState({ page, bond: relation, heard, start });
    return start;
  }), [run, path, bond, soul.id]);
  useEffect(() => { void load(); }, [load]);

  if (!state) return act.error ? <ErrorNote error={act.error}/> : <Loading/>;
  const { page, heard, start } = state;
  const now = draft ?? start, m = now.manner, dirty = !same(now, start);
  const toneChanged = (["tone", "initiative", "tone_own", "initiative_own"] as const).some(k => now[k].trim() !== start[k]);
  const change = (next: Partial<Draft>) => {
    const value = { ...now, ...next };
    if (same(value, start)) { drafts.delete(soul.id); setDraft(undefined); } else { drafts.set(soul.id, value); setDraft(value); }
  };
  const set = (next: Partial<Manner>) => change({ manner: { ...m, ...next } });
  const reset = () => { drafts.delete(soul.id); setDraft(undefined); act.setError(null); };
  async function save() {
    const saved = await run(async () => {
      const examples = m.examples.filter(e => e.you.trim() && e.ta.trim());
      if (examples.length < m.examples.filter(e => e.you.trim() || e.ta.trim()).length) throw new Error("示例对话里有一句还没写完");
      await api.put(path, { revision: page.revision, manner: { ...m, examples }, address: now.address });
      if (toneChanged) {
        // Saving may have moved older phrases out of the relationship, so read it again first.
        const fresh = await api.get<Relationship>(bond);
        await api.patch(bond, { revision: fresh.revision, voice: { ...fresh.voice, tone: now.tone, initiative: now.initiative,
          tone_own: now.tone_own.trim(), initiative_own: now.initiative_own.trim() } });
      }
      if (own && now.style.trim() !== start.style) await api.patch("/characters/" + soul.id + "/persona", { changes: { speaking_style: now.style.trim() }, reason: "在「说话」里修改" });
      return true;
    });
    if (!saved) return;
    reset(); await load(); void reload();
    toast("以后「" + soul.name + "」就这样说话");
  }
  const mute = async (id: string, off: boolean) => {
    const muted = off ? [...state.bond.muted, id] : state.bond.muted.filter(x => x !== id);
    const next = await run(() => api.patch<Relationship>(bond, { revision: state.bond.revision, muted }));
    if (next) setState({ ...state, bond: next }); else void load();
  };
  const tics = new Map(heard.tics.map(t => [t.key, t.count]));
  const said = new Map(heard.phrases.map(p => [p.text, p.count]));
  const fresh = heard.often.filter(o => ![...m.phrases, ...m.avoid].includes(o.text));
  const pairs = m.examples, card = page.card;
  const newPairs = card.examples.filter(e => !pairs.some(p => p.ta === e.ta)).slice(0, LIMITS.examples - pairs.length);

  return <div className="split say">
    <div>
      <div ref={bar} className="time-views say-parts" role="group" aria-label="调整哪一部分">
        {PARTS.map(([key, label]) => <button key={key} type="button" aria-pressed={part === key} onClick={() => turn(key)}>{label}</button>)}
      </div>
      {part === "tone" && <>
      <Block title="平时的样子" hint="只写你在意的，其余随 TA。你当下说的要求总是优先。">
        {own && <label className="field say-style">说话方式
          <Textarea aria-label="说话方式" rows={2} maxLength={320} value={now.style} placeholder="例如，句子短，先说结论，偶尔开个冷玩笑" onChange={e => change({ style: e.target.value })}/></label>}
        <div className="say-names">
          <label className="field">TA 怎么叫你<Input maxLength={40} value={now.address} placeholder="只在和你私聊时用" onChange={e => change({ address: e.target.value })}/></label>
          <label className="field">TA 怎么称呼自己<Input maxLength={12} value={m.self_name} placeholder="默认是「我」" onChange={e => set({ self_name: e.target.value })}/></label>
        </div>
        <Pick label="语气" choices={TONES} value={now.tone} set={tone => change({ tone, tone_own: "" })}
          own={{ text: now.tone_own, write: tone_own => change({ tone_own }), example: "冷冷的，但句尾会软下来", max: 80 }}/>
        <Pick label="聊天时" choices={INITIATIVES} value={now.initiative} set={initiative => change({ initiative, initiative_own: "" })}
          own={{ text: now.initiative_own, write: initiative_own => change({ initiative_own }), example: "我卡住超过两句再出主意", max: 80 }}/>
        <Pick label="长短" choices={LENGTHS} value={m.length} set={length => set({ length, length_own: "" })}
          own={{ text: m.length_own, write: length_own => set({ length_own }), example: "先一句结论，我追问再展开" }}/>
        <div className="say-row"><span>发挥<small>越跳脱越出人意料，也越容易跑题</small></span>
          <div><div className="chips" role="group" aria-label="发挥">
            {HEATS.map(([key, text]) => <button key={key} type="button" aria-pressed={m.heat_own === null && m.heat === key} onClick={() => set({ heat: key, heat_own: null })}>{text}</button>)}
            <button type="button" aria-pressed={m.heat_own !== null} onClick={() => set({ heat_own: m.heat_own ?? .8 })}>自己调</button>
          </div>
          {m.heat_own !== null && <label className="say-heat"><span>稳</span>
            <input type="range" min={0} max={1.5} step={.05} value={m.heat_own} aria-label="发挥程度" onChange={e => set({ heat_own: +e.target.value })}/><span>跳脱</span><b>{m.heat_own.toFixed(2)}</b></label>}
          </div></div>
      </Block>

      <Block title="口头禅" hint="TA 会轮着用，刚说过的不会马上再说。难过或正经的时候会自动收起。">
        <Words label="口头禅" words={m.phrases} other={m.avoid} max={LIMITS.phrases} placeholder="例如 慢慢来、我猜你也这么想"
          set={phrases => set({ phrases })} note={w => said.get(w) ? <small>说过 {said.get(w)} 次</small> : null}/>
        {m.phrases.length > 0 && <Pick label="多久说一次" choices={RATES} value={m.phrase_rate} set={phrase_rate => set({ phrase_rate })}/>}
        {fresh.length > 0 && <><h3 className="say-sub">TA 最近反复说的</h3>
          <ul className="often">{fresh.map(o => <li key={o.text}><span>{o.text}<small>{o.count} 次</small></span>
            <button type="button" className="text-link" disabled={m.phrases.length >= LIMITS.phrases} onClick={() => set({ phrases: [...m.phrases, o.text] })}>当口头禅</button>
            <button type="button" className="text-link" disabled={m.avoid.length >= LIMITS.avoid} onClick={() => set({ avoid: [...m.avoid, o.text] })}>少说</button></li>)}</ul></>}
      </Block>

      <Block title="表情和标点">
        <Pick label="表情符号" choices={EMOJI} value={m.emoji} set={emoji => set({ emoji, emoji_own: "" })}
          own={{ text: m.emoji_own, write: emoji_own => set({ emoji_own }), example: "只用 ❄️，高兴的时候才用" }}/>
        <Pick label="括号里的动作" choices={ACTIONS} value={m.actions} set={actions => set({ actions, actions_own: "" })}
          own={{ text: m.actions_own, write: actions_own => set({ actions_own }), example: "动作放在句首，一次只写一个" }}/>
        <div className="say-row"><span>小习惯</span><div><div className="chips" role="group" aria-label="小习惯">
          {MARKS.map(([key, text]) => <button key={key} type="button" aria-pressed={m.marks.includes(key)} onClick={() => set({ marks: toggled(m.marks, key) })}>{text}</button>)}
        </div>
        <OwnLines label="自己写的小习惯" lines={m.marks_own} max={LIMITS.marks} example="说完会停一下，再补半句" set={marks_own => set({ marks_own })}/></div></div>
      </Block>

      <Block title="去掉 AI 腔" hint={heard.replies > 0 ? `数字是 TA 最近 ${heard.replies} 句话里出现的次数，在本机统计。` : "打开的会写进对模型的要求。聊过之后，这里会显示 TA 说了多少次。"}
        action={<button type="button" className="text-link" onClick={() => set({ plain: m.plain.length === page.tics.length ? [] : page.tics.map(t => t.key) })}>
          {m.plain.length === page.tics.length ? "全部关掉" : "全部打开"}</button>}>
        <div className="tics">{page.tics.map(t => <button key={t.key} type="button" aria-pressed={m.plain.includes(t.key)} onClick={() => set({ plain: toggled(m.plain, t.key) })}>
          <strong>{t.label}{!!tics.get(t.key) && <b title={"最近出现 " + tics.get(t.key) + " 次"}>{tics.get(t.key)}</b>}</strong><span>{t.example}</span></button>)}</div>
        <h3 className="say-sub">还有这些话，也别说</h3>
        <Words label="少说的话" words={m.avoid} other={m.phrases} max={LIMITS.avoid} placeholder="例如 你说得太对了、说到底" set={avoid => set({ avoid })}/>
        <h3 className="say-sub">TA 还是说了怎么办</h3>
        <div className="choices thirds" role="group" aria-label="TA 还是说了怎么办">{MENDS.map(([key, title, text]) =>
          <button key={key} type="button" aria-pressed={m.mend === key} onClick={() => set({ mend: key })}><strong>{title}</strong><span>{text}</span></button>)}</div>
        <p className="part-hint say-scope">清理和改口只在 Anima 的对话里做。QQ 等应用自己生成回复，Anima 只把要求带过去。</p>
      </Block>
      </>}

      {part === "voice" && <><VoiceBlock soul={soul}/><DrawingBlock soul={soul}/></>}

      {part === "fine" && <>
      <Block title="示例对话" hint="几句像 TA 的话，比形容词管用。只学语气，只在和你私聊时用。"
        action={pairs.length < LIMITS.examples && <Button type="button" size="sm" variant="ghost" onClick={() => set({ examples: [...pairs, { you: "", ta: "" }] })}><Plus/>加一段</Button>}>
        {pairs.map((e, i) => {
          const edit = (next: Partial<typeof e>) => set({ examples: pairs.map((p, n) => n === i ? { ...p, ...next } : p) });
          return <div className="pair" key={i}>
            <label><span>你</span><Input maxLength={120} value={e.you} placeholder="我回来了" onChange={x => edit({ you: x.target.value })}/></label>
            <label><span>TA</span><Textarea rows={1} maxLength={240} value={e.ta} placeholder="灯给你留着呢。" onChange={x => edit({ ta: x.target.value })}/></label>
            <button type="button" className="quiet-icon" aria-label={"删除第 " + (i + 1) + " 段示例"} onClick={() => set({ examples: pairs.filter((_, n) => n !== i) })}><Trash2/></button>
          </div>;
        })}
        {!pairs.length && !newPairs.length && <p className="empty-line">还没有示例。写一段你觉得最像 TA 的对话。</p>}
        {newPairs.length > 0 && <button type="button" className="text-link" onClick={() => set({ examples: [...pairs, ...newPairs] })}>从角色卡带入 {newPairs.length} 段<ChevronRight/></button>}
      </Block>

      <Block title="你自己的提示词" hint="原样写进对模型的要求，只在和你私聊时用。">
        <Textarea aria-label="你自己的提示词" rows={4} maxLength={1200} value={m.prompt} placeholder="例如，我们在合写一个故事，TA 负责提反对意见" onChange={e => set({ prompt: e.target.value })}/>
        {card.prompt && !m.prompt.includes(card.prompt) && <button type="button" className="text-link" title={card.prompt.slice(0, 300)}
          onClick={() => set({ prompt: (m.prompt ? m.prompt + "\n" : "") + card.prompt.slice(0, Math.max(0, 1199 - m.prompt.length)) })}>从角色卡带入系统提示词<ChevronRight/></button>}
        <label className="field say-group">在群里换个样子<Input maxLength={200} value={m.in_group} placeholder="例如，少说一点，别人没问就不插话" onChange={e => set({ in_group: e.target.value })}/></label>
      </Block>

      <Block title="TA 从你身上学到的" hint="来自最近的私聊。看错了可以单独停用。">
        {state.bond.signals.map(s => <label className="switch-line" key={s.id}><span>{s.label}<small>{s.local_only ? "只给你看，不会发给模型" : s.response || s.meaning}</small></span>
          <Switch aria-label={s.label} checked={!s.muted} disabled={act.busy} onCheckedChange={on => void mute(s.id, !on)}/></label>)}
        {!state.bond.signals.length && <p className="empty-line">{state.bond.paused ? "已暂停学习。" : "先聊几次，反复提起的偏好会出现在这里。"}</p>}
      </Block>
      <p className="part-hint">想叮嘱某个模型，让所有伙伴都照做，去「AI 模型」里写。<a className="text-link" href="#/settings">去写<ChevronRight/></a></p>
      </>}
    </div>

    <aside>
      <Trial soul={soul} draft={now} dirty={dirty} later={toneChanged || now.style !== start.style} models={page.models}/>
    </aside>

    {(dirty || act.error) && <div className="say-save" role="region" aria-label="保存说话方式">
      {act.error ? <ErrorNote error={act.error}/> : <p>改好了还没保存</p>}
      <Button type="button" variant="ghost" disabled={act.busy} onClick={() => { reset(); void load(); }}><RotateCcw/>放弃</Button>
      <Button type="button" disabled={act.busy || !dirty} onClick={() => void save()}>保存</Button>
    </div>}
  </div>;
}

const LINES = ["我回来了", "今天有点累", "你觉得我该换工作吗", "给我讲个冷笑话"];

/* Hear it before it counts. Works on what is on the page now, saved or not. */
function Trial({ soul, draft, dirty, later, models }: { soul: SoulProfile; draft: Draft; dirty: boolean; later: boolean; models: MannerPage["models"] }) {
  const act = useAction();
  const [message, write] = useState(LINES[0]);
  const [answer, setAnswer] = useState<{ asked: string; reply: string | null; spoken: Spoken; note: string }>();
  const [sent, setSent] = useState<{ text: string; tokens: number; model: string | null }>();
  const speaks = models.find(m => m.speaks);
  const path = "/souls/" + soul.id + "/manner";
  const body = () => ({ message: message.trim(), manner: { ...draft.manner, examples: draft.manner.examples.filter(e => e.you.trim() && e.ta.trim()) },
    address: draft.address, tz: zone() });
  const speak = async () => {
    const asked = message.trim();
    const next = await act.run(() => api.post<{ reply: string | null; spoken: Spoken; note: string }>(path + "/try", body()));
    if (next) setAnswer({ ...next, asked });
  };
  const show = async () => { const next = await act.run(() => api.post<{ text: string; tokens: number; model: string | null }>(path + "/text", body())); if (next) setSent(next); };
  return <Block tile="sky" title="试一句" className="trial">
    <form onSubmit={e => { e.preventDefault(); void speak(); }}>
      <Input aria-label="说一句话试试" maxLength={500} value={message} onChange={e => write(e.target.value)}/>
      <div className="trial-lines">{LINES.map(l => <button key={l} type="button" onClick={() => write(l)}>{l}</button>)}</div>
      {answer && <div className="trial-talk" aria-live="polite" data-waiting-reply={act.busy || undefined}>
        <p className="said">{answer.asked}</p>
        {answer.reply ? <><p className="told">{answer.reply}</p><small>{spokenLine(answer.spoken)}</small></> : <p className="empty-line">{answer.note}</p>}
      </div>}
      <div className="trial-do">
        <Button disabled={act.busy || !message.trim() || !speaks}><MessageCircle/>{act.busy ? "TA 在想" : answer ? "再说一次" : "听 TA 说"}</Button>
        <Button type="button" variant="ghost" disabled={act.busy || !message.trim()} onClick={() => void show()}><ScanText/>看发送内容</Button>
      </div>
      <ErrorNote error={act.error}/>
      <p className="part-hint">{speaks ? <>用 {speaks.model} 真的说一次，不会存进对话。{later ? "说话方式、语气和「聊天时」要保存后才听得出来。" : dirty && "用的是还没保存的设置。"}</>
        : <>还没有对话模型。<a className="text-link" href="#/settings">去设置<ChevronRight/></a></>}</p>
    </form>
    <Dialog open={!!sent} onOpenChange={open => { if (!open) setSent(undefined); }}>
      {sent && <DialogContent className="max-h-[88dvh] grid-rows-[auto_auto_minmax(0,1fr)] bg-card sm:max-w-2xl">
        <DialogTitle>模型会读到这些</DialogTitle>
        <DialogDescription>在本机拼好的，还没有发出去。约 {sent.tokens} tokens{sent.model && "，发给 " + sent.model}。对话里还会带上最近聊的几句。</DialogDescription>
        <pre className="sent-text" tabIndex={0}>{sent.text}</pre>
      </DialogContent>}
    </Dialog>
  </Block>;
}
