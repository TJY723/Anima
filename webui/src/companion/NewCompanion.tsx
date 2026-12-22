import { useState } from "react";
import { Check, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type Persona } from "../api";
import { ErrorNote, Page, useAction } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { useApp } from "../store";
import { useSoulFile } from "./useCompanion";
import "./companion.css";

const fields = [
  ["description", "TA 是谁", "身份、外貌、和你的关系"],
  ["personality", "性格", "例如，温柔但有主见"],
  ["speaking_style", "说话方式", "例如，句子短，偶尔开玩笑"],
  ["background", "背景", "住在哪里，经历过什么"],
  ["first_mes", "开场白", "第一次见面会说的话"],
] as const;

export default function NewCompanion() {
  const { moduleSpecs, reload, go } = useApp();
  const [name, setName] = useState("");
  const [preset, setPreset] = useState("full_soul");
  const [persona, setPersona] = useState<Persona>({});
  const [share, setShare] = useState(false);
  const act = useAction();
  const file = useSoulFile();
  const plan = moduleSpecs.presets.find(p => p.id === preset);
  const character = plan?.soul_type === "character";

  async function create() {
    const clean = name.trim();
    const about = Object.fromEntries(Object.entries(persona).filter(([, v]) => String(v).trim()));
    const id = await act.run(async () => {
      const { id } = character
        ? await api.post<{ id: string }>("/characters", { name: clean, persona: about, share_global: share })
        : await api.post<{ id: string }>("/agents", {
          name: clean, platform: "manual", category: preset === "app_backend" ? "app" : "agent",
          description: String(about.description ?? ""), share_global: share,
        });
      await api.patch("/souls/" + id + "/modules", { preset });
      return id;
    });
    if (!id) return;
    await reload();
    toast(`「${clean}」来了`);
    go("me/" + id);
  }

  return <Page title="新建伙伴" desc="取个名字就能开始。其他的以后都能改。"
    actions={<Button variant="outline" disabled={file.busy} onClick={file.pick}><Upload/>从 .anima 文件导入</Button>}>
    {file.field}
    <ErrorNote error={file.error ?? act.error}/>
    <form className="new-companion" onSubmit={e => { e.preventDefault(); void create(); }}>
      <div className="new-name">
        <SoulAvatar name={name.trim() || "Anima"} size={64}/>
        <Input autoFocus required maxLength={100} aria-label="名字" value={name} onChange={e => setName(e.target.value)} placeholder="给 TA 取个名字"/>
      </div>
      <h2>想让 TA 怎样陪你</h2>
      <div className="choices plans" role="group" aria-label="使用方案">
        {moduleSpecs.presets.map(p => <button type="button" key={p.id} aria-pressed={preset === p.id} onClick={() => setPreset(p.id)}>
          <strong>{p.label}{preset === p.id && <Check/>}</strong><span>{p.tagline}</span>
        </button>)}
      </div>
      <details className="more">
        <summary>现在就写设定（可选）</summary>
        <div className="grid gap-4 pt-3">
          {fields.filter(([key]) => character || key === "description").map(([key, label, hint]) => <label key={key} className="field">{label}
            <Textarea rows={2} value={String(persona[key] ?? "")} placeholder={hint} onChange={e => setPersona({ ...persona, [key]: e.target.value })}/>
          </label>)}
        </div>
      </details>
      <label className="switch-line"><span>可读「关于我」<small>让 TA 一开始就知道你写下的基本情况。随时可以收回。</small></span>
        <Switch checked={share} onCheckedChange={setShare}/>
      </label>
      <Button size="lg" className="justify-self-start" disabled={act.busy || !name.trim()}>{act.busy ? "正在创建…" : "创建伙伴"}</Button>
    </form>
  </Page>;
}
