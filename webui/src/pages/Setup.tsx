import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Copy, FileUp, LockKeyhole, Moon, RefreshCw, Sun, Unplug, Waypoints } from "lucide-react";
import { toast } from "sonner";
import { api, type DetectedVessel, type ImportResult, type InfuseResult, type RecallResponse } from "../api";
import { CapsulePicker } from "../components/CapsulePicker";
import { ErrorNote, useAction } from "../bits";
import { useApp } from "../store";
import { checkedMemory, connectionState, startStep, type Progress } from "../lib/setup";
import { LiveProgress, MemoryProgress, useProgress } from "../components/MemoryProgress";
import { Wizard } from "./Import";
import { DeepSeekHarness } from "./DeepSeekHarness";
import { dshModes, dshReceipt, dshSetup, type DshLink, type SavedPreference } from "../lib/dsh";

const examples = ["给建议时先讲结论，再解释原因。", "我喜欢用具体的例子学习新知识。", "遇到分歧时，请直接说出你的看法。"];
const appLabels: Record<string, string> = { codex: "Codex", "claude-code": "Claude Code", cursor: "Cursor", antigravity: "Antigravity", astrbot: "AstrBot" };

export function setupState(owner: string, next?: string) {
  try {
    const key = "anima.setup." + owner;
    if (next !== undefined) localStorage.setItem(key, next);
    return localStorage.getItem(key);
  } catch { return null; }
}

function ClientList({ progress, onUpdate, connecting }: { progress?: Progress; onUpdate: (apps: string[]) => void; connecting: (active: boolean) => void }) {
  const { reload, overview, agents } = useApp();
  const [apps, setApps] = useState<DetectedVessel[]>();
  const [busyId, setBusy] = useState("");
  const act = useAction();
  const load = async () => {
    if (overview.remote_mode || overview.preview_mode) { setApps([]); return; }
    const list = await act.run(() => api.get<DetectedVessel[]>("/vessels/detect"));
    if (list) {
      const local = list.filter(x => x.detected && x.can_infuse && (x.id !== "astrbot" || x.infused));
      setApps(local);
      onUpdate(local.filter(v => v.infused).map(v => v.id));
    }
  };
  useEffect(() => { void load(); }, []);
  const link = async (v: DetectedVessel, share: boolean) => {
    setBusy(v.id); connecting(true);
    const result = await act.run(() => api.post<InfuseResult>("/vessels/" + v.id + "/infuse",
      { server_url: location.origin, share_global: share }));
    if (result) {
      toast(v.name + " 配置已保存。重新打开应用即可连接。");
      await Promise.all([reload(), load()]);
    }
    setBusy(""); connecting(false);
  };
  return <>
    <div className="start-inline"><span>{overview.remote_mode ? "远程模式" : apps ? "可自动连接的应用" : "正在检测本机应用…"}</span>
      {!overview.remote_mode && <button disabled={act.busy} onClick={() => void load()}><RefreshCw size={14}/>重新检测</button>}</div>
    {apps?.some(v => !v.infused) && <p className="start-tip">
      「连接并共享」允许读取「关于我」。「仅连接」关闭对「关于我」的访问。已有的项目和资料库授权单独管理。
    </p>}
    <div className="start-apps">{apps?.map(v => <div key={v.id}>
      <Waypoints size={20}/><div className="grow"><span>{v.name}</span>
        <small>{v.archived ? "已停用，专属记忆已保留" : v.infused ? connectionState(progress?.clients[v.id]) + (agents.find(a => a.slug === v.id)?.share_global ? " · 可读关于我" : " · 不共享关于我") :
          v.connection === "legacy" ? "旧版连接，需重新授权" : v.connection === "revoked" ? "授权已失效" :
          v.connection === "custom" ? "已保留你的自定义配置" : "已检测到"}</small>
      </div>
      {v.archived && v.agent_id ? <div className="start-choices">
        <button disabled={!!busyId} onClick={async () => {
          if (!window.confirm("重新启用「" + v.name + "」并找回专属记忆？旧令牌和共享权限继续失效。")) return;
          setBusy(v.id); connecting(true);
          const restored = await act.run(() => api.post("/agents/" + v.agent_id + "/reactivate"));
          if (restored) await Promise.all([reload(), load()]);
          setBusy(""); connecting(false);
        }}>重新启用</button>
      </div> : v.connection === "custom" ? null : !v.infused ? <div className="start-choices">
        <button disabled={!!busyId} onClick={() => void link(v, false)}>仅连接</button>
        <button disabled={!!busyId} onClick={() => void link(v, true)}>{busyId === v.id ? "写入中…" : "连接并共享"}</button>
      </div> : <Check size={18} />}
    </div>)}</div>
    {apps?.length === 0 && <p className="start-tip">{overview.remote_mode ? "请从「更多 → 连接应用」为远程工具签发独立令牌。" : "未检测到可自动配置的应用。初次使用 Codex、Claude Code 或 Cursor，请先打开一次，再点重新检测。也可以直接使用网页端。"}</p>}
    {!overview.remote_mode && <p className="start-tip">在 QQ 或微信使用 AstrBot？完成引导后，前往「更多 → 连接应用」按账号配对。</p>}
    <ErrorNote error={act.error}/>
    {!!apps?.length && <p className="start-tip">连接时先备份原文件，再把专属令牌写入应用配置。不要分享配置文件，可随时在「连接应用」里撤销。</p>}
  </>;
}

function LocalCheck({ savedId }: { savedId?: string }) {
  const { currentSoul } = useApp();
  const check = useAction();
  const [scene, setScene] = useState<"dm" | "group">();
  const [content, setContent] = useState("");
  async function compare(audience: "dm" | "group") {
    if (!currentSoul || check.busy) return;
    setContent("");
    setScene(audience);
    const result = await check.run(() => api.post<RecallResponse>("/recall", {
      as_principal_id: currentSoul.id, audience, mode: "eco", query: "", limit: 6,
      include_history: false, include_knowledge: false, rehearse: false,
    }));
    if (result) setContent(checkedMemory(result.hits, savedId)?.content ?? "");
  }
  if (!currentSoul) return null;
  return <section className="start-check" aria-label="本地记忆检查">
    <div className="start-examples">
      <button type="button" disabled={check.busy} aria-pressed={scene === "dm"} onClick={() => void compare("dm")}>试试私聊</button>
      <button type="button" disabled={check.busy} aria-pressed={scene === "group"} onClick={() => void compare("group")}>换到群聊</button>
    </div>
    <div role="status" aria-live="polite">
      {check.error ? <ErrorNote error={check.error}/> : check.busy ? "正在检查…" :
        !scene ? (savedId ? "切换场合，看看刚写的偏好是否可见。" : "选一个场合，看看它能读到哪条常驻记忆。") :
        content ? <><small>{scene === "dm" ? "私聊" : "群聊"} · {currentSoul.name} 读到了</small><blockquote>{content}</blockquote></> :
        scene === "group" && savedId ? "群聊没有读到这条偏好。新写的偏好默认只在私聊可见。" :
        savedId ? "本次没有读到这条偏好，可以检查角色的读取权限。" : "这个场合暂时没有读到常驻记忆。"}
    </div>
    <small>只查记忆库，不调用模型，也不会发送消息。</small>
  </section>;
}

type DshStatus = ReturnType<typeof dshSetup>;

function WorkspaceStatus({ dsh, manage }: { dsh: DshStatus; manage: () => void }) {
  const hidden = dsh.paired.some(row => row.notice);
  return <section className="mb-4 space-y-3 rounded-2xl border border-primary/25 bg-primary/5 p-4" aria-label="DSH 连接结果">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <strong>DeepSeek Harness</strong>
      <button className="text-primary" onClick={manage}>管理连接</button>
    </div>
    <div className="space-y-2" aria-live="polite">
      {dsh.paired.map(({link, notice, global}) => <div key={link.token_id} className="border-t pt-2 text-sm">
        <div className="flex flex-wrap justify-between gap-1">
          <strong className="break-all font-medium">{link.label.replace(/^DSH · /, "")} · {link.soul_name}</strong>
          <span className="text-primary">{dshReceipt(link)}</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{dshModes[link.mode]} · {link.can_write ? "可读写" : "只读"}
          {global ? " · 含关于我" : " · 仅角色专属"}</p>
        {notice && <p className="mt-1 text-sm">{notice}</p>}
      </div>)}
    </div>
    {hidden && <p className="text-xs leading-relaxed text-muted-foreground">如需调整，撤销对应连接后重新配对。也可以保留当前权限。</p>}
    <p className="text-sm leading-relaxed">保持 Anima 运行，在已配对的 DSH 工作区新开对话，直接问一条已授权的偏好。条数只统计 Anima 返回的个人记忆，角色提示单独提供。</p>
  </section>;
}

function Result({ apps, change, data, error, savedId, dsh, dshError }: {
  apps: string[]; savedId?: string; change: (step: number) => void; data?: Progress; error: string;
  dsh: DshStatus; dshError: string;
}) {
  const { go: navigate, agents, overview } = useApp();
  function go(path: string) {
    setupState(overview.owner_id, "done");
    navigate(path);
  }
  const prompt = "请调用 Anima 的 recall_memory，查找我的沟通和学习偏好。只说你实际找到的内容。";
  return <>
    {data && data.memories === 0 && <button className="start-link" onClick={() => change(1)}>先写一条能立即使用的偏好 <ArrowRight size={14}/></button>}
    {dshError && <p className="start-tip" role="alert">无法刷新 DSH 状态，正在重试。{dshError}</p>}
    {!dshError && dsh.paired.length > 0 && <WorkspaceStatus dsh={dsh} manage={() => go("vessels/dsh")}/>}
    <MemoryProgress data={data} error={error} compact/>
    {apps.length > 0 ? <>
      {apps.map(id => <div className="start-inline" key={id}><strong>{appLabels[id] ?? id}</strong><span>{connectionState(data?.clients[id])}</span></div>)}
      {data && !data.shared && data.memories > 0 &&
        <p className="start-tip">当前记忆只在专属空间中。要让其他应用读取，可以<button onClick={() => change(1)}>另存一条公用偏好</button>。</p>}
      {data && data.shared > 0 && !dsh.global && !agents.some(a => apps.includes(a.slug) && a.share_global) &&
        <p className="start-tip">还没有应用能读取「关于我」。<button onClick={() => go("vessels")}>管理读取权限</button></p>}
      <p className="start-tip">保持 Anima 运行，重新打开{apps.map(id => appLabels[id] ?? id).join("、")}，新建对话发送下面这句话。读取成功后这里会自动更新。</p>
      <button className="start-prompt" onClick={async () => {
        try { await navigator.clipboard.writeText(prompt); toast("已复制验证问题"); }
        catch { toast("请选中文字，手动复制"); }
      }}>{prompt}<Copy size={16}/></button>
    </> : !dsh.paired.length && !dshError && <p className="start-tip"><Unplug size={15}/> {overview.preview_mode ?
      "试用数据已与日常库分开。下次从试用入口打开，记录仍在。" :
      overview.remote_mode ? <>记忆已保存在服务器。<button onClick={() => go("vessels")}>连接 DSH、AstrBot 或其他应用</button></> :
      <>目前可在本机使用。<button onClick={() => change(2)}>连接应用</button></>}</p>}
    {!overview.preview_mode && !overview.remote_mode && !apps.length && !dsh.paired.length && savedId && <LocalCheck savedId={savedId}/>}
    <button className="start-link" onClick={() => go("memories")}>查看和修改记忆 <ChevronRight size={15}/></button>
  </>;
}

export default function Setup({ onLeave }: { onLeave: () => void }) {
  const { overview, currentSoul, souls, reload, selectSoul, go, dark, setDark } = useApp();
  const owner = overview.owner_id;
  const [step, setStep] = useState(() => startStep(!!currentSoul, setupState(owner)));
  const [name, setName] = useState("Anima");
  const [note, setNote] = useState("");
  const [savedId, setSavedId] = useState<string>();
  const [preference, setPreference] = useState<SavedPreference>();
  const [links, setLinks] = useState<DshLink[]>([]);
  const [dshError, setDshError] = useState("");
  const dsh = dshSetup(links, souls, preference);
  const [saving, setSaving] = useState(false);
  const [apps, setApps] = useState<string[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [upload, setUpload] = useState<Awaited<ReturnType<typeof api.upload>>>();
  const [result, setResult] = useState<ImportResult>();
  const [importing, setImporting] = useState(false);
  const phrases = result?.preference_suggestions ?? [];
  function imported(batch: ImportResult) {
    setResult(batch);
    setUpload(undefined);
    document.querySelector("main")?.scrollTo(0, 0);
    void reload();
  }
  const created = useRef(currentSoul?.id);
  const act = useAction();
  const { data, error } = useProgress(step >= 2, step);
  const change = (n: number) => {
    setupState(owner, String(n)); act.setError(null); setStep(n);
    document.querySelector("main")?.scrollTo(0, 0);
  };
  useEffect(() => {
    if (step !== 3 || overview.remote_mode || overview.preview_mode) return;
    void act.run(async () => {
      const list = await api.get<DetectedVessel[]>("/vessels/detect");
      setApps(list.filter(v => v.infused).map(v => v.id));
    });
  }, [step]);
  useEffect(() => {
    if (step !== 3 || overview.preview_mode) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const rows = await api.get<DshLink[]>("/dsh/links");
        if (active) { setLinks(rows); setDshError(""); }
      } catch (e) { if (active) setDshError((e as Error).message); }
      if (active) timer = setTimeout(check, document.hidden ? 10000 : 3000);
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [step, overview.preview_mode]);
  const leave = (done = false) => {
    setupState(owner, done ? "done" : String(step));
    onLeave(); go("me" + (created.current ? "/" + created.current : ""));
  };
  async function next(destination: "soul" | "global" = "soul") {
    if (saving || act.busy) return;
    setSaving(true);
    await act.run(async () => {
      if (step === 0 && !created.current) {
        const soul = await api.post<{ id: string }>("/characters", {
          name: name.trim(), preset: "full_soul", share_global: false,
        });
        selectSoul(soul.id);
        created.current = soul.id;
        await reload();
      }
      if (step === 1 && note.trim()) {
        const privateNote = destination === "soul";
        const ns = currentSoul?.character_namespace_id ?? currentSoul?.namespace_id;
        const scope = privateNote && currentSoul ? currentSoul.id : null;
        if (privateNote && (!ns || !scope)) throw new Error("正在读取角色，稍后请重试。");
        const saved = await api.post<{ id: string }>("/memories", { content: note.trim(), kind: "preference", pinned: true,
          namespace_id: privateNote ? ns : overview.global_namespace_id });
        setSavedId(saved.id);
        setPreference({ soulId: scope });
        setNote("");
        await reload();
      }
      if (step === 3) leave(true);
      else change(step + 1);
    });
    setSaving(false);
  }
  async function pick(file?: File) {
    if (!file || act.busy) return;
    const up = await act.run(() => api.upload(file));
    if (up) {
      setUpload(up);
      document.querySelector("main")?.scrollTo(0, 0);
    }
  }
  const trial = overview.preview_mode || overview.remote_mode;
  const hasConnection = !!(dsh.paired.length || apps.length);
  const stepAction = hasConnection ? "查看连接结果" : overview.remote_mode ? "查看核对结果" : trial ? "查看试用结果" : "暂时只在本机使用";
  const steps = ["唤醒灵魂", "带入记忆", overview.preview_mode ? "核对记忆" : "连接应用", "确认结果"];
  const titles = ["给灵魂取个名字", "让它记住你", overview.preview_mode ? "它记住了什么？" : "把记忆带到常用应用", "你的记忆空间"];
  const subtitles = [
    "让不同的 AI 记得你的偏好。换个应用，也能接着聊。",
    "从一句话开始，或者带入过去的聊天记录。",
    overview.remote_mode ? "可以连接 DSH，或先在服务器上核对私聊和群聊的区别。" :
      overview.preview_mode ? "独立试用不会读取或修改日常应用配置。" : "选择你信任的应用，Anima 会帮你完成配置。",
    overview.remote_mode ? "从「更多 → 连接应用」管理 AstrBot 和其他应用的权限。" :
      overview.preview_mode ? "试试说话方式、共同记忆和项目进度。" : "随时可以回到「更多 → 新手引导」调整连接。",
  ];
  const busy = saving || act.busy || connecting || importing;
  const review = step === 1 && upload;
  return <div className="anima-start" data-step={step}>
    <header><span><img src="/anima.svg" alt="" className="soul-mark"/>Anima</span>
      <div><button aria-label="切换主题" onClick={() => setDark(!dark)}>{dark ? <Sun/> : <Moon/>}</button>
      <button disabled={busy} onClick={() => leave(true)}>{step === 3 ? "进入首页" : "跳过引导"}<ChevronRight size={15}/></button></div>
    </header>
    <ol aria-label="初次设置" className="start-steps">{steps.map((label,i) => <li key={label} data-past={i < step} aria-current={step === i ? "step" : undefined}>
      <span>{i < step ? <Check size={16}/> : i+1}</span>{label}</li>)}</ol>
    <section className={"start-panel" + (review ? " is-wide" : "")}>
      {!review && <aside className="start-art" aria-hidden="true">
        <div className="start-symbol"><img src="/anima.svg" alt=""/></div>
        <div className="start-motto">容器会换，灵魂不散。</div>
      </aside>}
      <section className="start-body" key={step}>
        <div className="start-counter">ANIMA <i/> 0{step+1} / 04{trial && <small className="trial-mark">{overview.remote_mode ? "自托管" : "独立试用"}</small>}</div>
        <h1>{review ? "核对聊天记录" : titles[step]}</h1>
        <p>{review ? "确认谁是你，谁是对话中的角色。" :
          step === 1 && result ? <span role="status">已保存 {result.inserted} 条原始消息，跳过 {result.duplicates} 条重复记录。</span> : subtitles[step]}</p>
        {step === 0 && <>
          <label className="start-field">灵魂的名字
            <input autoComplete="off" maxLength={80} value={name} onChange={e => setName(e.target.value)}
              onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && name.trim()) void next(); }} />
          </label>
          <p className="start-tip">先用 Anima 也可以。新灵魂默认只读自己的记忆，可在角色权限里调整。</p>
        </>}
        {step === 1 && !review && <>
          {result && <>
            {result.warnings.map(w => <p className="start-tip" key={w}>{w}</p>)}
            {overview.dreaming?.configured ? <LiveProgress/> :
              <p className="start-tip">未配置整理模型。原文在时间线里，你可以先手动保存一条偏好。</p>}
          </>}
          {phrases.length > 0 && <div className="start-phrases">
            <p>从你标为“我”的原话里选一句。可以先编辑，保存后才会成为偏好。</p>
            {phrases.map(s => <button key={s} onClick={() => setNote(s)} aria-pressed={note === s}>{s}</button>)}
          </div>}
          <label className="start-field">一条偏好
            <textarea value={note} maxLength={1000} placeholder="比如，解释问题时请先给我一个例子。" onChange={e => setNote(e.target.value)} />
          </label>
          <div className="start-examples">{["先讲结论", "喜欢举例", "直说分歧"].map((label,i) =>
            <button key={label} onClick={() => setNote(examples[i])} aria-pressed={note === examples[i]}>{label}</button>)}</div>
          {!result && <label className="start-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
            <FileUp size={21}/><span>{act.busy ? "读取中…" : "选择或拖入聊天记录"}<small>ChatGPT ZIP、酒馆 JSONL、JSON 或 TXT</small></span>
            <input type="file" className="sr-only" disabled={busy} accept=".zip,.json,.jsonl,.txt,.md" onChange={e => void pick(e.target.files?.[0])} />
          </label>}
        </>}
        {review && <Wizard upload={review} onBusyChange={setImporting} onCancel={() => {
          setUpload(undefined);
          document.querySelector("main")?.scrollTo(0, 0);
        }} onDone={imported}/>}
        {step === 2 && !overview.preview_mode && <DeepSeekHarness compact preference={preference} onUpdate={setLinks}/>}
        {step === 2 && trial && <>
          {savedId || data?.memories ? <LocalCheck savedId={savedId}/> :
            <button className="start-link" onClick={() => change(1)}>先写一条偏好 <ArrowRight size={14}/></button>}
        </>}
        {step === 2 && !trial && <><ClientList progress={data} onUpdate={setApps} connecting={setConnecting}/><div className="start-capsule"><CapsulePicker setup /></div></>}
        {step === 3 && <Result savedId={savedId} dsh={dsh} dshError={dshError} apps={apps} change={change} data={data} error={error}/>}
        <ErrorNote error={act.error}/>
        {step === 1 && !review && note.trim() && <p className="start-tip" id="save-scope">
          专属偏好供{currentSoul?.name || "当前灵魂"}和获准读取它的应用使用。「关于我」仅供另行授权的灵魂和应用读取。
        </p>}
        {!review && <div className="start-actions" data-choose={step === 1 && !!note.trim()}>
          {step >= 2 && <button aria-label="上一步" className="start-back" disabled={busy} onClick={() => change(step-1)}><ArrowLeft size={19}/></button>}
          <button className="start-next" disabled={busy || (step === 0 && !name.trim())}
            aria-describedby={step === 1 && note.trim() ? "save-scope" : undefined} onClick={() => void next()}>
            {busy ? "正在处理…" : ["创建并继续", note.trim() ? "存为专属并继续" : result ? (trial ? "核对记忆" : "继续连接应用") : "先跳过这一步", stepAction, "进入 Anima"][step]} <ArrowRight size={18}/>
          </button>
          {step === 1 && note.trim() && <button className="start-global" disabled={busy}
            aria-describedby="save-scope" onClick={() => void next("global")}>存入「关于我」并继续</button>}
        </div>}
      </section>
    </section>
    <footer><LockKeyhole size={14}/>记忆保存在{overview.preview_mode ? "独立试用库" : overview.remote_mode ? "你的服务器" : "这台电脑"} · {step === 0 ? "无需模型密钥" : trial ? "随时可以修改记忆" : "你可以随时修改或撤回授权"}
      {step > 0 && step < 3 && <button onClick={() => leave()} disabled={busy}>稍后继续</button>}</footer>
  </div>;
}
