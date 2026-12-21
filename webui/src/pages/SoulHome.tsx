import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Feather, History, MessagesSquare, PencilLine, Waves } from "lucide-react";
import { Input } from "@/components/ui/input";
import { fmtRel, fmtTime } from "../labels";
import { arcPoints, cardText, dispositions, pendingText, type Feelings } from "../lib/feelings";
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

function Trajectory({ state, journal }: { state: Feelings; journal: () => void }) {
  const points = arcPoints(state);
  const [time, setTime] = useState<string | null>(null);
  const selected = points.slice(0, -1).find(p => p.at === time);
  const source = selected && state.timeline.find(m => !m.ignored && !m.calibrated &&
    m.at === time && m.mood === selected.mood);
  const open = state.enabled && !state.locked;
  return <div className="soul-track">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>心境变化</strong>
      <button onClick={journal}><History/>相处记录与修正<ArrowUpRight/></button>
    </div>
    {open && points.length > 1 ? <ol aria-label="最近的心境变化">
      {points.map((point, index) => {
        const now = index === points.length - 1;
        return <li key={index} aria-current={now ? "step" : undefined}>
          <i/>{now ? <strong>{point.mood}</strong> : <button type="button" className="past-mood"
            aria-label={"回看" + point.mood} aria-pressed={time === point.at}
            onClick={() => setTime(time === point.at ? null : point.at)}>{point.mood}</button>}
          {now ? <span>此刻</span> : point.at && <time dateTime={point.at} title={fmtTime(point.at)}>{fmtRel(point.at)}</time>}
        </li>;
      })}
    </ol> : <p>{!open ? cardText(state).body : state.last_at ? "最近一次变化在" + fmtTime(state.last_at) + "，感受会慢慢缓和。" :
      "有了新的相处经历，就能在这里看到心境的变化。"}</p>}
    {selected && <div className="soul-history-line">
      <span>{selected.at && fmtTime(selected.at)} · {selected.mood}</span>
      {source ? <span>{source.origin === "model" && !source.correction ? "当时的推测 · " : ""}{source.reason}</span>
        : <button type="button" onClick={journal}>到相处记录中回看 →</button>}
    </div>}
  </div>;
}

function Decision({ data, path }: { data: Relationship; path: string }) {
  const [question, ask] = useState(examples[0]);
  const result = useResponsePreview(data, path, question, data.feelings.setting);
  const reply = result?.value;
  return <article className="soul-choice">
    <h2><MessagesSquare/>如果你现在说<small>本地预览 · 不写入</small></h2>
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
  const state = cardText(f);
  const attitude = data.manual.attitude ?? data.automatic.attitude;
  const impression = data.manual.impression ?? data.automatic.impression;
  const bonding = f.warmth >= .68 ? "亲近" : f.warmth >= .5 ? "自然" : "保持分寸";
  const trust = f.trust >= .64 ? "愿意协作" : f.trust >= .5 ? "稳步了解" : "谨慎了解";
  const summary = !live || f.inferred ? state.title :
    f.current && f.pending?.cause !== f.current ? state.title : f.reason.replaceAll("对方", "你") || state.title;
  const status = data.paused ? "学习已暂停" : !live || f.inferred ? state.status : !f.current && f.last_at ? "已缓和" : "";
  const insight = data.insights.find(i => !i.excluded && (i.active || i.retention === "past"));
  return <div className="soul-home" style={{ "--soul-hue": tone, "--glow": .09 + f.strength * .14 } as CSSProperties}>
    <div className="soul-moment">
      <div className="soul-now">
        <div className="soul-now-text">
          <div className="soul-kicker"><span>此刻心境</span> · {dispositions[f.disposition]}{status && " · " + status}</div>
          <h1>{soul}<em>{!f.enabled ? "心境已关闭" : f.locked ? "心境已锁定" : f.mood}</em></h1>
          <p>{summary}</p>
          <div className="soul-stance">
            {live && f.pending && <b>{pendingText(f.pending)}</b>}
            <span>{attitude || (data.manual.attitude === "" ? "已隐藏相处态度" : state.body)}</span>
          </div>
          <div className="soul-links">
            <button onClick={edit} disabled={busy}><PencilLine/>印象与态度</button>
            <button onClick={speak} disabled={busy}><Waves/>说话方式</button>
            {chat && <button onClick={chat}>去试聊<ArrowUpRight/></button>}
          </div>
        </div>
        <Aura state={f}/>
      </div>
      <Trajectory state={f} journal={journal}/>
    </div>
    <div className="soul-columns">
      <Decision path={path} data={data}/>
      <article className="soul-bond">
        <h2><Feather/>我们之间<button onClick={inspect}>查看依据<ArrowUpRight/></button></h2>
        <div className="soul-bonding">{live && data.messages ? "亲近感 · " + bonding + "　信任 · " + trust + "　" : ""}已观察 {data.messages} 条私聊</div>
        <p>{impression || (data.manual.impression === "" ? "已隐藏印象" : "还在慢慢了解你，聊过几次再下判断。")}</p>
        <div className="soul-retention">
          <strong>最近的理解</strong>
          {insight && <span>{retentionText[insight.retention]} · {insight.category}</span>}
        </div>
        <p>{insight ? (insight.category === "用语" ? "「" + insight.term + "」" : "") + insight.meaning :
          "日常私聊中，你在意的事和习惯用的说法会留在这个灵魂里。"}</p>
        {insight?.retention === "temporary" && <p className="soul-note">只参考一天。等不同时候再次表达，或由你确认，再当作长期偏好。</p>}
        {insight?.retention === "past" && <p className="soul-note">这次反应已不再作为偏好带入对话。</p>}
        {children}
      </article>
    </div>
  </div>;
}
