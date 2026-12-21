import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Compass, Feather, HeartHandshake, History, MessagesSquare, Pause, PencilLine, Play, Waves } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useApp } from "../store";
import { presentState, visibleInsights } from "../lib/present";
import { SoulFlame } from "./SoulFlame";
import { auraFor } from "../lib/aura";
import { dispositions } from "../lib/feelings";
import { useResponsePreview } from "./FeelingJournal";
import type { Relationship } from "./RelationshipPanel";
import "../soul-home.css";
import "../soul-flame.css";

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
  const aura = auraFor(f);
  const [still, setStill] = useState(false);
  const { currentSoul } = useApp();
  const [experiment, setExperiment] = useState(false);
  const profile = currentSoul && path.endsWith("/" + currentSoul.id) ? currentSoul : undefined;
  const goal = profile?.will.enabled ? profile.will.goals.find(g => g.status === "active") : undefined;
  const persona = profile?.modules.persona_facets ? profile.persona : undefined;
  const { lead, others, summary, intensity } = presentState(f);
  const impression = data.manual.impression ?? data.automatic.impression;
  const insights = visibleInsights(data.insights, "用语");
  const voice = data.voice;
  const speaking = {
    gentle: "说话温和，给你留出思考的时间。", frank: "有自己的判断，愿意直说理由。",
    calm: "话不多，愿意听你慢慢讲。", playful: "语气轻快，合适时会开个小玩笑。",
    balanced: "跟着你的语气和节奏聊。"
  }[f.disposition];
  const attitude = data.manual.attitude ?? data.automatic.attitude;
  const showBond = f.enabled && (data.messages > 0 || f.locked);
  const closeness = f.warmth >= .68 ? "亲近" : f.warmth >= .5 ? "自在" : "保持分寸";
  const trust = f.trust >= .64 ? "愿意一起拿主意" : f.trust >= .5 ? "愿意听你的判断" : "倾向先核实";
  const colors = {
    "--soul-hue": aura.hue, "--strength": aura.level, "--height": aura.height, "--cycle": aura.seconds + "s",
  } as CSSProperties;
  return <div className="soul-home" style={colors}>
    <div className="soul-moment">
      <div className="soul-now" data-form={aura.form} data-motion={!aura.moving ? "static" : still ? "paused" : "live"}>
        <SoulFlame aura={aura}/>
        <div className="soul-now-text">
          <div className="soul-kicker">
            <span>{soul} · 此刻心境</span>
            {intensity && <span className="soul-strength">
              <i aria-hidden="true">{[1,2,3].map(i => <i key={i} data-lit={i <= aura.bars}/>)}</i>{intensity}
            </span>}
            {live && f.inferred && " · 推测"}
            {f.enabled && f.locked && " · 已锁定"}
            {data.paused && " · 学习已暂停"}
          </div>
          <div aria-live="polite" aria-atomic="true" className="soul-reading">
            <h1>{f.enabled ? f.mood : "心境已关闭"}</h1>
            {lead && <p>{lead}</p>}
            {others.slice(0,1).map(line => <p className="soul-other" key={line}>{line}</p>)}
            {goal && <div className="soul-goal"><Compass/>
              <span>{{ goal:"目标", intention:"主动习惯", preference:"自身偏好" }[goal.kind]}</span>{goal.title}
            </div>}
          </div>
          <div className="soul-links">
            <button className="soul-try" aria-expanded={experiment} onClick={() => setExperiment(!experiment)}>
              <MessagesSquare/>{experiment ? "收起预演" : "试一句话"}
            </button>
            <button onClick={journal}><History/>相处记录与修正</button>
            {chat && <button onClick={chat}>去试聊<ArrowUpRight/></button>}
          </div>
        </div>
        {aura.moving && <button type="button" className="soul-still" onClick={() => setStill(!still)}
          aria-label={still ? "播放心境动效" : "暂停心境动效"} title={still ? "播放心境动效" : "暂停心境动效"}>
          {still ? <Play/> : <Pause/>}
        </button>}
      </div>
    </div>
    {experiment && <Decision path={path} data={data}/>}
    <div className="soul-columns">
      {insights.length > 0 && <article className="soul-insights">
        <h2><Feather/>我们的默契{children}</h2>
        {insights.map(i => <div className="soul-insight" key={i.id}>
          <span>{i.category}</span>
          <p>{i.category === "用语" && <b>「{i.term}」{i.situation && "（" + i.situation + "）"}</b>}
            {i.tentative && "可能是指"}{i.meaning}
            {i.retention !== "stated" && <small>{retentionText[i.retention]}</small>}
          </p>
        </div>)}
      </article>}
      <article className="soul-bond">
        <h2><HeartHandshake/>我们之间<button onClick={inspect}>查看依据<ArrowUpRight/></button></h2>
        <dl className="soul-facets">
          <div>
            <dt>态度</dt>
            <dd>{attitude || "已隐藏"}{data.manual.attitude !== null && <small>手动固定</small>}</dd>
            <button onClick={edit} disabled={busy} aria-label="印象与态度"><PencilLine/></button>
          </div>
          {impression && <div>
            <dt>印象</dt><dd>{impression}</dd>
            <button onClick={edit} disabled={busy} aria-label="修正印象"><PencilLine/></button>
          </div>}
          <div>
            <dt>说话方式</dt>
            <dd><b>{dispositions[f.disposition]}</b>{voice.phrases.map(phrase => <span key={phrase}>「{phrase}」</span>)}</dd>
            <button onClick={speak} disabled={busy} aria-label="说话方式"><Waves/></button>
          </div>
        </dl>
        <details className="soul-bond-more">
          <summary>相处细节</summary>
          {showBond && <dl className="soul-distance">
            <div><dt>亲近感</dt><dd>{closeness}</dd></div>
            <div><dt>信任</dt><dd>{trust}</dd></div>
          </dl>}
          {others.slice(1).map(line => <p key={line}>{line}</p>)}
          {summary !== lead && <p>{summary}</p>}
          <p>{voice.tone === "auto" && f.setting === "auto" && persona?.speaking_style ? persona.speaking_style : speaking}</p>
          {voice.avoid.length > 0 && <p>避开　{voice.avoid.join("、")}</p>}
        </details>
        {!insights.length && <div className="soul-empty-insights">
          <Feather/>我们的默契{children}
        </div>}
      </article>
    </div>
  </div>;
}
