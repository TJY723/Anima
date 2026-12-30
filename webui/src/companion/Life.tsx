import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Loading, useAction } from "../bits";
import { askWhen, costWords, DAYS, quietWords, rulesOf, sentWords, TOPICS, type Ask, type Life, type Rules, type Topic } from "../lib/life";
import { zone } from "../lib/time";
import { useApp } from "../store";
import { OutsideRules } from "./Outside";
import "./life.css";

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/* Beyond the ready-made reasons: anything you want to be asked about, on the days you say. */
function Asks({ asks, busy, save }: { asks: Ask[]; busy: boolean; save: (next: Ask[]) => Promise<unknown> }) {
  const [draft, edit] = useState<Omit<Ask, "id">>();
  return <div className="care-asks">
    <h3>你自己定的</h3>
    {asks.length > 0 && <ul>{asks.map(a => <li key={a.id}><span>{a.text}<small>{askWhen(a)}</small></span>
      <button type="button" className="quiet-icon" aria-label={"不再提「" + a.text + "」"} disabled={busy} onClick={() => void save(asks.filter(x => x.id !== a.id))}><X/></button></li>)}</ul>}
    {draft ? <form onSubmit={e => { e.preventDefault();
      if (draft.text.trim()) void save([...asks, { ...draft, text: draft.text.trim(), id: Date.now().toString(36) }]).then(() => edit(undefined)); }}>
      <Input autoFocus aria-label="想让 TA 问起的事" maxLength={60} value={draft.text} placeholder="例如，问我今天练琴了没" onChange={e => edit({ ...draft, text: e.target.value })}/>
      <div className="chips days" role="group" aria-label="星期几">{DAYS.map((d, i) => <button key={d} type="button" aria-label={"周" + d} aria-pressed={draft.days.includes(i)}
        onClick={() => edit({ ...draft, days: draft.days.includes(i) ? draft.days.filter(x => x !== i) : [...draft.days, i].sort() })}>{d}</button>)}</div>
      <div className="ask-end"><select aria-label="几点以后" value={draft.hour} onChange={e => edit({ ...draft, hour: +e.target.value })}>
        {HOURS.map(h => <option key={h} value={h}>{h} 点后</option>)}</select><small>{draft.days.length ? "" : "不选星期就是每天"}</small>
        <Button type="button" size="sm" variant="ghost" onClick={() => edit(undefined)}>取消</Button><Button size="sm" disabled={busy || !draft.text.trim()}>加上</Button></div>
    </form> : asks.length < 8 && <button type="button" className="text-link" onClick={() => edit({ text: "", days: [], hour: 20 })}><Plus/>加一件想让 TA 问起的事</button>}
  </div>;
}

/* Three switches. The model named here is the one being approved, and nothing else may write. */
export function LifeSettings({ soul }: { soul: SoulProfile }) {
  const { reload } = useApp();
  const act = useAction();
  const { run } = act;
  const [life, setLife] = useState<Life>();
  const path = "/souls/" + soul.id + "/life";
  const load = useCallback(() => run(() => api.get<Life>(path)).then(next => { if (next) setLife(next); }), [run, path]);
  useEffect(() => { void load(); }, [load]);
  if (!life) return <Block id="partner-life" className="tinted" title="TA 的生活">{act.error ? <ErrorNote error={act.error}/> : <Loading/>}</Block>;
  const { model } = life;
  const on = life.day || life.journal || life.care;
  async function save(change: Partial<Rules>) {
    const before = life!;
    setLife({ ...before, ...change });
    const next = await run(() => api.put<Life>(path + "?tz=" + zone(), { ...rulesOf(before), ...change, model: before.model?.key ?? "" }));
    if (next) { setLife(next); void reload(); return; }
    // Show what is really saved, together with the model that is set now.
    const real = await api.get<Life>(path).catch(() => before);
    setLife(real);
  }
  const line = (key: "day" | "journal" | "care", title: string, text: string) =>
    <label className="switch-line"><span>{title}<small>{text}</small></span>
      <Switch aria-label={title} checked={life[key]} disabled={act.busy || (!life[key] && !model)} onCheckedChange={v => void save({ [key]: v })}/></label>;
  const topic = (t: Topic) => {
    const has = life.topics.includes(t);
    return <button key={t} type="button" title={TOPICS[t][1]} aria-pressed={has} disabled={act.busy || (has && life.topics.length === 1)}
      onClick={() => void save({ topics: has ? life.topics.filter(x => x !== t) : [...life.topics, t] })}>{TOPICS[t][0]}</button>;
  };
  const hour = (key: "quiet_from" | "quiet_to", label: string) =>
    <select aria-label={label} value={life[key]} disabled={act.busy} onChange={e => void save({ [key]: Number(e.target.value) })}>
      {HOURS.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select>;
  return <Block id="partner-life" className="tinted" title="TA 的生活" hint="开着 Anima 时，TA 会自己写。三样都可以单独开关。">
    {!model && <p className="life-need">需要先设置一个对话模型。<a className="text-link" href="#/settings">去设置<ChevronRight/></a></p>}
    {life.notice && <div className="notice life-notice" role="status"><p>{life.notice}</p>
      {life.stale && model && <Button size="sm" disabled={act.busy} onClick={() => void save({})}>改用 {model.model}</Button>}</div>}
    {line("day", "自己的作息", "每天想象一份日常，不会记成你们的经历")}
    {line("journal", "写日记", "聊过的日子写一篇，月初回看上个月")}
    {line("care", "主动关心", "有由头才先开口，只出现在 Anima 首页")}
    {life.care && <div className="care-rules">
      <h3>每周最多</h3><div className="chips">{[1, 2, 3, 5].map(n =>
        <button key={n} type="button" aria-pressed={life.weekly === n} disabled={act.busy} onClick={() => void save({ weekly: n })}>{n} 次</button>)}</div>
      <h3>可以提起</h3><div className="chips">{(Object.keys(TOPICS) as Topic[]).map(topic)}</div>
      <Asks asks={life.asks ?? []} busy={act.busy} save={asks => save({ asks })}/>
      <h3>不打扰的时段</h3><div className="quiet-hours">{hour("quiet_from", "从几点开始不打扰")}<span>到</span>{hour("quiet_to", "几点以后可以打扰")}
        {life.quiet_from === life.quiet_to && <small>{quietWords(life.quiet_from, life.quiet_to)}</small>}</div>
    </div>}
    <OutsideRules soul={soul}/>
    <ErrorNote error={act.error}/>
    {model && <p className="part-hint life-model">{on
      ? `由 ${model.provider_name} 的 ${model.model} 来写。${costWords(life)}。算上失败重试，一天不超过 ${life.tries} 次。${sentWords(life)}。`
      : `打开后由 ${model.provider_name} 的 ${model.model} 来写，用多少次会写在这里。`}</p>}
  </Block>;
}
