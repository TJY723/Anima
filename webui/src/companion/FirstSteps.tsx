import { useState } from "react";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import type { SoulProfile } from "../api";
import { profileParts } from "../lib/soulHome";
import type { HomeState } from "./useHome";

const STEPS = [
  { key: "model", title: "接上对话模型", line: "有了它，TA 才能开口", to: () => "settings" },
  { key: "chat", title: "说上第一句", line: "随便聊点什么都行", to: (id: string) => "workbench/" + id + "/playground" },
  { key: "voice", title: "定下说话方式", line: "语气、口头禅，不想听的话", to: (id: string) => "workbench/" + id + "/voice" },
  { key: "date", title: "记一个日子", line: "生日、约定，到时 TA 会想起", to: undefined },
  { key: "place", title: "带 TA 去别的地方", line: "QQ、Codex、Claude 都行", to: () => "vessels" },
] as const;

const KEY = "anima.steps.";
const hidden = (id: string) => { try { return localStorage.getItem(KEY + id) === "off"; } catch { return false; } };

/* What is still new with this companion: one line with the next step, and the whole list on request.
   Done steps tick themselves, and the line leaves once all are done. */
export function FirstSteps({ soul, at }: { soul: SoulProfile; at: HomeState }) {
  const [off, turn] = useState(() => hidden(soul.id));
  const [whole, showWhole] = useState(false);
  const done = at.home?.steps;
  if (!done || off) return null;
  const steps = STEPS.filter(s => s.key !== "voice" || !profileParts(soul.modules).simple);
  if (steps.every(s => done[s.key])) return null;
  const count = steps.filter(s => done[s.key]).length;
  const next = steps.find(s => !done[s.key]);
  const hide = () => { try { localStorage.setItem(KEY + soul.id, "off"); } catch { /* It comes back next time. */ } turn(true); };
  return <section className="first-steps" aria-label="刚认识，先做这几件">
    <header>
      <h2>刚认识</h2>
      <span className="first-dots" role="img" aria-label={steps.length + " 件里做好了 " + count + " 件"}>{steps.map(s => <i key={s.key} data-done={done[s.key] || undefined}/>)}</span>
      {next && <p>下一步，{next.to ? <a className="text-link" href={"#/" + next.to(soul.id)}>{next.title}<ChevronRight/></a>
        : <button type="button" className="text-link" onClick={() => at.keep(true)}>{next.title}<ChevronRight/></button>}<small>{next.line}</small></p>}
      <button type="button" className="text-link first-all" aria-expanded={whole} onClick={() => showWhole(!whole)}>{whole ? "收起" : "看全部"}<ChevronDown/></button>
      <button type="button" className="quiet-icon" aria-label="不再显示" title="不再显示" onClick={hide}><X/></button>
    </header>
    {whole && <ol>{steps.map((s, i) => {
      const body = <><i aria-hidden="true">{done[s.key] ? <Check/> : i + 1}</i><span><strong>{s.title}</strong><small>{done[s.key] ? "做好了" : s.line}</small></span></>;
      return <li key={s.key} data-done={done[s.key] || undefined} data-next={s === next || undefined}>
        {done[s.key] ? <div>{body}</div> : s.to ? <a href={"#/" + s.to(soul.id)}>{body}</a> : <button type="button" onClick={() => at.keep(true)}>{body}</button>}</li>;
    })}</ol>}
  </section>;
}
