import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorNote } from "../bits";

type Stage = { name: string; on: string | null };
export type PathDraft = { steps: Stage[]; current: number };

export function StageEditor({ title, initial, save, busy, error }: {
  title: string; initial: PathDraft; save: (draft: PathDraft) => void; busy: boolean; error: string | null;
}) {
  const [steps, setSteps] = useState(() => initial.steps.map((step, id) => ({ ...step, id })));
  const [selected, setSelected] = useState(initial.current);
  const current = steps.findIndex(s => s.id === selected);
  const last = steps.length - 1;
  const invalidOrder = steps.some((s, i) => s.on && steps.slice(0, i).some(prev => prev.on && prev.on > s.on!));
  const duplicate = new Set(steps.map(s => s.name.trim()).filter(Boolean)).size !== steps.filter(s => s.name.trim()).length;
  const change = (i: number, patch: Partial<Stage>) => setSteps(steps.map((s,j) => i === j ? { ...s, ...patch } : s));
  function move(i: number, to: number) {
    const next = [...steps];
    next.splice(to, 0, ...next.splice(i, 1));
    setSteps(next);
  }
  function add() {
    const id = Math.max(...steps.map(s => s.id)) + 1;
    setSteps([...steps.slice(0, last), { name: "", on: null, id }, steps[last]]);
    requestAnimationFrame(() => document.getElementById("stage-name-" + id)?.focus());
  }
  return <>
    <DialogTitle>编辑项目阶段</DialogTitle>
    <DialogDescription className="break-all">为「{title}」排好起点和终点。选中圆点标记现在的位置，日期填计划到达这一步的日子，可以留空。</DialogDescription>
    <form className="grid gap-4" onSubmit={e => {
      e.preventDefault();
      if (invalidOrder || duplicate || current < 0) return;
      save({ current, steps: steps.map(({name, on}) => ({ name: name.trim(), on })) });
    }}>
      <fieldset className="grid min-w-0 gap-2" disabled={busy}>
        <legend className="sr-only">选择当前阶段</legend>
        {steps.map(({ id, name, on }, i) => {
          const endpoint = i === 0 || i === last;
          return <div key={id} className={cn("min-w-0 rounded-xl border px-3 py-2", i === current && "border-primary/40 bg-primary/5")}>
            <div className="mb-1.5 flex h-7 items-center justify-between gap-1">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <input type="radio" className="size-4 accent-primary" name="current" checked={i === current}
                  aria-label={"设第 " + (i + 1) + " 站为当前位置"} onChange={() => setSelected(id)} />
                {i === 0 ? "起点" : i === last ? "终点" : "第 " + (i + 1) + " 站"}
                {i === current && <span className="text-xs text-primary">当前</span>}
              </label>
              {!endpoint && <div className="flex">
                <Button type="button" size="icon-xs" variant="ghost" disabled={i <= 1} aria-label={"上移第 " + (i + 1) + " 站"}
                  onClick={() => move(i, i - 1)}><ArrowUp /></Button>
                <Button type="button" size="icon-xs" variant="ghost" disabled={i >= last - 1} aria-label={"下移第 " + (i + 1) + " 站"}
                  onClick={() => move(i, i + 1)}><ArrowDown /></Button>
                <Button type="button" size="icon-xs" variant="ghost" aria-label={"移除第 " + (i + 1) + " 站"}
                  onClick={() => { if (id === selected) setSelected(steps[i - 1].id); setSteps(steps.filter(s => s.id !== id)); }}><X /></Button>
              </div>}
            </div>
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <Input className="bg-card" id={"stage-name-" + id} aria-label={"第 " + (i + 1) + " 站名称"} value={name} required
                placeholder="阶段名称" maxLength={100} onChange={e => change(i, { name: e.target.value })} />
              <Input className="bg-card" type="date" aria-label={"第 " + (i + 1) + " 站日期"} max="9999-12-31"
                value={on ?? ""} onChange={e => change(i, { on: e.target.value || null })} />
            </div>
          </div>;
        })}
      </fieldset>
      <ErrorNote error={invalidOrder ? "日期要按阶段先后排列，请核对前后两站。" : duplicate ? "请给每个阶段取不同的名称。" : error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="outline" onClick={add} disabled={busy || steps.length >= 12}><Plus />添加阶段</Button>
        <Button disabled={busy || invalidOrder || duplicate || steps.some(s => !s.name.trim())}>保存阶段</Button>
      </div>
    </form>
  </>;
}
