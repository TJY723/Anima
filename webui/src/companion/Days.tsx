import { useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, useAction } from "../bits";
import { asYou, personalMemories } from "../lib/personal";
import { profileParts } from "../lib/soulHome";
import { calendarDates, dateWords, daysIn, LEADS, levelOf, turnWords, zone, type Home, type SoulDate, type Suggestion } from "../lib/time";
import { useApp } from "../store";

export type DayDraft = { title: string; month: number; day: number; year: string; yearly: boolean; lead: number; memory: string | null };
export function blankDay(yearly = true): DayDraft {
  const now = new Date();
  return { title: "", month: now.getMonth() + 1, day: now.getDate(), year: yearly ? "" : String(now.getFullYear()), yearly, lead: 7, memory: null };
}
const draftOf = (d: SoulDate | Suggestion): DayDraft => ({ title: d.title, month: d.month, day: d.day, year: d.year ? String(d.year) : "",
  yearly: d.yearly, lead: "lead_days" in d ? d.lead_days : 7, memory: d.memory_id });
export const dayBody = (d: DayDraft) => ({ title: d.title.trim(), month: d.month, day: d.day, year: d.year ? Number(d.year) : null,
  yearly: d.yearly, lead_days: d.lead, memory_id: d.memory });
export const dayReady = (d: DayDraft) => !!d.title.trim() && (d.yearly || /^\d{4}$/.test(d.year)) && (!d.year || /^\d{4}$/.test(d.year));

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/* One day: month and day are always known, the year often is not. */
export function DayFields({ value, change }: { value: DayDraft; change: (d: DayDraft) => void }) {
  const set = (more: Partial<DayDraft>) => {
    const next = { ...value, ...more };
    change({ ...next, day: Math.min(next.day, daysIn(next.month)) });
  };
  const leads = value.lead in LEADS ? LEADS : { ...LEADS, [value.lead]: "提前 " + value.lead + " 天" };
  return <div className="day-fields">
    <div className="day-when">
      <select aria-label="月" value={value.month} onChange={e => set({ month: Number(e.target.value) })}>{range(12).map(m => <option key={m} value={m}>{m} 月</option>)}</select>
      <select aria-label="日" value={value.day} onChange={e => set({ day: Number(e.target.value) })}>{range(daysIn(value.month)).map(d => <option key={d} value={d}>{d} 日</option>)}</select>
      <Input aria-label={value.yearly ? "年份，可以不填" : "年份"} inputMode="numeric" maxLength={4} required={!value.yearly} value={value.year}
        placeholder={value.yearly ? "哪一年，可不填" : "哪一年"} onChange={e => set({ year: e.target.value.replace(/\D/g, "") })}/>
    </div>
    <label className="switch-line"><span>每年都记得</span>
      <Switch checked={value.yearly} onCheckedChange={yearly => set({ yearly, year: yearly ? value.year : value.year || String(new Date().getFullYear()) })}/></label>
    <label className="switch-line"><span>什么时候想起<small>私聊时 TA 会知道这个日子快到了。</small></span>
      <select aria-label="什么时候想起" value={value.lead} onChange={e => set({ lead: Number(e.target.value) })}>
        {Object.entries(leads).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
  </div>;
}

function DayDialog({ soul, start, id, found, close, saved }: {
  soul: SoulProfile; start: DayDraft; id?: string; found: Suggestion[]; close: () => void; saved: () => void;
}) {
  const [draft, setDraft] = useState(start);
  const act = useAction();
  const base = "/souls/" + soul.id + "/dates";
  const finish = (word: string) => { toast(word); saved(); close(); };
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-md">
      <DialogTitle>{id ? "修改日子" : "记一个日子"}</DialogTitle>
      <DialogDescription>生日、纪念日，或者约好要做的事。</DialogDescription>
      {!id && found.length > 0 && <div className="day-found">
        <p>回忆里找到的，点一下就能填好。</p>
        <ul>{found.map(f => <li key={f.month + "-" + f.day}><button type="button" title={f.text} aria-pressed={draft.memory === f.memory_id && draft.title === f.title}
          onClick={() => setDraft(draftOf(f))}><span>{f.title}</span><small>{f.month}月{f.day}日</small></button></li>)}</ul>
      </div>}
      <form className="day-form" onSubmit={async e => {
        e.preventDefault();
        const done = await act.run(() => id ? api.put(base + "/" + id, dayBody(draft)) : api.post(base, dayBody(draft)));
        if (done) finish(id ? "已修改" : "TA 记下了这个日子");
      }}>
        <label className="field"><span>这一天是</span><Input autoFocus maxLength={40} value={draft.title} placeholder="例如，我的生日"
          onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
        <DayFields value={draft} change={setDraft}/>
        <ErrorNote error={act.error}/>
        <footer>
          {id && <Button type="button" variant="ghost" className="text-destructive" disabled={act.busy} onClick={async () => {
            if (await act.run(() => api.del(base + "/" + id))) finish("已移除这个日子");
          }}><Trash2/>移除</Button>}
          <Button disabled={act.busy || !dayReady(draft)}>保存</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}

/* Show anniversaries as they fell in the selected month, independently of the next reminder. */
export function MonthDates({ month, dates }: { month: string; dates?: SoulDate[] }) {
  const entries = calendarDates(dates ?? [], month);
  if (!entries.length) return null;
  return <ul className="month-dates" aria-label="这个月的日期与约定">
    {entries.map(d => <li key={d.id}><time dateTime={d.next_on}>{Number(d.next_on.slice(-2))} 日</time>
      <span>{d.title}{turnWords(d)}</span></li>)}
  </ul>;
}

export function Days({ soul, home, refresh }: { soul: SoulProfile; home?: Home; refresh: () => Promise<void> }) {
  const { mems, overview, setPeek } = useApp();
  const [open, setOpen] = useState<{ start: DayDraft; id?: string }>();
  const [found, setFound] = useState<Suggestion[]>([]);
  useEffect(() => {
    let active = true;
    api.get<Suggestion[]>("/souls/" + soul.id + "/dates/suggestions", { tz: zone() })
      .then(list => { if (active) setFound(list); }).catch(() => { if (active) setFound([]); });
    return () => { active = false; };
  }, [soul.id, home]);
  const dates = home?.dates ?? [];
  const ahead = dates.filter(d => d.days >= 0), past = dates.filter(d => d.days < 0);
  const promises = useMemo(() => {
    const dated = new Set(dates.map(d => d.memory_id));
    return personalMemories(mems, soul, overview.global_namespace_id)
      .filter(m => ["agreement", "plan"].includes(m.kind) && levelOf(m) !== "daily" && m.temporal !== "completed" && !dated.has(m.id)).slice(0, 3);
  }, [mems, soul, overview.global_namespace_id, dates]);
  const goals = profileParts(soul.modules).will && soul.will.enabled ? soul.will.goals.filter(g => g.status === "active").slice(0, 2) : [];
  const line = (d: SoulDate) => <li key={d.id}><button type="button" onClick={() => setOpen({ start: draftOf(d), id: d.id })}>
    <span>{d.title}</span><time dateTime={d.next_on}>{dateWords(d)}{turnWords(d)}</time></button></li>;
  const rest = [...ahead.slice(4), ...past];
  const fresh = found.length > 0 && <button type="button" className="text-link" onClick={() => setOpen({ start: draftOf(found[0]) })}>找到 {found.length} 个可以记下的日子</button>;
  return <Block tile="gold" title="日期与约定" action={<button type="button" className="text-link" onClick={() => setOpen({ start: blankDay() })}>添加</button>}>
    {ahead.length + promises.length + goals.length > 0 ? <ul className="rail-rows">
      {ahead.slice(0, 4).map(line)}
      {promises.map(m => <li key={m.id}><button type="button" onClick={() => setPeek(m.id)}><span>{asYou(m.content.split("\n", 1)[0])}</span><small>约定</small></button></li>)}
      {goals.map(g => <li key={g.id}><p><span>TA 惦记着：{g.title}</span></p></li>)}
    </ul> : !found.length && <p className="empty-line">生日、纪念日和约好的事，TA 会提前想起来。</p>}
    {fresh}
    {rest.length > 0 && <details className="more"><summary>{past.length === rest.length ? "已经过去的 " : "其他 "}{rest.length} 个</summary><ul className="rail-rows">{rest.map(line)}</ul></details>}
    {open && <DayDialog soul={soul} start={open.start} id={open.id} found={found} close={() => setOpen(undefined)} saved={() => void refresh()}/>}
  </Block>;
}
