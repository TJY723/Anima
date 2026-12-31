import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, ApiError } from "../api";
import { ErrorNote, useAction } from "../bits";
import {
  growthDay, growthRuleText, growthUndo, toggleGrowth, withGrowth,
  type GrowthBond, type GrowthPatch, type GrowthResult, type GrowthSource,
} from "../lib/bond";
import { useApp } from "../store";

type Edit = { source: GrowthSource; key: string; kind: string; revision: number };
type Props = { id: string; bond: GrowthBond; saved: (next: GrowthBond) => void; refresh: () => Promise<void> };

/* Only the owner sees the dated references. Corrections apply to the actual moment even on older pages. */
export function GrowthPanel({ id, bond, saved, refresh }: Props) {
  const { overview, reload } = useApp();
  const act = useAction();
  const [edit, setEdit] = useState<Edit>();
  const [undo, setUndo] = useState<ReturnType<typeof growthUndo>>();
  const writing = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const { relationship_revision: revision, growth_choices: choices, growth_locked: locked, growth, paused } = bond;
  const label = locked ? "心情已锁定" : paused ? "已暂停学习" : growth.length ? growth.map(g => g.label).join("、") : "还在慢慢了解";
  const changed = edit && (edit.revision !== revision || !growth.some(g => g.key === edit.key && g.sources.some(s => s.id === edit.source.id)));

  async function save(body: GrowthPatch | null, done: string, previous?: GrowthSource) {
    if (!body || writing.current) return;
    writing.current = true;
    try {
      await act.run(async () => {
        let result: GrowthResult;
        try {
          result = await api.patch<GrowthResult>("/people/" + overview.owner_id + "/relationships/" + id, body);
        } catch (e) {
          if (e instanceof ApiError && (e.status === 409 || e.status === 404)) await refresh();
          throw e;
        }
        if (!alive.current) return;
        saved(withGrowth(bond, result));
        setEdit(undefined);
        setUndo(previous ? growthUndo(result.revision, previous) : undefined);
        toast(done);
        // A correction can also change the feeling, the stage, and the earlier records.
        await Promise.all([reload(), refresh()]);
      });
    } finally {
      writing.current = false;
    }
  }

  return <details className="growth">
    <summary><span>相处中的变化</span><small>{label}</small></summary>
    <div className="growth-intro">
      <p>{locked ? "在「个性」里解除心情锁定后，才会从新的对话中学习。"
        : paused ? "暂停期间不采用这些习惯，也不会补学这段时间的对话。已授权的应用仍能保存消息。"
        : "每次回应最多用一条习惯。停用会保留原话，纠正会更新心情和相处记录。"}</p>
      <Button type="button" size="sm" variant="outline" disabled={act.busy}
        onClick={() => void save({ revision, paused: !paused }, paused ? "从下一次私聊继续学习" : "已暂停从私聊学习")}>
        {paused ? "继续学习" : "暂停学习"}
      </Button>
    </div>
    {!edit && <ErrorNote error={act.error}/>}
    {undo && undo.revision === revision && <p role="status" className="growth-undo">这次的解读已更新。
      <button className="text-link" type="button" disabled={act.busy} onClick={() => void save(undo, "已恢复之前的解读")}>撤销纠正</button>
    </p>}
    {!locked && !paused && <>
      {growth.map(g => <article key={g.key} className="growth-trait">
        <header><h3>{g.label}{g.muted && <small>已停用</small>}</h3>
          <button type="button" className="text-link" disabled={act.busy}
            aria-label={(g.muted ? "重新采用" : "停用") + "「" + g.label + "」"}
            onClick={() => void save(toggleGrowth(bond, g.key), g.muted ? "已重新采用这条习惯" : "已停用这条习惯")}>
            {g.muted ? "重新采用" : "停用这条"}
          </button>
        </header>
        <p>{g.how}</p>
        <details className="growth-sources">
          <summary>查看依据 · {g.days} 天</summary>
          <p>{g.why}</p>
          <ul>{g.sources.map(source => <li key={source.id}>
            <a className="text-link" href={"#/timeline/" + encodeURIComponent(source.session_id) + "/" + encodeURIComponent(source.id)}
              aria-label={"查看 " + growthDay(source.at) + " 的原话"}><time dateTime={source.at}>{growthDay(source.at)}</time> · 原话</a>
            <button type="button" className="text-link" disabled={act.busy}
              aria-label={"纠正 " + growthDay(source.at) + " 的解读"}
              onClick={() => { act.setError(null); setEdit({ source, key: g.key, kind: g.key, revision }); }}>纠正</button>
          </li>)}</ul>
        </details>
      </article>)}
      <p className="growth-rules">{!growth.length && "等到有足够的依据，变化会出现在这里。"}{growthRuleText(bond.growth_rules)}</p>
    </>}
    {edit && <Dialog open onOpenChange={open => { if (!open && !act.busy) { setEdit(undefined); act.setError(null); } }}>
      <DialogContent className="growth-edit max-h-[90dvh] overflow-y-auto bg-card">
        <DialogTitle>纠正这次的解读</DialogTitle>
        <DialogDescription>{growthDay(edit.source.at)}，这次记录的标签是「{choices[edit.key]}」。忽略感受后，原话仍会保留。</DialogDescription>
        {changed ? <p role="alert">相处记录有变化，请关闭后重新查看这条依据。</p> : <>
          <Select disabled={act.busy} value={edit.kind} onValueChange={kind => setEdit({ ...edit, kind })}>
            <SelectTrigger className="w-full" aria-label="这句话更像什么"><SelectValue/></SelectTrigger>
            <SelectContent>{Object.entries(choices).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
          </Select>
          <footer>
            <Button variant="outline" disabled={act.busy} onClick={() => void save({ revision, reading: { id: edit.source.id, kind: "ignore" } }, "已忽略这次感受", edit.source)}>忽略这次感受</Button>
            <Button disabled={act.busy || edit.kind === edit.key} onClick={() => void save({ revision, reading: { id: edit.source.id, kind: edit.kind } }, "已更新解读", edit.source)}>保存纠正</Button>
          </footer>
        </>}
        <ErrorNote error={act.error}/>
      </DialogContent>
    </Dialog>}
  </details>;
}
