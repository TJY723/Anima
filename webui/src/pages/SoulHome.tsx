import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Feather, HeartHandshake, History, MessagesSquare, PencilLine, Waves } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useApp } from "../store";
import { presentState, visibleInsights } from "../lib/present";
import { dispositions, type Feelings } from "../lib/feelings";
import { useResponsePreview } from "./FeelingJournal";
import type { Relationship } from "./RelationshipPanel";
import "../soul-home.css";

const examples = ["我回来了", "帮我修复登录报错", "先听我说完", "换个角度想想"];
const actions: Record<string, string> = {
  solve_align: "核对目标", solve_resume: "先做可撤回的改动", solve_space: "只做约好的部分",
  solve_examples: "用例子验证", solve_brief: "先说结论", solve_detail: "分步说明",
  solve_small: "减轻负担", solve_compare: "比较方案", solve_pace: "一次一个",
  solve_collaborate: "共同权衡", solve_try: "先试一小步", solve_verify: "验证判断",
  solve_together: "一起验证", listen: "倾听", idea: "尝试新思路", opinion: "独立判断",
  friction: "先听清分歧", miss: "回应落空的期待", apology: "接住道歉", repair: "放下分歧",
  distance: "留出空间", care: "轻声问候", plan: "接续约定", return: "自然接话",
};

export const retentionText = {
  past: "只留在当时", temporary: "暂时参考", reinforced: "多次印证", confirmed: "本人确认", stated: "日常观察",
};

function Aura({ state }: { state: Feelings }) {
  const level = state.enabled && !state.locked ? state.strength : 0;
  return <div className="soul-aura" aria-hidden="true">
    <svg viewBox="0 0 380 238" fill="none" stroke="currentColor" strokeWidth=".85">
      <circle cx="190" cy="119" r="89" opacity=".24"/>
      <circle cx="190" cy="119" r="105" strokeDasharray="1 6" opacity=".5"/>
      <ellipse cx="190" cy="119" rx="169" ry="56" transform="rotate(-18 190 119)" opacity=".36"/>
      <ellipse cx="190" cy="119" rx="150" ry="59" transform="rotate(23 190 119)" opacity=".16"/>
      <g fill="currentColor" stroke="none">
        <circle cx="100" cy="64" r="3"/><circle cx="271" cy="156" r="4"/><circle cx="322" cy="47" r="2.5"/>
        <path d="M73 148q0 10 10 10-10 0-10 10 0-10-10-10 10 0 10-10M251 36q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8"/>
      </g>
    </svg>
    <img className="soul-mark" src="/anima.svg" alt="" style={{ transform: "scale(" + (.93 + level * .11) + ")" }}/>
  </div>;
}

function Decision({ data, path }: { data: Relationship; path: string }) {
  const [question, ask] = useState(examples[0]);
  const result = useResponsePreview(data, path, question, data.feelings.setting);
  const reply = result?.value;
  return <article className="soul-choice">
    <h2><MessagesSquare/>试一句话<small>本地预览 · 不写入</small></h2>
    <Input aria-label="预演一句话" maxLength={500} value={question} onChange={e => ask(e.target.value)}
      placeholder="输入一句你平时会说的话"/>
    <div className="soul-examples">
      {examples.map(line => <button key={line} aria-pressed={line === question} onClick={() => ask(line)}>{line}</button>)}
    </div>
    <div aria-live="polite" className="soul-response">
      {!question.trim() ? "写一句话，看看会怎么回应。" : result?.error ? <p role="alert">{result.error}</p> : !reply ? "正在读取相处记录…" : <>
        <strong>{actions[reply.intent] ?? "回应方向"}{reply.example ? " · 开场示例" : reply.method ? " · 处理示例" : ""}</strong>
        {reply.step && <blockquote>“{reply.step}”</blockquote>}
        {reply.method && <p className="soul-method">{reply.method}</p>}
        {reply.example && <blockquote>“{reply.example}”</blockquote>}
        <p>{reply.why || reply.current || reply.attitude || reply.voice || "没有足够的线索，按眼前的意思回应。"}</p>
        {reply.direction && <details><summary>查看给 AI 的回应建议</summary><p>{reply.direction}</p></details>}
      </>}
    </div>
  </article>;
}

type Props = {
  data: Relationship; path: string; soul: string; busy: boolean; children: ReactNode;
  journal: () => void; edit: () => void; speak: () => void; inspect: () => void; chat?: () => void;
};

export function SoulHome({ data, path, soul, journal, edit, speak, inspect, chat, busy, children }: Props) {
  const f = data.feelings;
  const live = f.enabled && !f.locked;
  const tone = ["joy", "relief", "kept", "warm", "repair"].includes(f.current) ? 252 :
    ["care", "loss", "miss", "friction", "mixed"].includes(f.current) ? 210 : 229;
  const { currentSoul } = useApp();
  const [experiment, setExperiment] = useState(false);
  const profile = currentSoul && path.endsWith("/" + currentSoul.id) ? currentSoul : undefined;
  const goal = profile?.will.enabled ? profile.will.goals.find(g => g.status === "active") : undefined;
  const persona = profile?.modules.persona_facets ? profile.persona : undefined;
  const { summary, concerns, intensity, stance } = presentState(f);
  const impression = data.manual.impression ?? data.automatic.impression;
  const insights = visibleInsights(data.insights);
  const voice = data.voice;
  const speaking = {
    gentle: "说话温和，给你留出思考的时间。", frank: "有自己的判断，愿意直说理由。",
    calm: "话不多，愿意听你慢慢讲。", playful: "语气轻快，合适时会开个小玩笑。",
    balanced: "跟着你的语气和节奏聊。"
  }[f.disposition];
  const initiative = {
    listen: "先听你说完，等你想讨论时再提建议。",
    idea: "有合适的机会，会主动给你一个新思路。",
    opinion: "有不同意见时，会说出自己的理由。",
    auto: "愿意听听你的意思，再决定要不要提建议。"
  }[voice.initiative];
  const attitude = data.manual.attitude ?? (stance || initiative);
  const showBond = f.enabled && (data.messages > 0 || f.locked);
  const closeness = f.warmth >= .68 ? "亲近" : f.warmth >= .5 ? "自在" : "保持分寸";
  const trust = f.trust >= .64 ? "愿意一起拿主意" : f.trust >= .5 ? "愿意听你的判断" : "倾向先核实";
  return <div className="soul-home" style={{ "--soul-hue": tone, "--glow": .09 + f.strength * .14 } as CSSProperties}>
    <div className="soul-moment">
      <div className="soul-now">
        <div className="soul-now-text">
          <div className="soul-kicker">
            <span>此刻心境</span>
            {intensity && " · " + intensity}
            {live && f.inferred && " · 推测"}
            {f.enabled && f.locked && " · 已锁定"}
            {data.paused && " · 学习已暂停"}
          </div>
          <h1>{soul}<em>{f.enabled ? f.mood : "心境已关闭"}</em></h1>
          <p>{summary}</p>
          <div className="soul-links">
            <button onClick={journal}><History/>相处记录与修正</button>
            <button aria-expanded={experiment} onClick={() => setExperiment(!experiment)}>
              <MessagesSquare/>{experiment ? "收起预演" : "试一句话"}
            </button>
            {chat && <button onClick={chat}>去试聊<ArrowUpRight/></button>}
          </div>
        </div>
        <Aura state={f}/>
      </div>
      <dl className="soul-facets">
        <div>
          <dt>对你的态度<button onClick={edit} disabled={busy} aria-label="印象与态度"><PencilLine/></button></dt>
          <dd>{attitude || "已隐藏相处态度。"}</dd>
        </div>
        <div>
          <dt>说话方式<button onClick={speak} disabled={busy} aria-label="说话方式"><Waves/></button></dt>
          <dd><b>{dispositions[f.disposition]}</b>　{voice.tone === "auto" && f.setting === "auto" && persona?.speaking_style
            ? persona.speaking_style : speaking}</dd>
          {voice.phrases.length > 0 && <dd className="soul-note">口头禅　{voice.phrases.join("、")}</dd>}
          {voice.avoid.length > 0 && <dd className="soul-note">避开　{voice.avoid.join("、")}</dd>}
        </div>
        <div>
          <dt>放在心上的事</dt>
          {concerns.map(line => <dd key={line}>{line}</dd>)}
          {goal && <dd><b>{{goal: "当前目标", intention: "主动习惯", preference: "自身偏好"}[goal.kind]}</b>　{goal.title}</dd>}
          {!concerns.length && !goal && <dd className="soul-quiet">{live ? "眼下没有悬着的事。" : "当前不推断挂念的事。"}</dd>}
        </div>
      </dl>
    </div>
    {experiment && <Decision path={path} data={data}/>}
    <div className="soul-columns">
      <article className="soul-bond">
        <h2><HeartHandshake/>我们之间<button onClick={inspect}>查看依据<ArrowUpRight/></button></h2>
        {showBond && <dl className="soul-distance">
          <div><dt>亲近感</dt><dd>{closeness}</dd></div>
          <div><dt>信任</dt><dd>{trust}</dd></div>
        </dl>}
        <div className="soul-impression"><strong>对你的印象</strong>
          <button onClick={edit} disabled={busy}>修正印象<PencilLine/></button>
        </div>
        <p>{impression || (data.manual.impression === "" ? "已隐藏印象。" : "还没有足够的线索来描述你。")}</p>
      </article>
      <article className="soul-insights">
        <h2><Feather/>现在懂你的地方</h2>
        {insights.map(i => <div className="soul-insight" key={i.id}>
          <span>{i.category}</span>
          <p>{i.category === "用语" && <b>「{i.term}」{i.situation && "（" + i.situation + "）"}</b>}
            {i.tentative && "可能是指"}{i.meaning}
            {i.retention !== "stated" && <small>{retentionText[i.retention]}</small>}
          </p>
        </div>)}
        {!insights.length && <p className="soul-quiet">目前还没有可以确认的偏好或特别的说法。</p>}
        {children}
      </article>
    </div>
  </div>;
}
