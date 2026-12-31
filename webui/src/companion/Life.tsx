import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Loading, useAction } from "../bits";
import { askWhen, costWords, DAYS, lifeWrite, quietWords, sentWords, sharing, TOPICS, type Ask, type Life, type Rules, type Topic } from "../lib/life";
import { zone } from "../lib/time";
import { useApp } from "../store";
import { OutsideRules } from "./Outside";
import "./life.css";

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/* Beyond the ready-made reasons: anything you want to be asked about, on the days you say. */
function Asks({ asks, busy, save }: { asks: Ask[]; busy: boolean; save: (next: Ask[]) => Promise<boolean> }) {
  const [draft, edit] = useState<Omit<Ask, "id">>();
  return <div className="care-asks">
    <h3>你自己定的</h3>
    {asks.length > 0 && <ul>{asks.map(a => <li key={a.id}><span>{a.text}<small>{askWhen(a)}</small></span>
      <button type="button" className="quiet-icon" aria-label={"不再提「" + a.text + "」"} disabled={busy} onClick={() => void save(asks.filter(x => x.id !== a.id))}><X/></button></li>)}</ul>}
    {draft ? <form onSubmit={e => { e.preventDefault();
      if (draft.text.trim()) void save([...asks, { ...draft, text: draft.text.trim(), id: Date.now().toString(36) }]).then(saved => { if (saved) edit(undefined); }); }}>
      <Input autoFocus aria-label="想让 TA 问起的事" maxLength={60} value={draft.text} placeholder="例如，问我今天练琴了没" onChange={e => edit({ ...draft, text: e.target.value })}/>
      <div className="chips days" role="group" aria-label="星期几">{DAYS.map((d, i) => <button key={d} type="button" aria-label={"周" + d} aria-pressed={draft.days.includes(i)}
        onClick={() => edit({ ...draft, days: draft.days.includes(i) ? draft.days.filter(x => x !== i) : [...draft.days, i].sort() })}>{d}</button>)}</div>
      <div className="ask-end"><select aria-label="几点以后" value={draft.hour} onChange={e => edit({ ...draft, hour: +e.target.value })}>
        {HOURS.map(h => <option key={h} value={h}>{h} 点后</option>)}</select><small>{draft.days.length ? "" : "不选星期就是每天"}</small>
        <Button type="button" size="sm" variant="ghost" onClick={() => edit(undefined)}>取消</Button><Button size="sm" disabled={busy || !draft.text.trim()}>加上</Button></div>
    </form> : asks.length < 8 && <button type="button" disabled={busy} className="text-link" onClick={() => edit({ text: "", days: [], hour: 20 })}><Plus/>加一件想让 TA 问起的事</button>}
  </div>;
}

/* Remounting also discards another companion's half-written reminder. */
export function LifeSettings({ soul }: { soul: SoulProfile }) {
  return <LifePanel key={soul.id} soul={soul}/>;
}

function LifePanel({ soul }: { soul: SoulProfile }) {
  const { reload } = useApp();
  const act = useAction();
  const { run } = act;
  const writing = useRef(false);
  const [life, setLife] = useState<Life>();
  const path = "/souls/" + soul.id + "/life";
  const load = useCallback(() => run(() => api.get<Life>(path)).then(next => { if (next) setLife(next); }), [run, path]);
  useEffect(() => { void load(); }, [load]);
  if (!life) return <Block id="partner-life" className="tinted" title="TA 的生活">{act.error ? <>
    <ErrorNote error={act.error}/><Button variant="outline" disabled={act.busy} onClick={() => void load()}>重新读取设置</Button>
  </> : <Loading/>}</Block>;
  const { model } = life;
  const on = life.day || life.journal || (life.care && !life.care_paused);
  const blocked = !model || life.stale;
  const busy = act.busy || blocked;
  async function save(change: Partial<Rules>, approve = false) {
    if (writing.current) return false;
    writing.current = true;
    const before = life!;
    try {
      const next = await run(() => api.put<Life>(path + "?tz=" + zone(), lifeWrite(before, change, approve)));
      if (next) { setLife(next); void reload(); return true; }
      // A failed write is never re-issued. This read may reveal a version conflict or a changed model.
      const real = await api.get<Life>(path).catch(() => before);
      setLife(real);
      return false;
    } finally { writing.current = false; }
  }
  const line = (key: "day" | "journal" | "care" | "share", title: string, text: string) =>
    <label className="switch-line"><span>{title}<small>{text}</small></span>
      <Switch aria-label={title} checked={!!life[key]} disabled={act.busy || (!life[key] && blocked)} onCheckedChange={v => void save({ [key]: v })}/></label>;
  const topic = (t: Topic) => {
    const has = life.topics.includes(t);
    const last = has && life.topics.length === 1 && !life.asks?.length && !life.share;
    return <button key={t} type="button" title={TOPICS[t][1]} aria-pressed={has} disabled={busy || last}
      onClick={() => void save({ topics: has ? life.topics.filter(x => x !== t) : [...life.topics, t] })}>{TOPICS[t][0]}</button>;
  };
  const hour = (key: "quiet_from" | "quiet_to", label: string) =>
    <select aria-label={label} value={life[key]} disabled={busy} onChange={e => void save({ [key]: Number(e.target.value) })}>
      {HOURS.map(h => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select>;
  return <Block id="partner-life" className="tinted" title="TA 的生活" hint="每位伙伴单独设置，网页和 AstrBot 共用。">
    {!model && <p className="life-need">需要先设置一个对话模型。<a className="text-link" href="#/settings">去设置<ChevronRight/></a></p>}
    {life.notice && <div className="notice life-notice" role="status"><p>{life.notice}</p>
      {life.stale && model && <Button size="sm" disabled={act.busy} onClick={() => void save({}, true)}>改用 {model.model}</Button>}</div>}
    {line("day", "自己的作息", "每天想象一份日常，接着昨天没做完的事。不会记成共同经历。")}
    {line("journal", "写日记", "只从真实私聊里写，月初回看上个月。")}
    {line("care", "主动开口", "有缘由才留言。送到本人 QQ 私聊需在 AstrBot 另行开启。")}
    {life.share !== undefined && line("share", "主动分享兴趣", sharing(life)
      ? "偶尔聊起想象日常里的兴趣。优先提醒和真实事件，和主动消息共用上限。"
      : "默认关闭。作息和主动开口都开启、且没有暂停时才会分享想象中的趣事。")}
    {life.care && <div className="care-rules">
      {life.care_paused !== undefined && <div className="care-pause">
        <span role="status">{life.care_paused ? "主动消息已暂停，保留你的设置" : "暂时不想被打扰时，可以暂停留言"}</span>
        <Button type="button" variant="outline" size="sm" disabled={act.busy || (life.care_paused && blocked)}
          onClick={() => void save({ care_paused: !life.care_paused })}>{life.care_paused ? "恢复主动消息" : "暂停主动消息"}</Button>
      </div>}
      <h3>每七天最多</h3><div className="chips weekly" role="group" aria-label="主动消息上限">{[1, 2, 3, 4, 5, 6, 7].map(n =>
        <button key={n} type="button" aria-pressed={life.weekly === n} disabled={busy} onClick={() => void save({ weekly: n })}>{n} 次</button>)}</div>
      <p className="care-explain">聊过后的两小时内不打扰。主动消息至少相隔 20 小时，连续两次没回应就等三天。你定的问候不受次数和间隔限制。</p>
      <h3>可以提起</h3><div className="chips">{(Object.keys(TOPICS) as Topic[]).map(topic)}</div>
      <details className="topic-detail"><summary>什么时候会提起这些事</summary>
        <dl>{(Object.keys(TOPICS) as Topic[]).map(t => <div key={t}><dt>{TOPICS[t][0]}</dt><dd>{TOPICS[t][1]}</dd></div>)}</dl>
      </details>
      <Asks asks={life.asks ?? []} busy={busy} save={asks => save({ asks })}/>
      <h3>不打扰的时段</h3><div className="quiet-hours">{hour("quiet_from", "从几点开始不打扰")}<span>到</span>{hour("quiet_to", "几点以后可以打扰")}
        <small>{quietWords(life.quiet_from, life.quiet_to)}</small></div>
      <p className="care-explain">安静时段和暂停期间，上面这些留言都不会出现。「提醒」里单独设定的闹钟照常。</p>
    </div>}
    <OutsideRules soul={soul}/>
    <ErrorNote error={act.error}/>
    {model && <p className="part-hint life-model">{on
      ? `由 ${model.provider_name} 的 ${model.model} 来写。${costWords(life)}。自动写作每天最多尝试 ${life.tries} 次。${sentWords(life)}。`
      : `打开后由 ${model.provider_name} 的 ${model.model} 来写。`}</p>}
  </Block>;
}
