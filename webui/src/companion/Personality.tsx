import { useState, type FormEvent } from "react";
import { Check, ChevronRight, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type CoreValueItem, type SoulGoal, type SoulProfile } from "../api";
import { MOOD_PRESETS, fmtRel, fmtTime } from "../labels";
import { bondPercent, moodLabel } from "../lib/soulHome";
import { nowOf } from "../lib/bond";
import { Block } from "../bits";
import { BondPath, useBond } from "./Bond";
import { SoulAvatar } from "../components/SoulAvatar";
import { LifeSettings } from "./Life";
import type { Companion } from "./useCompanion";

const goalKinds = { goal: "目标", intention: "习惯", preference: "偏好" };
const autonomy = {
  passive: ["等你开口", "只在你提到时回应"],
  suggest: ["适时建议", "合适的时候提一句"],
  proactive: ["主动推进", "会主动提起目标和想法"],
} as const;

export default function Personality({ companion, calibrate }: { companion: Companion; calibrate: boolean }) {
  const { soul, loaded } = companion;
  const { values_self, will, affect } = soul.modules;
  return <div className="split">
    <div>
      {values_self && <Identity {...companion}/>}
      {will && <Goals {...companion}/>}
      {!values_self && !will && <p className="empty-line">没有开启「自我与原则」。可以在「设置」里打开。</p>}
    </div>
    {/* The form starts from saved values, so wait for them before it can open. */}
    <aside>
      <a className="dress-link" href={"#/workbench/" + soul.id + "/look"}><SoulAvatar id={soul.id} name={soul.name} size={44}/>
        <span>TA 的样子<small>头像、风景和专属色系</small></span><ChevronRight/></a>
      <LifeSettings soul={soul}/>
      {affect && loaded && <Feelings key={soul.affect.updated_at} {...companion} open={calibrate}/>}
    </aside>
  </div>;
}

function Identity({ soul, path, busy, change }: Companion) {
  const [draft, edit] = useState<string>();
  const [rule, setRule] = useState("");
  const save = (values: { self_narrative?: string; core_values?: CoreValueItem[] }, done: string) =>
    change(() => api.patch<SoulProfile>(path + "/identity", values), done);
  async function add(e: FormEvent) {
    e.preventDefault();
    const next = { id: `val_${Date.now()}`, rule: rule.trim(), priority: .85, locked: false };
    if (await save({ core_values: [...soul.core_values, next] }, "已添加原则")) setRule("");
  }
  return <>
    <Block title="自我介绍" action={draft === undefined &&
      <Button size="sm" variant="ghost" onClick={() => edit(soul.self_narrative)}><Pencil/>修改</Button>}>
      {draft === undefined ? <p className="prose-line">{soul.self_narrative || "还没有自我介绍。写几句 TA 是谁、想怎样陪你。"}</p>
        : <form className="grid gap-3" onSubmit={async e => {
          e.preventDefault();
          if (await save({ self_narrative: draft }, "已更新自我介绍")) edit(undefined);
        }}>
          <Textarea autoFocus rows={4} aria-label="自我介绍" value={draft} onChange={e => edit(e.target.value)} placeholder="我是谁，我会用什么方式陪伴或协助你…"/>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => edit(undefined)}>取消</Button>
            <Button disabled={busy}>保存</Button>
          </div>
        </form>}
    </Block>
    <Block title="坚守的原则" hint="无论聊什么，TA 都会守住这些底线。">
      <ul className="lines">
        {soul.core_values.map((v, i) => <li key={v.id}>
          <span>{v.rule}</span>
          <button className="quiet-icon" aria-label={"移除原则 " + v.rule} disabled={busy}
            onClick={() => void save({ core_values: soul.core_values.filter((_, n) => n !== i) }, "已移除原则")}><X/></button>
        </li>)}
      </ul>
      <form className="inline-form" onSubmit={add}>
        <Input aria-label="新原则" value={rule} onChange={e => setRule(e.target.value)} placeholder="例如，没有把握的事坦白说不知道"/>
        <Button variant="outline" disabled={busy || !rule.trim()}><Plus/>添加</Button>
      </form>
    </Block>
  </>;
}

function Goals({ soul, path, busy, change }: Companion) {
  const [draft, edit] = useState<{ kind: SoulGoal["kind"]; title: string; detail: string }>();
  const goals = soul.will.goals;
  const style = soul.will.autonomy ?? "suggest", note = soul.will.note ?? "";
  const [own, write] = useState<string>();
  const writing = own !== undefined || !!note;
  return <Block title="目标与主动习惯" action={!draft &&
    <Button size="sm" variant="ghost" onClick={() => edit({ kind: "goal", title: "", detail: "" })}><Plus/>新目标</Button>}>
    <div className="choices thirds" role="group" aria-label="主动程度">
      {(Object.keys(autonomy) as (keyof typeof autonomy)[]).map(k => <button key={k} aria-pressed={!writing && style === k} disabled={busy}
        onClick={() => { write(undefined); void change(() => api.patch<SoulProfile>(path + "/identity", { will_autonomy: k, will_note: "" }), "已更新主动习惯"); }}>
        <strong>{autonomy[k][0]}</strong><span>{autonomy[k][1]}</span>
      </button>)}
    </div>
    {writing ? <form className="inline-form own-words" onSubmit={async e => {
      e.preventDefault();
      if (await change(() => api.patch<SoulProfile>(path + "/identity", { will_note: (own ?? note).trim() }), "已更新主动习惯")) write(undefined);
    }}>
      <Input autoFocus={own !== undefined} aria-label="什么时候主动提起" maxLength={120} value={own ?? note} placeholder="例如，我连着两天没提毕设，就问一句" onChange={e => write(e.target.value)}/>
      {own !== undefined && own.trim() !== note && <Button disabled={busy}>保存</Button>}
    </form> : <button type="button" className="text-link" onClick={() => write("")}>都不合适，自己写</button>}
    {draft && <form className="panel-form" onSubmit={async e => {
      e.preventDefault();
      if (await change(() => api.post<SoulGoal>(path + "/goals", { ...draft, title: draft.title.trim(), detail: draft.detail.trim() }), "已添加")) edit(undefined);
    }}>
      <div className="inline-form">
        <Select value={draft.kind} onValueChange={v => edit({ ...draft, kind: v as SoulGoal["kind"] })}>
          <SelectTrigger aria-label="类型" className="min-w-28 bg-card"><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="goal">长期目标</SelectItem><SelectItem value="intention">主动习惯</SelectItem><SelectItem value="preference">稳定偏好</SelectItem>
          </SelectContent>
        </Select>
        <Input autoFocus className="bg-card" aria-label="目标" value={draft.title} onChange={e => edit({ ...draft, title: e.target.value })} placeholder="例如，陪我完成本周的论文初稿"/>
      </div>
      <Input className="bg-card" aria-label="补充说明" value={draft.detail} onChange={e => edit({ ...draft, detail: e.target.value })} placeholder="补充说明（可选）"/>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => edit(undefined)}>取消</Button>
        <Button disabled={busy || !draft.title.trim()}>添加</Button>
      </div>
    </form>}
    <ul className="lines">
      {goals.map(g => {
        const finished = g.status === "completed";
        return <li key={g.id} data-done={finished || undefined}>
          <button className="tick" role="checkbox" aria-checked={finished} aria-label={"完成 " + g.title} disabled={busy}
            onClick={() => void change(() => api.patch(path + "/goals/" + g.id, { status: finished ? "active" : "completed" }), finished ? "已恢复为进行中" : "已完成")}><Check/></button>
          <span>{g.title}{g.detail && <small>{g.detail}</small>}</span>
          <small>{goalKinds[g.kind]}</small>
          <button className="quiet-icon" aria-label={"删除 " + g.title} disabled={busy}
            onClick={() => void change(() => api.del(path + "/goals/" + g.id), "已删除")}><Trash2/></button>
        </li>;
      })}
    </ul>
    {!goals.length && !draft && <p className="empty-line">还没有目标。加一件你们想一起做到的事。</p>}
  </Block>;
}

function Feelings({ soul, path, busy, change, open }: Companion & { open: boolean }) {
  const a = soul.affect;
  const [editing, edit] = useState(open);
  const [form, setForm] = useState({
    mood: a.mood, mood_note: a.mood_note, impression: a.impression, locked: a.locked,
    warmth: Math.round(a.warmth * 100), trust: Math.round(a.trust * 100),
  });
  const history = soul.affect_history ?? [];
  const { bond } = useBond(soul.id);
  const levels = [["warmth", "亲近感"], ["trust", "信任度"]] as const;
  return <Block tile="rose" id="partner-calibrate" className="tinted" title="心情与关系" hint={"现在是「" + moodLabel(a.mood) + "」，" + fmtRel(a.updated_at) + "更新。"}
    action={!editing && <Button size="sm" variant="outline" onClick={() => edit(true)}>校准</Button>}>
    {!editing ? <div className="bond-line">
      {bond?.enabled && <><p><strong>{nowOf(bond).name}</strong>{nowOf(bond).how}</p><BondPath bond={bond}/>
        <a className="text-link" href={"#/me/" + soul.id}>在「此刻」里改阶段和写法</a></>}
      {a.locked && <p className="part-hint">心情已锁定，不随对话变化。</p>}
    </div> : <form className="grid gap-4" onSubmit={async e => {
      e.preventDefault();
      if (await change(() => api.patch<SoulProfile>(path + "/affect", {
        ...form, warmth: form.warmth / 100, trust: form.trust / 100, reason: "手动校准",
      }), "已更新「" + soul.name + "」的心情")) edit(false);
    }}>
      <label className="field">心情
        <Input className="bg-card" required maxLength={24} list="mood-words" value={form.mood} placeholder="用你自己的词，例如 哭笑不得" onChange={e => setForm({ ...form, mood: e.target.value })}/>
        <datalist id="mood-words">{MOOD_PRESETS.map(m => <option key={m} value={m}/>)}</datalist>
      </label>
      <label className="field">近况说明
        <Input className="bg-card" value={form.mood_note} onChange={e => setForm({ ...form, mood_note: e.target.value })} placeholder="为什么是这种心情"/>
      </label>
      <label className="field">记忆摘要
        <Textarea className="bg-card" rows={3} value={form.impression} onChange={e => setForm({ ...form, impression: e.target.value })}/>
      </label>
      <details className="more"><summary>更细的：亲近感和信任度</summary>
        <p className="part-hint">只影响 TA 遇到难题时，是先自己核实，还是和你一起拿主意。到了「亲近」以后就不看这两项了。</p>
        {levels.map(([key, label]) => <label className="field" key={key}><span>{label}<b>{bondPercent(form[key] / 100)}%</b></span>
        <input type="range" min={0} max={100} value={form[key]} onChange={e => setForm({ ...form, [key]: +e.target.value })}/>
      </label>)}
      </details>
      <label className="switch-line"><span>锁定心情<small>暂时不随对话变化</small></span>
        <Switch checked={form.locked} onCheckedChange={locked => setForm({ ...form, locked })}/>
      </label>
      <p className="part-hint">保存后以此刻为新起点，旧记录仍可查看。只想纠正一句话，请到「此刻」打开相处记录。</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => edit(false)}>取消</Button>
        <Button disabled={busy}>保存校准</Button>
      </div>
    </form>}
    {history.length > 0 && <details className="more">
      <summary>变化记录 · {history.length}</summary>
      <ul className="lines">
        {history.map(h => <li key={h.id}>
          <span>{moodLabel(h.mood)}<small>{h.reason} · {fmtTime(h.created_at)}</small></span>
          <Button size="sm" variant="ghost" disabled={busy}
            onClick={() => void change(() => api.post<SoulProfile>(path + "/affect/" + h.id + "/revert", {}), "已恢复到所选记录")}><RotateCcw/>恢复</Button>
        </li>)}
      </ul>
    </details>}
  </Block>;
}
