import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, Lightbulb } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../api";
import { Block, ErrorNote, Loading, useAction } from "../bits";
import { Words } from "../companion/Words";
import { LIMITS, MENDS, advised, toggled, type Habits, type Heard, type Speaker, type Speakers } from "../lib/manner";
import "../companion/speaking.css";
import "./habits.css";

type Draft = Habits & { note: string };
const draftOf = (s: Speaker): Draft => ({ ...s.habits, note: s.note });
const same = (a: Draft, b: Draft) => JSON.stringify([[...a.plain].sort(), a.avoid, a.mend, a.note.trim()]) === JSON.stringify([[...b.plain].sort(), b.avoid, b.mend, b.note.trim()]);
const nameOf = (s: Speaker) => s.app ? s.provider : s.model;

/* Every model has habits of its own, so what to keep out is set for each one. Whoever speaks through it is covered. */
export default function ModelHabits() {
  const act = useAction();
  const { run } = act;
  const [page, setPage] = useState<Speakers>();
  const [key, open] = useState("");
  // What is not saved yet stays while another model is looked at.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  useEffect(() => { void run(() => api.get<Speakers>("/manner/speakers")).then(p => { if (p) { setPage(p); open(k => k || (p.speakers.find(s => s.speaks) ?? p.speakers[0])?.model || ""); } }); }, [run]);
  if (!page) return act.error ? <ErrorNote error={act.error}/> : <Loading/>;
  const speaker = page.speakers.find(s => s.model === key) ?? page.speakers[0];
  if (!speaker) return <Block title="去 AI 腔" hint="不同的模型有不同的口癖，所以这里按模型一个一个设。">
    <p className="empty-line">接上对话模型，或者把伙伴带到别的应用以后，它们会出现在这里。</p><p><a className="text-link" href="#/settings">接模型<ChevronRight/></a>　<a className="text-link" href="#/vessels">连接应用<ChevronRight/></a></p></Block>;
  const now = drafts[speaker.model] ?? draftOf(speaker);
  const set = (next: Partial<Draft>) => setDrafts(d => ({ ...d, [speaker.model]: { ...now, ...next } }));
  const drop = () => setDrafts(d => { const { [speaker.model]: _, ...rest } = d; return rest; });
  const save = async () => {
    const next = await run(() => api.put<Speakers>("/manner/speakers", { model: speaker.model, ...now, note: now.note.trim() }));
    if (next) { setPage(next); drop(); toast(nameOf(speaker) + " 以后按这个来"); }
  };
  const groups = [["在 Anima 里说话", page.speakers.filter(s => !s.app)], ["在别的应用里说话", page.speakers.filter(s => s.app)]] as const;
  return <div className="habits">
    <nav className="subject-list no-sb" aria-label="哪个模型">
      {groups.map(([title, all]) => all.length > 0 && <section key={title} aria-label={title}><h3>{title}</h3>
        {all.map(s => <button key={s.model} type="button" aria-current={s.model === speaker.model ? "true" : undefined} onClick={() => { act.setError(null); open(s.model); }}>
          <span title={nameOf(s)}>{nameOf(s)}</span><small>{drafts[s.model] && !same(drafts[s.model], draftOf(s)) ? "没保存" : s.speaks ? "正在用" : s.saved ? "设过" : ""}</small></button>)}</section>)}
    </nav>
    <Editor key={speaker.model} page={page} speaker={speaker} now={now} set={set}/>
    {(!same(now, draftOf(speaker)) || act.error) && <div className="say-save" role="region" aria-label="保存">
      {act.error ? <ErrorNote error={act.error}/> : <p>改好了还没保存</p>}
      <Button type="button" variant="ghost" disabled={act.busy} onClick={() => { drop(); act.setError(null); }}>放弃</Button>
      <Button type="button" disabled={act.busy} onClick={() => void save()}>保存</Button></div>}
  </div>;
}

function Editor({ page, speaker, now, set }: { page: Speakers; speaker: Speaker; now: Draft; set: (next: Partial<Draft>) => void }) {
  const [heard, setHeard] = useState<Heard>();
  const load = useCallback(() => api.get<Heard>("/manner/heard", { model: speaker.model }).then(setHeard).catch(() => undefined), [speaker.model]);
  useEffect(() => { void load(); }, [load]);
  const counts = useMemo(() => new Map(heard?.tics.map(t => [t.key, t.count])), [heard]);
  const kind = page.families.find(f => f.key === speaker.family);
  const others = page.speakers.filter(s => s.model !== speaker.model && s.saved);
  const often = (heard?.often ?? []).filter(o => !now.avoid.includes(o.text));
  const like = (value: string) => {
    const [from, which] = [value.slice(0, 2), value.slice(2)];
    const family = from === "f:" && page.families.find(f => f.key === which), other = from === "m:" && others.find(s => s.model === which);
    if (family) set(advised(now, family)); else if (other) set(draftOf(other));
  };
  const all = now.plain.length === page.tics.length;
  return <div className="say">
    <header className="habits-head"><h2>{nameOf(speaker)}</h2>
      <p>{speaker.app ? "那边用什么模型由那边决定，这里的要求会跟着伙伴一起带过去。" : speaker.provider + (speaker.speaks ? "，现在由它说话" : "")}{!speaker.saved && "　还没单独设过，先用默认的。"}</p>
      <div>{kind && <Button type="button" size="sm" variant="outline" onClick={() => set(advised(now, kind))}><Lightbulb/>按 {kind.label} 常见的毛病选好</Button>}
        <select aria-label="照着别的来" value="" onChange={e => like(e.target.value)}><option value="">照着别的来</option>
          {others.map(s => <option key={s.model} value={"m:" + s.model}>和 {nameOf(s)} 一样</option>)}
          {page.families.filter(f => f !== kind).map(f => <option key={f.key} value={"f:" + f.key}>{f.label} 常见的毛病</option>)}</select></div>
    </header>
    <Block title="它常犯的毛病" hint={heard?.replies ? `点亮的都不让它说。数字是它最近 ${heard.replies} 句话里真的出现过几次，在本机数的。` : speaker.app && speaker.model !== "app:astrbot" ? "点亮的都不让它说。" : "点亮的都不让它说。聊过之后，这里会显示它真的说了几次。"}
      action={<button type="button" className="text-link" onClick={() => set({ plain: all ? [] : page.tics.map(t => t.key) })}>{all ? "全部关掉" : "全部打开"}</button>}>
      <div className="tics">{page.tics.map(t => <button key={t.key} type="button" aria-pressed={now.plain.includes(t.key)} onClick={() => set({ plain: toggled(now.plain, t.key) })}>
        <strong>{t.label}{!!counts.get(t.key) && <b title={"最近出现 " + counts.get(t.key) + " 次"}>{counts.get(t.key)}</b>}</strong><span>{t.example}</span></button>)}</div>
    </Block>
    <Block title="不让它说的词" hint="这个模型的口头语。只管这个模型，换一个就不算了。">
      <Words label="不让它说的词" words={now.avoid} other={[]} max={LIMITS.habits} placeholder="例如 说到底、稳稳地接住你" set={avoid => set({ avoid })}/>
      {often.length > 0 && <><h3 className="say-sub">它最近反复说的</h3><ul className="often">{often.map(o => <li key={o.text}><span>{o.text}<small>{o.count} 次</small></span>
        <button type="button" className="text-link" disabled={now.avoid.length >= LIMITS.habits} onClick={() => set({ avoid: [...now.avoid, o.text] })}>别再说</button></li>)}</ul></>}
    </Block>
    <Block title="再叮嘱它几句" hint="用你自己的话写，原样带给它。">
      <Textarea aria-label={"叮嘱 " + nameOf(speaker)} rows={3} maxLength={600} value={now.note} placeholder="例如，少用比喻，不要每次都用问句结尾" onChange={e => set({ note: e.target.value })}/>
    </Block>
    {!speaker.app ? <Block title="它还是说了怎么办">
      <div className="choices thirds" role="group" aria-label="它还是说了怎么办">{MENDS.map(([k, title, text]) => <button key={k} type="button" aria-pressed={now.mend === k} onClick={() => set({ mend: k })}><strong>{title}</strong><span>{text}</span></button>)}</div>
    </Block> : <p className="part-hint">那边的回复不经过 Anima，所以只能提前叮嘱，没法在说出口之后再改。</p>}
  </div>;
}
