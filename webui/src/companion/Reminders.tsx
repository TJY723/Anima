import { useCallback, useEffect, useState } from "react";
import { AlarmClock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, useAction } from "../bits";
import { called, CHANGED, changesOf, draftOf, GAPS, ready, spaced, WAYS, WEEK, type Draft, type Reminder, type ReminderShelf, type Ringing } from "../lib/reminders";
import { zone } from "../lib/time";
import "./reminders.css";

const told = () => dispatchEvent(new Event(CHANGED));
const here = (soul: string) => "/souls/" + soul + "/reminders";

function Editor({ soul, one, close }: { soul: string; one: Reminder; close: () => void }) {
  const [d, setDraft] = useState<Draft>(() => draftOf(one));
  const act = useAction();
  const set = (more: Partial<Draft>) => setDraft(old => ({ ...old, ...more }));
  const url = here(soul) + "/" + one.id;
  const finish = (word: string) => { toast(word); told(); close(); };
  const put = async (body: object, word: string) => { if (await act.run(() => api.patch(url + "?tz=" + zone(), body))) finish(word); };
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-md">
      <DialogTitle>改提醒</DialogTitle>
      <DialogDescription>{one.place === "Anima" ? "到点在 Anima 里提醒。" : "你在" + spaced(one.place) + "里说的，到点在" + spaced(one.place) + "里提醒。"}</DialogDescription>
      <form className="day-form" onSubmit={e => { e.preventDefault(); void put(changesOf(one, d), "已修改"); }}>
        <label className="field"><span>提醒你</span><Input maxLength={120} value={d.what} placeholder="不写就只叫你一声" onChange={e => set({ what: e.target.value })}/></label>
        <div className="chips" role="group" aria-label="多久一次">{WAYS.map(([way, name]) =>
          <button type="button" key={way} aria-pressed={d.way === way} onClick={() => set({ way })}>{name}</button>)}</div>
        {d.way === "weekly" && <div className="chips" role="group" aria-label="周几">{WEEK.map((name, i) =>
          <button type="button" key={name} aria-label={"周" + name} aria-pressed={d.days.includes(i)} onClick={() => set({ days: d.days.includes(i) ? d.days.filter(x => x !== i) : [...d.days, i] })}>{name}</button>)}</div>}
        {d.way === "every" ? <label className="remind-when"><span>隔多久</span><select value={d.gap} onChange={e => set({ gap: Number(e.target.value) })}>
          {(GAPS.some(([m]) => m === d.gap) ? GAPS : [[d.gap, d.gap + " 分钟"] as [number, string], ...GAPS]).map(([m, name]) => <option key={m} value={m}>{name}</option>)}</select>
          <small>安静时段不会响，默认是晚上 10 点到早上 8 点。</small></label>
          : <div className="remind-when">
            {["once", "monthly", "yearly"].includes(d.way) && <Input type="date" aria-label="日期" required value={d.date} onChange={e => set({ date: e.target.value })}/>}
            <Input type="time" aria-label="几点" required value={d.time} onChange={e => set({ time: e.target.value })}/>
            {d.way === "monthly" && ready(d) && <small>每月 {Number(d.date.slice(8))} 号。没有这一天的月份，就在最后一天。</small>}
          </div>}
        <ErrorNote error={act.error}/>
        <footer>
          <Button type="button" variant="ghost" className="text-destructive" disabled={act.busy} onClick={async () => { if (await act.run(() => api.del(url))) finish("不提醒了"); }}><Trash2/>删掉</Button>
          {one.repeat && <Button type="button" variant="ghost" disabled={act.busy} onClick={() => void put({ revision: one.revision, on: !one.on }, one.on ? "先停着，想要时再打开" : "重新开始提醒")}>{one.on ? "先停一停" : "重新开始"}</Button>}
          <Button disabled={act.busy || !ready(d)}>保存</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

function Adder({ soul, close }: { soul: SoulProfile; close: () => void }) {
  const [text, write] = useState("");
  const act = useAction();
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="bg-card sm:max-w-md">
      <DialogTitle>让 TA 提醒你</DialogTitle>
      <DialogDescription>写清时间和事情就行，和平时说话一样。</DialogDescription>
      <form className="day-form" onSubmit={async e => {
        e.preventDefault();
        const made = await act.run(() => api.post<{ added: Reminder[] }>(here(soul.id) + "?tz=" + zone(), { text: text.trim() }));
        if (!made) return;
        toast("记下了：" + made.added.map(r => r.when + "，" + called(r.what)).join("；")); told(); close();
      }}>
        <Input autoFocus aria-label="什么时候提醒什么" maxLength={300} value={text} placeholder="明天下午三点交房租" onChange={e => { write(e.target.value); act.setError(null); }}/>
        <div className="chips">{["半小时后关火", "每天早上八点吃药", "周五晚上七点看电影"].map(line => <button type="button" key={line} onClick={() => write(line)}>{line}</button>)}</div>
        <ErrorNote error={act.error}/>
        <footer><Button disabled={act.busy || !text.trim()}>记下</Button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}

/* A browser can show a note while this page is in the background. The desktop program does it by itself. */
function Popups() {
  const [state, set] = useState(() => "Notification" in window && window.isSecureContext ? Notification.permission : "denied");
  const [tray, know] = useState(true);
  useEffect(() => { void api.get<Ringing>("/reminders/now").then(r => know(r.tray)).catch(() => undefined); }, []);
  if (tray || state !== "default") return null;
  return <button type="button" className="text-link" onClick={() => void Notification.requestPermission().then(set)}>切到别的窗口时也弹出提示</button>;
}

export function Reminders({ soul }: { soul: SoulProfile }) {
  const [shelf, setShelf] = useState<ReminderShelf>();
  const [adding, add] = useState(false);
  const [one, edit] = useState<Reminder>();
  const act = useAction();
  const load = useCallback(() => api.get<ReminderShelf>(here(soul.id), { tz: zone() }).then(setShelf).catch(() => undefined), [soul.id]);
  useEffect(() => {
    void load();
    const again = () => void load();
    addEventListener(CHANGED, again);
    return () => removeEventListener(CHANGED, again);
  }, [load]);
  const line = (r: Reminder) => <li key={r.id} data-off={!r.on || undefined}><button type="button" onClick={() => edit(r)}>
    <span>{called(r.what)}</span><time dateTime={r.due_at}>{r.on ? r.when : "停着"}</time></button></li>;
  const items = shelf?.items ?? [];
  return <Block title="提醒" action={<button type="button" className="text-link" onClick={() => add(true)}>添加</button>}>
    {items.length > 0 ? <ul className="rail-rows">{items.slice(0, 4).map(line)}</ul>
      : <p className="empty-line">跟 TA 说「明天三点提醒我交房租」，到点 TA 会来叫你。</p>}
    {items.length > 4 && <details className="more"><summary>其他 {items.length - 4} 条</summary><ul className="rail-rows">{items.slice(4).map(line)}</ul></details>}
    {shelf && (items.length > 0 || shelf.said.length > 0) && <details className="more"><summary>提醒过的和设置</summary>
      {shelf.said.length > 0 && <ul className="rail-rows remind-said">{shelf.said.map(s => <li key={s.id}><p><span>{called(s.what)}</span>
        <small>{s.at}{s.state === "missed" ? "，那时没开着" : s.lost ? "，没送到" + spaced(s.place).trimEnd() : s.arrived ? "，送到" + spaced(s.place).trimEnd() : ""}</small></p></li>)}</ul>}
      <label className="switch-line"><span>用 TA 自己的话说<small>{shelf.model ? "要提醒的事会先发给" + (/^\w/.test(shelf.model.provider_name) ? " " : "") + shelf.model.provider_name + "（" + shelf.model.model + "），写成一句话。写不出来也会准时提醒" : "还没有接模型，先用平常的说法准时提醒"}</small></span>
        <Switch checked={shelf.own_words && !!shelf.model} disabled={act.busy || !shelf.model} onCheckedChange={async own_words => { const next = await act.run(() => api.put<ReminderShelf>(here(soul.id), { own_words })); if (next) setShelf(next); }}/></label>
      <Popups/>
      <ErrorNote error={act.error}/>
    </details>}
    {adding && <Adder soul={soul} close={() => add(false)}/>}
    {one && <Editor soul={soul.id} one={one} close={() => edit(undefined)}/>}
  </Block>;
}

/* Under the answer that promised it, so a misheard hour is seen at once. */
export function KeptReminders({ soul, items, changed }: { soul: string; items: Reminder[]; changed: (items: Reminder[]) => void }) {
  const [one, edit] = useState<Reminder>();
  const act = useAction();
  if (!items.length) return null;
  const refresh = () => void api.get<ReminderShelf>(here(soul), { tz: zone() }).then(s => changed(items.flatMap(r => s.items.find(x => x.id === r.id) ?? []))).catch(() => undefined);
  return <ul className="remind-kept" aria-label="记下的提醒">
    {items.map(r => <li key={r.id}><AlarmClock aria-hidden="true"/><span><strong>{r.when}</strong>{called(r.what)}</span>
      <button type="button" className="text-link" disabled={act.busy} onClick={() => edit(r)}>改</button>
      <button type="button" className="text-link" disabled={act.busy} onClick={async () => {
        if (await act.run(() => api.del(here(soul) + "/" + r.id))) { changed(items.filter(x => x.id !== r.id)); told(); toast("不提醒了"); } else refresh();
      }}>不用了</button></li>)}
    {act.error && <li><ErrorNote error={act.error}/></li>}
    {one && <Editor soul={soul} one={one} close={() => { edit(undefined); refresh(); }}/>}
  </ul>;
}
