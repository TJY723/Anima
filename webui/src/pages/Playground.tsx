import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, Feather, LockKeyhole, Send, ShieldCheck, Waves } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, type Audience, type ModelsConfig, type SimulateResult, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { adviceForTurn, modelDestinations, type RecallMode } from "../lib/playground";
import { useApp } from "../store";
import type { Relationship } from "./RelationshipPanel";

const labels = { dm: "私聊", group: "群聊", public: "公开场合" };
type Entry = { query: string; result: SimulateResult; saved: boolean; askedModel: boolean };

function PreviewAnswer({ entry }: { entry: Entry }) {
  const { result: r, askedModel } = entry;
  const advice = adviceForTurn(r.compiled_context.sections);
  if (r.generated_by === "llm") return <p>{r.reply}</p>;
  return <>
    <strong className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
      <Feather className="size-3.5"/>{askedModel ? "未获得模型回复" : "本地预览"} · {r.memories.length ? "读到的记忆" : advice.length ? "回应建议" : "记忆检查"}
    </strong>
    {r.memories.length ? <p>{r.memories[0].content}</p> :
      advice.length ? advice.map((text, i) => <p key={i}>{text}</p>) :
      r.history.length || r.knowledge.length ? <p>找到了相关对话或文档，展开「相关依据」可查看原文。</p> :
      <p>{r.audience !== "dm" && r.decision.blocked_private_count
        ? "私密记忆在这个场合不可见。没有找到其他匹配的内容。"
        : "还没有与这句话匹配的记忆。试试原话里的关键词，或先记一条偏好。"}</p>}
  </>;
}

function References({ result }: { result: SimulateResult }) {
  const { setPeek } = useApp();
  const { decision, memories, history, knowledge, runtime_mode, meta, compiled_context } = result;
  return <>
    <div className="flex items-start gap-2.5 rounded-xl bg-primary/[.06] p-3.5 text-[13px] leading-6">
      <ShieldCheck className="mt-1 size-4 shrink-0 text-primary"/>
      <div><strong>{labels[result.audience]}</strong> · {decision.blocked_private_count ?
        `已隐藏 ${decision.blocked_private_count} 条受限记忆` :
        result.audience === "dm" ? "仅查看当前伙伴有权读取的内容" : "已按场合筛选可见内容"}
        <p className="text-xs leading-5 text-muted-foreground">
          {decision.auto_escalated && "自动切换 · "}{runtime_mode === "deep" ? "深度回忆" : "快速检索"} · {meta.latency_ms} ms
          {decision.woken_count > 0 && ` · 找回 ${decision.woken_count} 条沉睡记忆`}
        </p>
        {decision.escalation_reason && <p className="mt-1 text-xs leading-5" title={decision.escalation_reason}>{decision.woken_count ? "找到了平时不常用的记忆。" : "问题涉及过去的内容，这次扩大了查找范围。"}</p>}
      </div>
    </div>
    <div className="grid gap-2">
      <h4 className="font-medium">匹配到 {memories.length} 条记忆</h4>
      {memories.map(item => <button key={item.id} type="button" onClick={() => setPeek(item.id)}
        className="flex items-start justify-between gap-2 border-b py-2 text-left text-[13px] leading-6 hover:text-primary">
        <span className="line-clamp-3 whitespace-pre-wrap">{item.content}</span><ArrowUpRight className="mt-1 size-4 shrink-0"/>
      </button>)}
      {!!(knowledge.length || history.length) && <details>
        <summary className="cursor-pointer text-[13px] text-primary">相关依据 · {history.length} 段原话和 {knowledge.length} 段资料</summary>
        {history.map(h => <p key={h.event_id} className="mt-2 whitespace-pre-wrap border-l pl-3">{h.snippet}</p>)}
        {knowledge.map(k => <p key={k.id} className="mt-2 whitespace-pre-wrap border-l pl-3">{k.document_title} · {k.content}</p>)}
      </details>}
    </div>
    <details className="group rounded-xl border">
      <summary className="flex cursor-pointer items-center justify-between gap-1 px-3 py-2.5 text-[13px]">
        <span>完整上下文 · 约 {compiled_context.estimated_tokens} tokens</span>
        <ChevronDown className="size-4 group-open:rotate-180"/>
      </summary>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap border-t p-3 font-sans text-[13px] leading-6">
        {compiled_context.text || "这次没有可用的上下文。"}
      </pre>
    </details>
  </>;
}

function SharedExperience({ soulId, saved }: { soulId: string; saved?: Entry }) {
  const { overview, go } = useApp();
  const [pair, setPair] = useState<Relationship>();
  const [problem, fail] = useState("");
  const path = "/people/" + overview.owner_id + "/relationships/" + soulId;
  useEffect(() => {
    let current = true;
    api.get<Relationship>(path).then(next => {
      if (current) { setPair(next); fail(""); }
    }).catch(e => { if (current) fail(e.message); });
    return () => { current = false; };
  }, [path, saved]);
  return <section className="grid gap-1 border-t pt-4">
    <h4 className="flex flex-wrap items-center justify-between gap-1 font-medium">
      相处印象
      {pair && <span className="text-xs text-muted-foreground">{pair.paused ? "已暂停学习" : `${pair.messages} 条私聊依据`}</span>}
    </h4>
    <ErrorNote error={problem || null}/>
    {pair && <p className="text-[13px] leading-6 text-muted-foreground" role="status">
      {(pair.manual.impression ?? pair.automatic.impression) || (pair.manual.impression === "" ? "已隐藏这段印象。" :
        pair.paused ? "恢复学习后，新的私聊才会参与观察。" : "保存几次有共同偏好的私聊，看看它慢慢发现了什么。")}
    </p>}
    <button className="mt-1 flex items-center gap-1 text-left text-[13px] text-primary hover:underline"
      onClick={() => go("people/" + soulId + "/" + overview.owner_id)}>查看依据与修正 <ArrowUpRight className="size-3.5"/></button>
  </section>;
}

export default function Playground({ soul }: { soul: SoulProfile }) {
  const { go, reload } = useApp();
  const [audience, setAudience] = useState<Audience>("dm");
  const [mode, setMode] = useState<RecallMode>("auto");
  const [useModel, setUseModel] = useState(false);
  const [save, setSave] = useState(false);
  const [drafts, setDrafts] = useState<Record<Audience, string>>({ dm: "", group: "", public: "" });
  const input = drafts[audience];
  const setInput = (text: string) => setDrafts(prev => ({ ...prev, [audience]: text }));
  const [history, setHistory] = useState<Entry[]>([]);
  const [config, setConfig] = useState<ModelsConfig>();
  const [configError, setConfigError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const act = useAction();
  useEffect(() => {
    let active = true;
    api.get<ModelsConfig>("/models/config").then(result => {
      if (active) setConfig(result);
    }).catch(e => { if (active) setConfigError(e.message); });
    return () => { active = false; };
  }, []);
  const targets = modelDestinations(config?.roles || {}, mode);
  const turns = history.filter(item => item.result.audience === audience);
  const latest = turns.at(-1);
  const saved = turns.filter(item => item.saved).at(-1);
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    let follow = true;
    // Reflow can scroll a pinned log before ResizeObserver fires. Do not
    // treat a viewport change as someone scrolling back to an earlier turn.
    let width = node.clientWidth;
    let height = node.clientHeight;
    const position = () => {
      width = node.clientWidth; height = node.clientHeight;
      if (follow) node.scrollTop = node.scrollHeight;
    };
    const check = () => {
      if (width === node.clientWidth && height === node.clientHeight)
        follow = node.scrollHeight - node.scrollTop - height < 6;
    };
    const observer = new ResizeObserver(position);
    observer.observe(node);
    node.addEventListener("scroll", check);
    position();
    return () => { observer.disconnect(); node.removeEventListener("scroll", check); };
  }, [latest]);

  async function send() {
    const message = input.trim();
    if (!message || act.busy) return;
    const answer = await act.run(async () => {
      if (useModel) {
        // Do not silently switch providers when another tab changes a binding.
        const fresh = await api.get<ModelsConfig>("/models/config");
        if (!targets.length || JSON.stringify(modelDestinations(fresh.roles, mode)) !== JSON.stringify(targets)) {
          setConfig(fresh); setUseModel(false);
          throw new Error("模型设置有变化。已保留文字，请核对接口后重新选择。");
        }
      }
      return api.post<SimulateResult>("/souls/" + soul.id + "/simulate", {
        message, audience, mode, use_llm: useModel, commit_turn: save,
      });
    });
    if (answer) {
      setHistory(prev => [...prev.slice(-19), { query: message, result: answer, saved: save, askedModel: useModel }]);
      setInput("");
      if (save) void reload();
    }
  }
  return <div className="grid min-w-0 gap-4 text-sm [overflow-wrap:anywhere] min-[1180px]:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
    <section className="surface-card flex min-w-0 flex-col gap-3 rounded-2xl border p-3 sm:gap-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-base font-semibold sm:text-[17px]" title={soul.name}>{soul.name}<span className="ml-1.5 hidden sm:inline">· 试聊</span></h2>
        <div className="flex shrink-0 rounded-full border bg-background p-1">
          {[false, true].map(v => <button key={String(v)} type="button" disabled={act.busy} aria-pressed={useModel === v}
            onClick={() => { setUseModel(v); act.setError(null); }}
            className="rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            {v ? "模型回复" : "本地预览"}
          </button>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select disabled={act.busy} value={audience} onValueChange={v => {
          setAudience(v as Audience); setUseModel(false); setSave(false); act.setError(null);
        }}>
          <SelectTrigger aria-label="试聊场合" className="h-9 min-w-24"><SelectValue/></SelectTrigger>
          <SelectContent>{Object.entries(labels).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <Select disabled={act.busy} value={mode} onValueChange={v => setMode(v as RecallMode)}>
          <SelectTrigger aria-label="记忆检索模式" className="h-9 min-w-28"><SelectValue/></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">智能切换</SelectItem>
            <SelectItem value="eco">快速检索</SelectItem>
            <SelectItem value="deep">深度回忆</SelectItem>
          </SelectContent>
        </Select>
        <label className="flex cursor-pointer items-center gap-2 py-1 text-[13px] sm:ml-auto">
          <Switch checked={save} onCheckedChange={setSave} disabled={act.busy} aria-label="保存本次对话"/>保存本次对话
        </label>
      </div>
      <div className="grid gap-1 text-[13px] leading-5 text-muted-foreground">
        {!useModel ? <p className="flex items-start gap-1.5"><LockKeyhole className="mt-0.5 size-3.5 shrink-0"/>
          预览记忆和语气，不调用模型。</p> :
          targets.length ? <div className="rounded-xl border bg-muted/40 p-3">
            <p className="mb-1 font-medium text-foreground">消息和相关上下文会发给所选接口，可能产生费用。</p>
            {targets.map(t => <p key={t.role}>{t.role} · {t.name} / {t.model} · {t.url}</p>)}
          </div> : <div>
            {configError || (config ? "还没有设置对话或整理模型。" : "正在读取模型设置…")}
            <button className="ml-2 text-primary hover:underline" onClick={() => go("settings")}>打开模型设置</button>
          </div>}
        {save && <p>{audience === "dm" ? "保存的私聊可用于相处观察。" : "保存到时间线，不参与私聊观察。"}
          {audience === "dm" && "开启自动整理后，整理服务也可能收到原话。"}</p>}
      </div>
      <div className="relative flex flex-1 flex-col justify-center rounded-2xl border bg-gradient-to-b from-primary/[.06] to-muted/20">
        {!turns.length ? <div className="grid min-h-44 content-center justify-items-center gap-2 p-3 text-center">
          <img src="/anima.svg" alt="" className="size-8 sm:mb-1 sm:size-10"/>
          <p className="font-medium">想看看它怎么理解你？</p>
          <p className="text-[13px] leading-5 text-muted-foreground">选一句试试，也可以自己写。发送前可以修改。</p>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            {["我想先说完", "这次分步骤讲", "还记得我的偏好吗？"].map(text =>
              <button type="button" key={text} disabled={act.busy} onClick={() => setInput(text)}
                className="rounded-full border bg-card px-3 py-2 text-xs text-primary hover:border-primary/50">{text}</button>)}
          </div>
        </div> :
          <div ref={list} role="log" aria-label="本次试聊" className="flex [overflow-anchor:none] h-[clamp(160px,calc(100dvh-580px),400px)] flex-col gap-5 overflow-y-auto p-3 sm:h-[clamp(180px,calc(100dvh-544px),420px)] sm:p-3.5" aria-live="polite">
            {turns.map((item, i) => <div className="flex flex-col gap-2" key={i}>
              <p className="max-w-[90%] self-end whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 leading-6 text-primary-foreground">{item.query}</p>
              <div className="grid max-w-[96%] gap-1 self-start whitespace-pre-wrap rounded-2xl rounded-bl-sm border bg-card px-4 py-3 leading-6">
                <PreviewAnswer entry={item}/>
              </div>
              <small className="flex items-center gap-1 text-xs text-muted-foreground">
                {item.saved ? <><Check className="size-3.5"/>{item.result.generated_by === "llm" ? "已保存这轮对话" : "只保存了你的原话"}</> : "未保存对话"}
              </small>
            </div>)}
          </div>}
      </div>
      <ErrorNote error={act.error}/>
      <form onSubmit={e => { e.preventDefault(); void send(); }} className="flex flex-wrap items-end gap-2">
        <textarea rows={2} aria-label="试聊内容" value={input} onChange={e => setInput(e.target.value)}
          placeholder="试着说一句话…" disabled={act.busy} onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }}
          className="max-h-64 min-h-12 min-w-0 flex-1 resize-y rounded-xl border bg-background px-3 py-2 leading-6 focus-visible:ring-2 focus-visible:ring-primary"/>
        <Button type="submit" className="h-11" disabled={act.busy || !input.trim() || (useModel && !targets.length)}>
          <Send/>{act.busy ? "处理中…" : useModel ? "发给模型" : "预览"}
        </Button>
      </form>
    </section>
    <aside className="surface-card flex min-w-0 flex-col gap-4 rounded-2xl border p-4 sm:p-5">
      <h3 className="flex items-center gap-2 text-[17px] font-semibold"><Waves className="size-5 text-primary"/>这次想起了什么</h3>
      {latest ? <>
        <References key={history.indexOf(latest)} result={latest.result}/>
        {!!latest.result.meta.notes.length && <div className="grid gap-1 text-xs leading-5 text-muted-foreground">
          {latest.result.meta.notes.map((line, i) => <p key={i}>{line}</p>)}
        </div>}
      </> : <p className="rounded-xl bg-muted/50 p-4 text-[13px] leading-6 text-muted-foreground">
        {audience === "dm" ? "私聊可以参考已授权的个人偏好和你们的相处印象。" :
          audience === "group" ? "群聊只使用标为可分享或公开的记忆。" : "公开场合只使用公开记忆。"}
        <br/>试一次后，这里会列出实际匹配到的内容。
      </p>}
      {audience === "dm" && <SharedExperience saved={saved} soulId={soul.id}/>}
    </aside>
  </div>;
}
