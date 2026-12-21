import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, Feather, HeartHandshake, History, MessagesSquare, Pause, PencilLine, Play, Waves, SlidersHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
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
import { ProfileTraits, RecentNotes } from "./ProfileCards";
import "../soul-home.css";
import "../soul-flame.css";
import "../profile.css";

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
  return <article className="soul-choice">
    <div>
      <h2><MessagesSquare/>试一句话<small>{dispositions[data.feelings.disposition]} · 本地预览 · 不写入</small></h2>
      <Input aria-label="预演一句话" maxLength={500} value={question} onChange={e => ask(e.target.value)}
        placeholder="输入一句你平时会说的话"/>
      <div className="soul-examples">
        {examples.map(line => <button key={line} aria-pressed={line === question} onClick={() => ask(line)}>{line}</button>)}
      </div>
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
  data: Relationship; path: string; busy: boolean; children: ReactNode;
  journal: (moment?: string) => void; edit: () => void; speak: () => void; inspect: () => void;
};

function Bond({ label, level, meaning }: { label: string; level: number; meaning: string }) {
  const amount = bondPercent(level);
  return <div>
    <dt>{label}<span>{amount === null ? "暂无" : amount + "%"}</span></dt>
    {amount !== null && <dd>
      <meter min={0} max={100} value={amount} aria-label={label}/>
      <span>{meaning}</span>
    </dd>}
  </div>;
}

export function SoulHome({ data, path, journal, edit, speak, inspect, busy, children }: Props) {
  const f = data.feelings;
  const live = f.enabled && !f.locked;
  const aura = auraFor(f);
  const gesture = gestureFor(f.disposition, aura);
  const [still, setStill] = useState(false);
  const { currentSoul, go } = useApp();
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
  return <div className="soul-home" style={colors}>
    <section className="soul-moment" data-mood={live && !f.inferred ? f.mood : undefined}>
      {!f.enabled && <div className="mood-disabled">心境已关闭</div>}
      {f.enabled && <div className="soul-now" data-form={aura.form} data-motion={!aura.moving ? "static" : still ? "paused" : "live"}>
        <SoulFlame aura={aura} tone={tone}/>
        <div className="soul-now-text">
          <div className="soul-kicker">
            <span>此刻心境</span>
            {intensity && <span className="soul-strength">
              <i aria-hidden="true">{[1,2,3].map(i => <i key={i} data-lit={i <= aura.bars}/>)}</i>{intensity}
            </span>}
            {live && f.inferred && " · 推测"}
            {f.enabled && f.locked && " · 已锁定"}
            {data.paused && " · 学习已暂停"}
          </div>
          <div aria-live="polite" aria-atomic="true" className="soul-reading">
            <h1>{moodLabel(f.mood)}</h1>
            {(lead || f.reason || f.current) && <p>{lead || summary}</p>}
            {others.slice(0,1).map(line => <p className="soul-other" key={line}>{line}</p>)}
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
        </div>
        {aura.moving && <button type="button" className="soul-still" onClick={() => setStill(!still)}
          aria-label={still ? "播放心境动效" : "暂停心境动效"} title={still ? "播放心境动效" : "暂停心境动效"}>
          {still ? <Play/> : <Pause/>}
        </button>}
      </div>}
      <div className="soul-links">
        <button className="soul-try" aria-expanded={experiment} onClick={() => setExperiment(!experiment)}>
          <MessagesSquare/>{experiment ? "收起预演" : "试一句话"}
        </button>
        <button onClick={() => journal()}><History/>相处记录与修正</button>
        {showBond && profile && <button onClick={() => go("workbench/" + profile.id + "/calibrate")}>
          <SlidersHorizontal/>校准
        </button>}
      </div>
    </section>
    <article className="soul-bond">
      <h2><HeartHandshake/>我们之间<button onClick={inspect}>查看依据<ArrowUpRight/></button></h2>
      {showBond && <>
        <dl className="bond-levels">
          <Bond label="亲近感" level={f.warmth} meaning={closeness}/>
          <Bond label="信任度" level={f.trust} meaning={trust}/>
        </dl>
        {!data.messages && !f.locked && <p className="bond-baseline">初始设定 · 暂无相处记录</p>}
      </>}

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
          <dd className="soul-voice">
            <b>{dispositions[f.disposition]}</b>
            {initiative && <span>{initiative}</span>}
            {voice.phrases.map(phrase => <span className="voice-phrase" key={phrase}>「{phrase}」</span>)}
            {!voice.phrases.length && !initiative && <span>{style && style.length <= 40 ? style : speaking}</span>}
          </dd>
          <button onClick={speak} disabled={busy} aria-label="说话方式"><Waves/></button>
        </div>
      </dl>
      {hasDetails && <details className="soul-bond-more">
        <summary>相处细节</summary>
        {others.slice(1).map(line => <p key={line}>{line}</p>)}
        {showSummary && <p>{summary}</p>}
        {showVoiceDetail && <p>{style || speaking}</p>}
        {voice.avoid.length > 0 && <p>避开　{voice.avoid.join("、")}</p>}
      </details>}
    </article>
    {experiment && <Decision path={path} data={data}/>}
    {profile && <>
      <RecentNotes soul={profile} revision={data.revision + "/" + data.messages}/>
      <ProfileTraits soul={profile}/>
    </>}
    <article className="soul-insights">
      <h2><Feather/>我们的默契{children}</h2>
      {insights.map(i => <div className="soul-insight" key={i.id}>
        <span>{i.category}</span>
        <p>{i.category === "用语" && <b>「{i.term}」{i.situation && "（" + i.situation + "）"}</b>}
          {i.tentative && "可能是指"}{i.meaning}
          {i.retention !== "stated" && <small>{retentionText[i.retention]}</small>}
        </p>
      </div>)}
      {!insights.length && <p className="profile-empty">{data.paused ? "已暂停学习" : "还没有反复出现的用语或偏好"}</p>}
    </article>
  </div>;
}
