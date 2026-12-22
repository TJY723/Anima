import { useState, type CSSProperties, type ReactNode } from "react";
import { History, MessagesSquare, Pause, PencilLine, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Block, Level } from "../bits";
import { Recent } from "../companion/Recent";
import { Traits } from "../companion/Traits";
import { useApp } from "../store";
import { presentState, visibleInsights } from "../lib/present";
import { SoulFlame } from "./SoulFlame";
import { auraFor, gestureFor, moodHue } from "../lib/aura";
import { toneOf } from "../components/SoulAvatar";
import { fmtTime } from "../labels";
import { arcPoints, arcSource, dispositions } from "../lib/feelings";
import { useResponsePreview } from "./FeelingJournal";
import type { Relationship } from "./RelationshipPanel";
import { bondPercent, moodLabel, profileParts } from "../lib/soulHome";
import "../soul-flame.css";

// These are optional user prompts, never attributed to either participant.
function prompts(data: Relationship) {
  const f = data.feelings;
  const concern = f.enabled && !f.locked && !f.inferred && f.threads.find(t => !t.inferred);
  const line = concern && ({
    care: "今天好多了", repair: "刚才那件事，我想再聊聊",
    plan: "还记得我们的约定吗？", space: "我想再安静一会儿",
  })[concern.kind];
  return ["我回来了", line || "换个角度想想", "先听我说完", "帮我修复登录报错"];
}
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
  const examples = prompts(data);
  const [question, ask] = useState(examples[0]);
  const result = useResponsePreview(data, path, question, data.feelings.setting);
  const reply = result?.value;
  return <section className="rehearsal">
    <div>
      <h2>试一句话</h2>
      <p className="part-hint">看看 TA 会怎么接。只在本机预演，不会保存。</p>
      <Input aria-label="预演一句话" maxLength={500} value={question} onChange={e => ask(e.target.value)}
        placeholder="输入一句你平时会说的话"/>
      <div className="chips">
        {examples.map(line => <button key={line} aria-pressed={line === question} onClick={() => ask(line)}>{line}</button>)}
      </div>
    </div>
    <div aria-live="polite" className="rehearsal-reply">
      {!question.trim() ? "写一句话，看看会怎么回应。" : result?.error ? <p role="alert">{result.error}</p> : !reply ? "正在读取相处记录…" : <>
        <strong>{actions[reply.intent] ?? "回应方向"}{reply.example ? " · 开场示例" : reply.method ? " · 处理示例" : ""}</strong>
        {reply.step && <blockquote>“{reply.step}”</blockquote>}
        {reply.method && <p>{reply.method}</p>}
        {reply.example && <blockquote>“{reply.example}”</blockquote>}
        <p>{reply.why || reply.current || reply.attitude || reply.voice || "没有足够的线索，按眼前的意思回应。"}</p>
        {reply.direction && <details className="more"><summary>给 AI 的回应建议</summary><p>{reply.direction}</p></details>}
      </>}
    </div>
  </section>;
}

type Props = {
  data: Relationship; path: string; busy: boolean; children: ReactNode;
  journal: (moment?: string) => void; edit: () => void; speak: () => void; inspect: () => void;
};

function Bond({ label, level, meaning }: { label: string; level: number; meaning: string }) {
  const amount = bondPercent(level);
  return <div>
    <dt>{label}</dt>
    <dd>{amount === null ? "暂无" : <><Level value={amount} label={label}/><b>{amount}%</b><span>{meaning}</span></>}</dd>
  </div>;
}

export function SoulHome({ data, path, journal, edit, speak, inspect, busy, children }: Props) {
  const f = data.feelings;
  const live = f.enabled && !f.locked;
  const aura = auraFor(f);
  const gesture = gestureFor(f.disposition, aura);
  const [still, setStill] = useState(false);
  const { currentSoul } = useApp();
  const [experiment, setExperiment] = useState(false);
  const profile = currentSoul && path.endsWith("/" + currentSoul.id) ? currentSoul : undefined;
  const parts = profile && profileParts(profile.modules);
  const persona = profile?.modules.persona_facets ? profile.persona : undefined;
  const { lead, others, summary, intensity } = presentState(f);
  const impression = data.manual.impression ?? data.automatic.impression;
  const insights = visibleInsights(data.insights, "用语");
  const voice = data.voice;
  const style = voice.tone === "auto" && f.setting === "auto" && typeof persona?.speaking_style === "string"
    ? persona.speaking_style.trim() : "";
  const initiative = { auto: "", listen: "多听一会", idea: "主动分享灵感", opinion: "独立判断" }[voice.initiative];
  const speaking = {
    gentle: "说话温和，给你留出思考的时间。", frank: "有自己的判断，愿意直说理由。",
    calm: "话不多，愿意听你慢慢讲。", playful: "语气轻快，合适时会开个小玩笑。",
    balanced: "跟着你的语气和节奏聊。"
  }[f.disposition];
  const attitude = data.manual.attitude ?? data.automatic.attitude;
  const showVoiceDetail = voice.phrases.length > 0 || !!initiative || style.length > 40;
  const showSummary = f.enabled && !!lead && !!summary && summary !== lead;
  const hasDetails = others.length > 1 || showSummary || showVoiceDetail || voice.avoid.length > 0;
  const arc = f.enabled ? arcPoints(f) : [];
  const showBond = f.enabled && parts?.affect;
  const closeness = f.warmth >= .68 ? "亲近" : f.warmth >= .5 ? "自在" : "保持分寸";
  const trust = f.trust >= .64 ? "愿意一起拿主意" : f.trust >= .5 ? "愿意听你的判断" : "倾向先核实";
  const tone = toneOf(profile?.name ?? "");
  const hue = live && !f.inferred ? moodHue(f.mood, aura.hue) : aura.hue;
  const colors = {
    "--soul-hue": hue, "--strength": aura.level, "--height": aura.height, "--cycle": gesture.seconds + "s",
    "--sway": gesture.angle + "deg", "--lift": -gesture.lift + "px",
  } as CSSProperties;
  const rows: { key: string; label: string; body: ReactNode; edit: () => void; action: string }[] = [
    { key: "attitude", label: "态度", action: "修改态度", edit, body: <>{attitude || "已隐藏"}{data.manual.attitude !== null && <small>手动固定</small>}</> },
    ...(impression ? [{ key: "impression", label: "印象", action: "修正印象", edit, body: impression }] : []),
    { key: "voice", label: "说话", action: "调整说话方式", edit: speak, body: <>
      {dispositions[f.disposition]}{initiative && "，" + initiative}
      {voice.phrases.length > 0 ? <>，常说{voice.phrases.map(p => "「" + p + "」").join("")}</>
        : !initiative && "。" + (style && style.length <= 40 ? style : speaking)}</> },
  ];
  return <div className="now" style={colors}>
    <section className="now-stage" data-mood={live && !f.inferred ? f.mood : undefined}>
      {!f.enabled ? <div className="now-off"><h2>心情已关闭</h2><p>可以在「设置 → 使用方式」里打开。</p></div> :
      <div className="soul-now" data-form={aura.form} data-motion={!aura.moving ? "static" : still ? "paused" : "live"}>
        <SoulFlame aura={aura} tone={tone}/>
        <div className="soul-now-text">
          <p className="soul-kicker">
            现在的心情{intensity && " · " + intensity}{live && f.inferred && " · 推测"}{f.locked && " · 已锁定"}{data.paused && " · 学习已暂停"}
          </p>
          <div aria-live="polite" aria-atomic="true" className="soul-reading">
            <h2>{moodLabel(f.mood)}</h2>
            {(lead || f.reason || f.current) && <p>{lead || summary}</p>}
            {others.slice(0, 1).map(line => <p className="soul-other" key={line}>{line}</p>)}
          </div>
          {arc.length >= 2 && <ol className="soul-arc" aria-label="近期心情变化">
            {arc.map((pt, idx) => {
              const now = idx === arc.length - 1;
              const source = arcSource(f, pt);
              const label = moodLabel(pt.mood);
              const hint = source ? fmtTime(source.at) + " · " + source.label : "查看相处记录";
              return <li key={idx} aria-current={now ? "step" : undefined}
                style={{ "--step-hue": now ? hue : moodHue(pt.mood) } as CSSProperties}>
                <button type="button" title={hint} aria-label={(now ? "当前" : "此前") + label + "，" + hint}
                  onClick={() => journal(source?.id)}>{label}</button>
              </li>;
            })}
          </ol>}
          <div className="soul-links">
            <Button variant="outline" aria-expanded={experiment} onClick={() => setExperiment(!experiment)}><MessagesSquare/>{experiment ? "收起预演" : "试一句话"}</Button>
            <Button variant="ghost" onClick={() => journal()}><History/>相处记录</Button>
          </div>
        </div>
        {aura.moving && <button type="button" className="soul-still" onClick={() => setStill(!still)}
          aria-label={still ? "播放心境动效" : "暂停心境动效"} title={still ? "播放心境动效" : "暂停心境动效"}>
          {still ? <Play/> : <Pause/>}
        </button>}
      </div>}
      <div className="now-bond">
        <header><h2>我们之间</h2><button className="text-link" onClick={inspect}>为什么这样想</button></header>
        {showBond && <dl className="levels">
          <Bond label="亲近感" level={f.warmth} meaning={closeness}/>
          <Bond label="信任度" level={f.trust} meaning={trust}/>
          {!data.messages && !f.locked && <p>初始设定，还没有相处记录</p>}
        </dl>}
        <dl className="bond-rows">
          {rows.map(r => <div key={r.key}><dt>{r.label}</dt><dd>{r.body}</dd>
            <button className="quiet-icon" onClick={r.edit} disabled={busy} aria-label={r.action} title={r.action}><PencilLine/></button></div>)}
        </dl>
        {hasDetails && <details className="more">
          <summary>更多细节</summary>
          {others.slice(1).map(line => <p key={line}>{line}</p>)}
          {showSummary && <p>{summary}</p>}
          {showVoiceDetail && <p>{style || speaking}</p>}
          {voice.avoid.length > 0 && <p>避开　{voice.avoid.join("、")}</p>}
        </details>}
      </div>
    </section>
    {experiment && <Decision path={path} data={data}/>}
    <div className="split">
      <div>
        {profile && <Recent soul={profile} data={data} open={journal}/>}
        <Block title="我们的默契" action={children}>
          {insights.length > 0 ? <ul className="insights">
            {insights.map(i => <li key={i.id}>
              <small>{i.category}</small>
              <p>{i.category === "用语" && <b>「{i.term}」{i.situation && "（" + i.situation + "）"}</b>}{i.tentative && "可能是指"}{i.meaning}</p>
              {i.retention !== "stated" && <small>{retentionText[i.retention]}</small>}
            </li>)}
          </ul> : <p className="empty-line">{data.paused ? "已暂停学习。" : "反复提到的说法和偏好，会慢慢出现在这里。"}</p>}
        </Block>
      </div>
      <aside>{profile && <Traits soul={profile}/>}</aside>
    </div>
  </div>;
}
