import { useState } from "react";
import { CalendarHeart, Gem, Handshake } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type Memory, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { useApp } from "../store";
import { blankDay, dayBody, DayFields, dayReady } from "./Days";

const kinds = {
  core: { label: "铭刻", hint: "永不淡忘", Icon: Gem, ask: "想让 TA 永远记得什么？", example: "例如，累的时候先听我说完。" },
  promise: { label: "约定", hint: "说好要做的事", Icon: Handshake, ask: "你们约好了什么？", example: "例如，一起去看海边的摄影展。" },
  day: { label: "日子", hint: "生日和纪念日", Icon: CalendarHeart, ask: "这一天是", example: "例如，我的生日" },
} as const;
export type Kind = keyof typeof kinds;

/* The few things that must not be lost, in three short forms. Everything else can simply be said in a chat. */
export function Remember({ soul, first = "core", close, saved }: { soul: SoulProfile; first?: Kind; close: () => void; saved: () => void }) {
  const { reload } = useApp();
  const [kind, pick] = useState<Kind>(first);
  const [text, write] = useState("");
  const [dated, setDated] = useState(false);
  const [day, setDay] = useState(blankDay());
  const act = useAction();
  const it = kinds[kind];
  const withDay = kind === "day" || (kind === "promise" && dated);
  const draft = { ...day, title: text.trim().split("\n", 1)[0].slice(0, 40) };
  const space = soul.character_namespace_id ?? soul.namespace_id ?? soul.own_namespace_ids[0];
  async function save() {
    const done = await act.run(async () => {
      let memory: string | null = null;
      if (kind !== "day") memory = (await api.post<Memory>("/memories", {
        namespace_id: space, content: text.trim(), epistemic: "user_confirmed", importance: .75,
        ...(kind === "core" ? { kind: "note", tier: "core" } : { kind: "agreement", temporal: "planned" }),
        reason: kind === "core" ? "你让 TA 铭刻" : "你记下的约定",
      })).id;
      if (withDay) {
        try { await api.post("/souls/" + soul.id + "/dates", dayBody({ ...draft, memory })); }
        catch (e) {
          if (!memory) throw e;
          // The promise itself is safe, so closing now would hide only the missing date.
          toast("约定已记下，日期没有存上：" + (e as Error).message);
        }
      }
      return true;
    });
    if (!done) return;
    toast(kind === "core" ? soul.name + "会一直记得" : kind === "promise" ? "约好了" : soul.name + "记下了这个日子");
    void reload();
    saved();
    close();
  }
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-lg">
      <DialogTitle>记一件重要的事</DialogTitle>
      <DialogDescription>只有{soul.name}知道，也只在你们的私聊里提起。</DialogDescription>
      <div className="remember-kinds" role="group" aria-label="记成什么">
        {(Object.keys(kinds) as Kind[]).map(k => { const { Icon, label, hint } = kinds[k];
          return <button key={k} type="button" aria-pressed={k === kind} onClick={() => { pick(k); setDay(blankDay(k !== "promise")); act.setError(null); }}>
            <Icon/><strong>{label}</strong><span>{hint}</span></button>; })}
      </div>
      <form className="day-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label className="field"><span>{it.ask}</span>
          {kind === "day" ? <Input key="day" autoFocus maxLength={40} value={text} placeholder={it.example} onChange={e => write(e.target.value)}/>
            : <textarea key="text" autoFocus rows={3} maxLength={2000} value={text} placeholder={it.example} onChange={e => write(e.target.value)}/>}</label>
        {kind === "promise" && <label className="switch-line"><span>有具体的日子</span><Switch checked={dated} onCheckedChange={setDated}/></label>}
        {withDay && <DayFields value={day} change={setDay}/>}
        <ErrorNote error={act.error}/>
        <footer><Button disabled={act.busy || !text.trim() || (withDay && !dayReady(draft))}>{act.busy ? "正在保存…" : "让 TA 记住"}</Button></footer>
      </form>
    </DialogContent>
  </Dialog>;
}
