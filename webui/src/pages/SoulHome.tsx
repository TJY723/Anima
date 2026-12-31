import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, Feather, History, Library, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Block } from "../bits";
import { MotionControl, SceneControl, SceneryLayer, StageActor, useStage } from "../companion/chat/StageTools";
import { Days } from "../companion/Days";
import { Reminders } from "../companion/Reminders";
import { StatusBoard } from "../companion/Board";
import { BondCard } from "../companion/Bond";
import { MoodFix } from "../companion/MoodFix";
import { Engraved, Facts } from "../companion/Rail";
import { OwnTime } from "../companion/OwnTime";
import { Resume } from "../companion/Resume";
import { Remember } from "../companion/Remember";
import { Underway } from "../companion/Underway";
import { TimeAxis } from "../companion/TimeAxis";
import { useHome, type HomeState } from "../companion/useHome";
import { useApp } from "../store";
import { presentState, visibleInsights } from "../lib/present";
import { flameOf, moodHue } from "../lib/aura";
import { fmtTime } from "../labels";
import { arcPoints, arcSource, dispositions } from "../lib/feelings";
import { useResponsePreview } from "./FeelingJournal";
import { api, type SoulProfile } from "../api";
import type { Manner } from "../lib/manner";
import type { Relationship } from "./RelationshipPanel";
import { moodLabel, profileParts } from "../lib/soulHome";
import { FirstSteps } from "../companion/FirstSteps";
import "../soul-flame.css";
import "../companion/home-scene.css";

// These are optional user prompts, never attributed to either participant.
function prompts(data: Relationship) {
  const f = data.feelings;
  const concern = f.enabled && !f.locked && !f.inferred && f.threads.find(t => !t.inferred);
  const line = concern && ({
    care: "今天好多了", repair: "刚才那件事，我想再聊聊",
    plan: "还记得我们的约定吗？", space: "我想再安静一会儿",
  })[concern.kind];
  return ["我回来了", line || "换个角度想想", "先听我说完"];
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
  journal: (moment?: string) => void; edit: () => void; speak: () => void; inspect: () => void; changed: () => void;
};

/* Everything about one companion that is not the mood itself: shared time, and what matters around it. */
export function SharedTime({ soul, at: { home, refresh, keeping, keep }, initialView, children }: {
  soul: SoulProfile; at: HomeState; initialView?: "photos"; children?: ReactNode;
}) {
  return <div className="split home-split">
    <TimeAxis soul={soul} home={home} initialView={initialView}/>
    <aside>
      <Engraved soul={soul} add={() => keep(true)}/>
      <Reminders soul={soul}/>
      <Days soul={soul} home={home} refresh={refresh}/>
      {children}
    </aside>
    {keeping && <Remember soul={soul} close={() => keep(false)} saved={() => void refresh()}/>}
  </div>;
}

/* How they talk is kept on its own page. The last reading is shown at once while a fresh one is on its way. */
const manners = new Map<string, Manner>();
addEventListener("anima-lock", () => manners.clear());
function useManner(id?: string) {
  const [manner, setManner] = useState(() => id ? manners.get(id) : undefined);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void api.get<{ manner: Manner }>("/souls/" + id + "/manner")
      .then(page => { manners.set(id, page.manner); if (active) setManner(page.manner); }).catch(() => undefined);
    return () => { active = false; };
  }, [id]);
  return manner;
}

/* What else can be done here, and where things stand: time, the next day, the last place. */
export function Greeting({ soul, at, children }: { soul: SoulProfile; at: HomeState; children?: ReactNode }) {
  const { go } = useApp();
  return <>
    <div className="soul-links">
      <Button variant="outline" onClick={() => at.keep(true)}><Feather/>记一件重要的事</Button>
      <Button variant="ghost" onClick={() => go("memories/owners/" + soul.id)}><Library/>TA 记得什么</Button>
      {children}
    </div>
    <Facts home={at.home}/>
  </>;
}

export function HomeHero({ soul, at, feelings, children }: {
  soul: SoulProfile; at: HomeState; feelings?: Relationship["feelings"]; children?: ReactNode;
}) {
  const view = useStage(soul.id), doing = at.home?.today?.now?.doing;
  return <div className="soul-now home-scene" data-motion={view.paused ? "paused" : "live"}>
    <SceneryLayer view={view}/>
    <StageActor soul={soul} feelings={feelings}/>
    <div className="home-scene-tools"><SceneControl id={soul.id}/><MotionControl id={soul.id}/></div>
    <div className="soul-now-text">
      {doing && <p className="home-doing"><span>此刻 · 想象日常</span>{doing}</p>}
      <Resume soul={soul} at={at}/>
      {children}
    </div>
  </div>;
}

export function HomeDetails({ soul }: { soul: SoulProfile }) {
  const { prefs } = useApp();
  const [open, show] = useState(false);
  return <details className="home-details" onToggle={e => show(e.currentTarget.open)}>
    <summary>{prefs.space === "companion" ? "项目和连接状态" : "连接状态"}<ChevronDown/></summary>
    {open && <div className="desk">{prefs.space === "companion" && <Underway/>}<StatusBoard soul={soul}/></div>}
  </details>;
}

export function SoulHome({ data, path, journal, edit, speak, inspect, changed, busy, children }: Props) {
  const f = data.feelings;
  const live = f.enabled && !f.locked;
  const { hue, colors } = flameOf(f);
  const { currentSoul } = useApp();
  const [experiment, setExperiment] = useState(false);
  const profile = currentSoul && path.endsWith("/" + currentSoul.id) ? currentSoul : undefined;
  const parts = profile && profileParts(profile.modules);
  const home = useHome(profile?.id);
  const persona = profile?.modules.persona_facets ? profile.persona : undefined;
  const { lead, others, summary, intensity } = presentState(f);
  const impression = data.manual.impression ?? data.automatic.impression;
  const insights = visibleInsights(data.insights, "用语");
  const voice = data.voice;
  const manner = useManner(profile?.id);
  const phrases = manner?.phrases ?? voice.phrases, avoid = manner?.avoid ?? voice.avoid;
  const [length, selfName] = manner ? [manner.length_own || { auto: "", short: "话不多", medium: "三五句说清楚", long: "愿意多说一些" }[manner.length], manner.self_name] : ["", ""];
  const style = voice.tone === "auto" && f.setting === "auto" && typeof persona?.speaking_style === "string"
    ? persona.speaking_style.trim() : "";
  const initiative = voice.initiative_own || { auto: "", listen: "多听一会", idea: "主动分享灵感", opinion: "独立判断" }[voice.initiative];
  const speaking = {
    gentle: "说话温和，给你留出思考的时间。", frank: "有自己的判断，愿意直说理由。",
    calm: "话不多，愿意听你慢慢讲。", playful: "语气轻快，合适时会开个小玩笑。",
    balanced: "跟着你的语气和节奏聊。"
  }[f.disposition];
  const attitude = data.manual.attitude ?? data.automatic.attitude;
  const showVoiceDetail = phrases.length > 0 || !!initiative || style.length > 40;
  const showSummary = f.enabled && !!lead && !!summary && summary !== lead;
  const hasDetails = others.length > 1 || showSummary || showVoiceDetail || avoid.length > 0;
  const arc = f.enabled ? arcPoints(f) : [];
  const rows: { key: string; label: string; body: ReactNode; edit: () => void; action: string }[] = [
    { key: "attitude", label: "态度", action: "修改态度", edit, body: <>{attitude || "已隐藏"}{data.manual.attitude !== null && <small>手动固定</small>}</> },
    ...(impression ? [{ key: "impression", label: "印象", action: "修正印象", edit, body: impression }] : []),
    { key: "voice", label: "说话", action: "调整说话方式", edit: speak, body: <>
      {voice.tone_own || dispositions[f.disposition]}{initiative && "，" + initiative}
      {length && "，" + length}{selfName && "，自称「" + selfName + "」"}{phrases.length > 0 ? <>，常说{phrases.slice(0, 3).map(p => "「" + p + "」").join("")}</>
        : !initiative && "。" + (style && style.length <= 40 ? style : speaking)}</> },
  ];
  return <div className="now" style={colors as CSSProperties}>
    <section className="now-stage" data-mood={live && !f.inferred ? f.mood : undefined}>
      {profile && <HomeHero soul={profile} at={home} feelings={f.enabled ? f : undefined}>
        {!f.enabled ? <p className="soul-kicker">心情已关闭，可在「设置 → 使用方式」里打开。</p> : <>
          <p className="soul-kicker">
            现在的心情{intensity && " · " + intensity}{live && f.inferred && " · 推测"}{f.locked && " · 已锁定"}{data.paused && " · 学习已暂停"}
          </p>
          <div aria-live="polite" aria-atomic="true" className="soul-reading">
            <h2>{moodLabel(f.mood)}</h2>
            {(lead || f.reason || f.current) && <p>{lead || summary}</p>}
            {others.slice(0, 1).map(line => <p className="soul-other" key={line}>{line}</p>)}
          </div>
          {profile && live && <MoodFix soul={profile} feelings={f} changed={changed}/>}
          {arc.length >= 2 && <ol className="soul-arc" aria-label="近期心情变化">
            {arc.map((pt, idx) => {
              const now = idx === arc.length - 1;
              const source = arcSource(f, pt);
              const label = moodLabel(pt.mood);
              const hint = pt.why && pt.at ? fmtTime(pt.at) + " · " + pt.why : source ? fmtTime(source.at) + " · " + source.label : "查看相处记录";
              return <li key={idx} aria-current={now ? "step" : undefined}
                style={{ "--step-hue": now ? hue : moodHue(pt.mood, undefined, pt.tint) } as CSSProperties}>
                <button type="button" title={hint} aria-label={(now ? "当前" : "此前") + label + "，" + hint}
                  onClick={() => journal(source?.id)}>{label}</button>
              </li>;
            })}
          </ol>}
        </>}
      </HomeHero>}
      {profile && <Greeting soul={profile} at={home}><Button variant="ghost" onClick={() => journal()}><History/>相处记录</Button></Greeting>}
      {profile && <FirstSteps key={profile.id} soul={profile} at={home}/>}
    </section>
    {profile && f.enabled && parts?.affect && <BondCard soul={profile} journal={journal}/>}
    {profile && <HomeDetails soul={profile}/>}
    {profile && <SharedTime soul={profile} at={home}>
      <OwnTime soul={profile} at={home}/>
      <Block tile="rose" title="相处方式" action={<button type="button" className="text-link" onClick={inspect}>依据与校准</button>}>
        <dl className="bond-rows">
          {rows.map(r => <div key={r.key}><dt>{r.label}</dt><dd>{r.body}</dd>
            <button className="quiet-icon" onClick={r.edit} disabled={busy} aria-label={r.action} title={r.action}><PencilLine/></button></div>)}
        </dl>
        <button type="button" className="text-link" onClick={() => setExperiment(true)}>试一句话，看 TA 会怎么接</button>
        {hasDetails && <details className="more">
          <summary>更多细节</summary>
          {others.slice(1).map(line => <p key={line}>{line}</p>)}
          {showSummary && <p>{summary}</p>}
          {showVoiceDetail && <p>{style || speaking}</p>}
          {avoid.length > 0 && <p>避开　{avoid.join("、")}</p>}
        </details>}
      </Block>
      <Block tile="leaf" title="我们的默契" action={children}>
        {insights.length > 0 ? <ul className="insights">
          {insights.slice(0, 4).map(i => <li key={i.id}>
            <small>{i.category}</small>
            <p>{i.category === "用语" && <b>「{i.term}」{i.situation && "（" + i.situation + "）"}</b>}{i.tentative && "可能是指"}{i.meaning}</p>
            {i.retention !== "stated" && <small>{retentionText[i.retention]}</small>}
          </li>)}
        </ul> : <p className="empty-line">{data.paused ? "已暂停学习。" : "反复提到的说法和偏好，会慢慢出现在这里。"}</p>}
      </Block>
    </SharedTime>}
    <Dialog open={experiment} onOpenChange={setExperiment}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-3xl">
        <DialogTitle>试一句话</DialogTitle>
        <DialogDescription>看看 TA 会怎么接。只在本机预演，不会保存。</DialogDescription>
        <Decision path={path} data={data}/>
      </DialogContent>
    </Dialog>
  </div>;
}
