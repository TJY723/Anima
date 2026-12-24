import { useState, type ReactNode } from "react";
import { Check, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { ModelPreset } from "../api";
import { SHOWN_FIRST, needsKey, ofPreset, type ModelDraft } from "../lib/models";
import "./model-connect.css";

const field = (label: string, input: ReactNode, hint?: ReactNode) =>
  <label className="model-field"><span>{label}</span>{input}{hint && <small>{hint}</small>}</label>;

/* Pick a service, get a key, paste it. Whoever shows this owns the draft and the buttons, so a half
   filled form survives a change of tabs and a key never leaves the page's memory. */
export function ModelConnect({ presets, draft, onChange, busy, onEnter }: {
  presets: ModelPreset[]; draft: ModelDraft; onChange: (draft: ModelDraft) => void; busy?: boolean; onEnter: () => void;
}) {
  const [all, setAll] = useState(false);
  const chosen = presets.find(p => p.id === draft.preset);
  const listed = all || presets.findIndex(p => p.id === draft.preset) >= SHOWN_FIRST ? presets : presets.slice(0, SHOWN_FIRST);
  const set = (change: Partial<ModelDraft>) => onChange({ ...draft, ...change });
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } };
  return <div className="model-connect">
    <div className="model-cards" role="group" aria-label="模型服务">
      {listed.map(p => <button key={p.id} type="button" disabled={busy} aria-pressed={p.id === draft.preset} onClick={() => onChange(ofPreset(p))}>
        <strong>{p.name}{p.id === draft.preset && <Check aria-hidden="true"/>}</strong><span>{p.note}</span>
      </button>)}
    </div>
    <div className="model-more">
      {listed.length < presets.length && <button type="button" onClick={() => setAll(true)}>更多服务</button>}
      <button type="button" aria-pressed={draft.preset === "custom"} disabled={busy}
        onClick={() => onChange({ preset: "custom", name: "我的模型", kind: "openai_compatible", base_url: "", api_key: "", model: "" })}>填自己的地址</button>
    </div>
    {draft.preset === "custom" && <div className="model-pair">
      {field("名称", <Input value={draft.name} disabled={busy} onChange={e => set({ name: e.target.value })}/>)}
      {field("服务地址", <Input value={draft.base_url} disabled={busy} inputMode="url" placeholder="https://…/v1"
        onChange={e => set({ base_url: e.target.value })}/>, "支持 OpenAI 兼容的接口")}
    </div>}
    {draft.preset && <>
      {chosen?.key_url && <p className="model-how">
        <a href={chosen.key_url} target="_blank" rel="noreferrer">打开密钥页面<ExternalLink aria-hidden="true"/></a>
        登录后新建一个密钥，复制下来贴到这里。
      </p>}
      {draft.kind === "ollama" && <p className="model-how">
        先安装并打开 <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama<ExternalLink aria-hidden="true"/></a>
        还没有模型的话，在终端运行 <code>ollama pull {draft.model || "qwen2.5:7b"}</code>
      </p>}
      {chosen?.id === "lmstudio" && <p className="model-how">先在 LM Studio 里载入一个模型，并打开它的本地服务。</p>}
      {(needsKey(draft) || draft.preset === "custom") && field(draft.preset === "custom" ? "密钥（没有就留空）" : "密钥",
        <Input type="password" autoComplete="off" value={draft.api_key} disabled={busy} onKeyDown={enter}
          onChange={e => set({ api_key: e.target.value })}/>)}
      <details className="model-name" open={draft.preset === "custom" || undefined}>
        <summary>模型{draft.model ? "：" + draft.model : "名称"}</summary>
        {field("模型名称", <Input value={draft.model} disabled={busy} onKeyDown={enter} onChange={e => set({ model: e.target.value })}/>,
          draft.preset === "custom" ? "留空时会从这家服务的列表里选一个。" : "不确定就不用改。这个名字用不了时，会换成你的密钥能用的一个。")}
      </details>
    </>}
  </div>;
}

