import { useEffect, useState } from "react";
import { ChevronRight, Lightbulb } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../api";
import { ErrorNote, useAction } from "../bits";
import type { ModelNote } from "../lib/manner";
import "./speaking.css";

/* What the owner asks of one model, whoever speaks through it. */
export function ModelNotes({ models, changed }: { models: ModelNote[]; changed: (next: ModelNote[]) => void }) {
  if (!models.length) return <p className="empty-line">还没有设置模型。<a className="text-link" href="#/settings">去设置<ChevronRight/></a></p>;
  const [first, ...rest] = models;
  return <>
    <Note key={first.model} entry={first} changed={changed}/>
    {rest.length > 0 && <details className="more"><summary>其他模型 · {rest.length}</summary>
      {rest.map(m => <Note key={m.model} entry={m} changed={changed}/>)}</details>}
  </>;
}

function Note({ entry, changed }: { entry: ModelNote; changed: (next: ModelNote[]) => void }) {
  const act = useAction();
  const [text, write] = useState(entry.note);
  useEffect(() => write(entry.note), [entry.note]);
  const save = async () => {
    const next = await act.run(() => api.put<ModelNote[]>("/manner/models", { model: entry.model, note: text.trim() }));
    if (next) { changed(next); toast(text.trim() ? "以后会这样叮嘱 " + entry.model : "已清空给 " + entry.model + " 的话"); }
  };
  return <form className="model-note" onSubmit={e => { e.preventDefault(); void save(); }}>
    <label><strong>{entry.model}</strong><small>{entry.speaks ? "现在由它说话" : entry.provider || "现在没有使用"}</small>
      <Textarea aria-label={"给 " + entry.model + " 的话"} rows={3} maxLength={600} value={text} placeholder="例如，少用比喻，不要每次都提问" onChange={e => write(e.target.value)}/></label>
    <div>
      {entry.starter && !text.includes(entry.starter) && <button type="button" className="text-link" title={entry.starter}
        onClick={() => write(t => (t.trim() ? t.trim() + "\n" : "") + entry.starter)}><Lightbulb/>填入常见毛病</button>}
      {text.trim() !== entry.note && <Button size="sm" disabled={act.busy}>保存</Button>}
    </div>
    <ErrorNote error={act.error}/>
  </form>;
}
