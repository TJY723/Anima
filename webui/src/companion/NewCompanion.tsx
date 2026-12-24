import { useState } from "react";
import { BriefcaseBusiness, Check, HeartHandshake, IdCard, Lightbulb, NotebookPen, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type Persona } from "../api";
import { Block, ErrorNote, Page, useAction } from "../bits";
import { useCardImport } from "../components/CardImport";
import { LookPicker } from "../components/LookPicker";
import { SoulAvatar } from "../components/SoulAvatar";
import { hangPortrait } from "../lib/avatar";
import { lookOf, type Appearance } from "../lib/look";
import { KINDS, startingPersona } from "../lib/newcomer";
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
const icons = { warm: HeartHandshake, mind: Lightbulb, notes: NotebookPen, pro: BriefcaseBusiness };

export default function NewCompanion() {
  const { moduleSpecs, overview, reload, go } = useApp();
  const [name, setName] = useState("");
  const [choice, choose] = useState("warm");
  const [temper, setTemper] = useState<string>();
  const [call, setCall] = useState("");
  const [persona, setPersona] = useState<Persona>({});
  const [look, setLook] = useState<Partial<Appearance>>({});
  const [portrait, setPortrait] = useState<Blob>();
  const [share, setShare] = useState(false);
  const act = useAction();
  const file = useSoulFile();
  const card = useCardImport();
  const kind = KINDS.find(k => k.key === choice);
  // The rest of the presets are for story writers and developers. They are named by the server.
  const others = moduleSpecs.presets.filter(p => !KINDS.some(k => k.preset === p.id));
  const preset = kind?.preset ?? choice;
  const character = moduleSpecs.presets.find(p => p.id === preset)?.soul_type === "character";
  const start = kind?.tempers.find(t => t.label === temper);
  const shown = name.trim() || "Anima";
  const select = (key: string) => { choose(key); setTemper(undefined); };

  async function create() {
    const clean = name.trim();
    const about = startingPersona(start, persona);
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
    // The companion exists from here on. Finishing touches must not end in a second one.
    const extras = await Promise.allSettled([
      ...(Object.values(look).some(Boolean) ? [api.patch("/souls/" + id, { appearance: look })] : []),
      ...(portrait ? [hangPortrait(id, portrait)] : []),
      ...(call.trim() ? [api.put("/people/" + overview.owner_id + "/addresses/" + id, { dm: call.trim(), group: "", public: "" })] : []),
    ]);
    await reload();
    toast(extras.some(r => r.status === "rejected") ? `「${clean}」来了，但称呼或外观没有保存，可以在设置里再填一次` : `「${clean}」来了`);
    go("me/" + id);
  }

  return <Page title="新建伙伴" desc="取个名字就能开始，其他的以后都能改。"
    actions={<Button variant="outline" size="sm" disabled={card.busy} onClick={card.pick}><IdCard/>从酒馆角色卡带一个来</Button>}>
    {card.ui}<ErrorNote error={card.error}/>
    <form className="split new-companion" onSubmit={e => { e.preventDefault(); void create(); }}>
      <div>
      <div className="new-name" data-tone={lookOf({ name: shown, appearance: look }).tone}>
        <SoulAvatar name={shown} look={lookOf({ name: shown, appearance: look })} size={64}/>
        <Input autoFocus required maxLength={100} aria-label="名字" value={name} onChange={e => setName(e.target.value)} placeholder="给 TA 取个名字"/>
      </div>
      <h2>想让 TA 怎样陪你</h2>
      <div className="choices pairs" role="group" aria-label="使用方案">
        {KINDS.map(k => {
          const Icon = icons[k.key as keyof typeof icons];
          return <button type="button" key={k.key} aria-pressed={choice === k.key} onClick={() => select(k.key)}>
            <strong><Icon/>{k.title}{choice === k.key && <Check/>}</strong><span>{k.line}</span>
          </button>;
        })}
      </div>
      {preset === "full_soul" && <p className="part-hint">「情感陪伴」和「思考搭子」都是「{moduleSpecs.presets.find(p => p.id === preset)?.label}」，差别在开局性格，以后可以改。</p>}
      {!!kind?.tempers.length && <>
        <h2>开局性格</h2>
        <div className="chips tempers" role="group" aria-label="开局性格">
          {kind.tempers.map(t => <button type="button" key={t.label} aria-pressed={temper === t.label}
            onClick={() => setTemper(temper === t.label ? undefined : t.label)}>{t.label}</button>)}
        </div>
        {start && <p className="part-hint temper-line">{start.personality}。{start.speaking_style}。</p>}
      </>}
      <label className="field new-call">TA 怎么称呼你
        <Input maxLength={40} value={call} onChange={e => setCall(e.target.value)} placeholder="例如，阿禾。留空也没关系"/>
      </label>
      <details className="more">
        <summary>自己写设定</summary>
        <div className="new-more">
          {fields.filter(([key]) => character || key === "description").map(([key, label, hint]) => <label key={key} className="field">{label}
            <Textarea rows={2} value={String(persona[key] ?? "")} onChange={e => setPersona({ ...persona, [key]: e.target.value })}
              placeholder={(start && key in start ? start[key as keyof typeof start] : "") || hint}/>
          </label>)}
        </div>
      </details>
      <details className="more" open={!kind || undefined}>
        <summary>创作、开发和导入</summary>
        <div className="new-more">
          <div className="choices pairs" role="group" aria-label="其他方案">
            {others.map(p => <button type="button" key={p.id} aria-pressed={choice === p.id} onClick={() => select(p.id)}>
              <strong>{p.label}{choice === p.id && <Check/>}</strong><span>{p.tagline}</span>
            </button>)}
          </div>
          <div className="new-import">{file.field}
            <Button type="button" variant="outline" size="sm" disabled={file.busy} onClick={file.pick}><Upload/>从 .anima 文件导入</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => go("import")}>导入酒馆聊天记录</Button>
          </div>
          <ErrorNote error={file.error}/>
        </div>
      </details>
      <label className="switch-line"><span>可读「关于我」<small>让 TA 一开始就知道你写下的基本情况。随时可以收回。</small></span>
        <Switch checked={share} onCheckedChange={setShare}/>
      </label>
      </div>
      <aside><Block title="TA 的样子"><LookPicker name={shown} value={look} onChange={change => setLook(l => ({ ...l, ...change }))}
        onPicture={picture => { setPortrait(picture?.portrait); setLook(l => ({ ...l, avatar: picture?.avatar ?? null })); }}/></Block></aside>
      <footer><ErrorNote error={act.error}/>
      <Button size="lg" disabled={act.busy || !name.trim()}>{act.busy ? "正在创建…" : "创建伙伴"}</Button></footer>
    </form>
  </Page>;
}
