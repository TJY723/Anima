import { ask } from "@/components/Ask";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, Copy, Download, Eye, EyeOff, LockKeyhole, Plug, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { ErrorNote, useAction } from "../bits";
import { dshGrant, dshModes, dshReceipt, dshScopeTip, dshSetup, dshStep, invitation, pendingInvite, phoneInvitation, type SavedPreference, type DshLink, type DshMode, type Plugin } from "../lib/dsh";
import { fmtTime } from "../labels";
import { useProjects } from "../lib/useProjects";
import { Segmented } from "../motion";
import { useApp } from "../store";
import { CodePicture, PhoneDoor, useDoor } from "./PhoneDoor";

const linksPath = "/dsh/links";
const help = "text-[13px] leading-relaxed text-muted-foreground";
type Pair = { id: string; code: string; expires: number; phone?: boolean };

function Invite({ value, expire }: { value: Pair; expire: () => void }) {
  const [reveal, setReveal] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.ceil((value.expires - now) / 1000));
  useEffect(() => { if (!seconds) expire(); }, [seconds, expire]);
  async function copy() {
    if (Date.now() >= value.expires) return expire();
    try {
      await navigator.clipboard.writeText(value.code);
      toast("已复制，请粘贴到 DSH 插件的连接码输入框");
    } catch { setReveal(true); toast("请手动复制整行连接码"); }
  }
  if (!seconds) return null;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">{value.phone ? "用手机扫这个码" : "把连接码粘贴到 DSH"}</h3>
      <span className="font-mono text-sm text-primary" aria-label="DSH 连接码剩余时间">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    </div>
    {value.phone ? <div className="flex flex-wrap items-center gap-5">
      <CodePicture value={value.code}/>
      <ol className={cn(help, "min-w-48 flex-1 list-decimal space-y-1.5 pl-4")}>
        <li>用手机自带的相机或浏览器扫码，会看到以 Anima2 开头的一长串文字，全部复制。扫不出来就凑近一点，让码占满画面。</li>
        <li>在手机的 DSH 打开「Anima 记忆」，把文字粘贴进连接码。</li>
        <li>点「连接」，这里会自动更新。</li>
      </ol>
    </div> : <p className={help}>插件 → Anima 记忆 → 选择工作区 → 连接 Anima。粘贴后点「确认连接」。</p>}
    <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2">
      {reveal ? <textarea className="min-h-16 w-full break-all rounded-lg bg-muted p-2 font-mono text-xs" readOnly
        value={value.code} aria-label="DSH 一次性连接码" onFocus={e => e.target.select()} /> :
        <span className="mr-auto px-2 font-mono tracking-widest text-faint">•••• •••• ••••</span>}
      <Button type="button" size="sm" variant="ghost" onClick={() => setReveal(!reveal)}
        aria-label={reveal ? "隐藏 DSH 连接码" : "显示 DSH 连接码"}>{reveal ? <EyeOff/> : <Eye/>}</Button>
      <Button type="button" size="sm" onClick={() => void copy()}><Copy/>复制连接码</Button>
    </div>
    <p className={help}>仅可使用一次。不要发到聊天中。配对成功后，这里会自动更新。</p>
  </div>;
}

type Options = {
  active?: boolean; compact?: boolean; bare?: boolean; preference?: SavedPreference; onUpdate?: (links: DshLink[]) => void;
};

export function DeepSeekHarness({ active = true, compact = false, bare = false, preference, onUpdate }: Options) {
  const { currentSoul, souls, route, go, overview } = useApp();
  const options = souls.filter(s => s.soul_type === "character");
  const direct = route.page === "vessels" && !!route.dsh;
  const [open, setOpen] = useState(direct || bare);
  const [links, setLinks] = useState<DshLink[]>([]);
  const [plugin, setPlugin] = useState<Plugin>();
  const [form, setForm] = useState(false);
  const projects = useProjects(active && open && form);
  const [pid, setProject] = useState("");
  const [updateProject, setUpdate] = useState(false);
  const [selected, setSelected] = useState("");
  const [pair, setPair] = useState<Pair>();
  const [rechecking, setRechecking] = useState(false);
  const [focus, setFocus] = useState("");
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<DshMode>("memory");
  const [write, setWrite] = useState(false);
  const [shared, setShared] = useState(false);
  const [error, setError] = useState("");
  const [pathVisible, setPathVisible] = useState(false);
  const [place, setPlace] = useState<"here" | "phone">("here");
  const { door, setDoor } = useDoor(active && open);
  const phone = place === "phone" && !!door?.available;
  const act = useAction();
  const generation = useRef(0);
  const soul = options.find(s => s.id === (selected || currentSoul?.id)) ?? (!selected ? options[0] : undefined);
  const allowed = (projects.rows ?? []).filter(p => p.members.some(m => m.principal_id === soul?.id && m.can_read));
  const project = allowed.find(p => p.id === pid);
  const editable = project?.members.some(m => m.principal_id === soul?.id && m.can_write);
  useEffect(() => { setProject(""); setUpdate(false); }, [soul?.id, form]);
  const { paired: connected } = dshSetup(links, souls, preference);
  const selectedLink = connected.find(row => row.link.token_id === focus);
  const scopeTip = soul && dshScopeTip(preference, soul.id, shared, soul.share_global);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const rows = await api.get<DshLink[]>(linksPath);
      if (request !== generation.current) return;
      setLinks(rows);
      setRechecking(false);
      onUpdate?.(rows);
      setError("");
      const checkedAt = Date.now();
      setPair(previous => pendingInvite(previous, rows, checkedAt));
    } catch (e) { if (request === generation.current) setError((e as Error).message); }
  }, [onUpdate]);
  useEffect(() => {
    if (!active) {
      setRechecking(true);
      return;
    }
    void refresh();
    return () => { ++generation.current; };
  }, [active, open, refresh]);
  // Expiry also applies while the invite field is unmounted or the panel is collapsed.
  useEffect(() => {
    if (!pair) return;
    const timer = window.setTimeout(() => {
      setPair(current => current === pair ? undefined : current);
      if (active) void refresh();
    }, Math.max(0, pair.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [active, pair, refresh]);
  useEffect(() => { if (direct) setOpen(true); }, [direct]);
  useEffect(() => {
    if (!open || !active) return;
    let current = true;
    api.get<Plugin>("/dsh/package").then(p => { if (current) setPlugin(p); })
      .catch(() => { if (current) setPlugin(undefined); });
    const check = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(check, pair ? 1800 : 12000);
    window.addEventListener("focus", check);
    return () => { current = false; clearInterval(timer); window.removeEventListener("focus", check); };
  }, [active, open, !!pair, refresh]);

  if (!active) return null;

  async function getPlugin() {
    if (!plugin) return;
    if (plugin.local_path) {
      try { await navigator.clipboard.writeText(plugin.local_path); toast("已复制插件路径，请粘贴到 DSH 的「添加插件」"); }
      catch { setPathVisible(true); toast("请手动复制下方的插件路径"); }
    } else {
      await act.run(() => api.download("/dsh/package/download", plugin.filename));
    }
  }

  async function issue() {
    if (!soul || act.busy) return;
    setRechecking(false);
    const origin = location.origin;
    const started = Date.now();
    const issued = await act.run(() => api.post<{ id: string; token: string; expires_in: number }>(
      linksPath, { ...dshGrant(soul, { mode, label: label.trim() || (phone ? "我的手机" : ""), write, includeGlobal: shared }),
        ...(project ? { project_id: project.id, project_write: !!editable && updateProject } : {}) }));
    if (!issued) return;
    const code = phone ? phoneInvitation(door, issued.token) : invitation(origin, issued.token);
    if (!code && phone) { act.setError("手机现在连不到这台电脑。请先打开「允许手机连到这台电脑」，再重新生成。"); return; }
    if (!code) { act.setError("请使用本机地址或 HTTPS 打开 Anima。请撤销未使用的连接码。"); return; }
    ++generation.current;
    setForm(false);
    setPair({ id: issued.id, code, expires: started + issued.expires_in * 1000, phone });
    setFocus(issued.id);
    void refresh();
  }
  async function revoke(link: DshLink) {
    if (!await ask({ title: "撤销「" + link.label + "」对「" + link.soul_name + "」的授权？", note: "已有记忆会保留。", yes: "撤销", danger: true })) return;
    if (await act.run(async () => { await api.del("/tokens/" + link.token_id); return true; })) {
      if (focus === link.token_id) { setFocus(""); setPair(undefined); }
      await refresh();
      toast("已撤销此工作区的连接");
    }
  }
  function begin() {
    setSelected(""); setLabel(""); setWrite(false); setShared(false); setMode("memory");
    setFocus(""); setForm(true); act.setError(null);
  }
  const stage = dshStep(links, focus, form, !!pair);
  return <section aria-label="DeepSeek Harness 记忆" className={cn(
    "dsh-panel min-w-0", !bare && "mb-4 rounded-xl border", !bare && (compact ? "p-3" : "p-4 sm:p-5"))}>
    {!bare && <button type="button" className="flex w-full min-w-0 items-center gap-3 text-left" aria-expanded={open} aria-label={open ? "收起 DeepSeek Harness" : "连接 DeepSeek Harness"}
      onClick={() => setOpen(!open)}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Plug size={21}/></span>
      <span className="min-w-0 flex-1 break-words">
        <strong className="block text-[15px] font-semibold tracking-tight">DeepSeek Harness <span className="hidden font-medium text-muted-foreground sm:inline">· DSH</span></strong>
        <span className={help}>{connected.length ? connected.length + " 个工作区已配对" : "可保留现有人设，或把熟悉的角色带进工作区。"}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
        {open ? "收起" : connected.length ? "管理" : "连接"}<ChevronDown className={cn("size-4", open && "rotate-180")}/>
      </span>
    </button>}
    {open && <div className={cn("space-y-4", !bare && "mt-4 border-t pt-4")}>
      <ErrorNote error={act.error || error}/>
      {door?.available && !pair && <Segmented id="dsh-place" value={place} onChange={k => { setPlace(k); setPathVisible(false); }}
        items={[{ k: "here", l: "电脑上的 DSH" }, { k: "phone", l: "手机上的 DSH" }]}/>}
      <ol className="grid grid-cols-4 text-xs sm:flex sm:items-center sm:gap-1.5" aria-label="DSH 接入进度">
        {["安装插件", "选择权限", "配对", "已连接"].map((entry, i) =>
          <li key={entry} aria-current={i === stage ? "step" : undefined} className={cn("relative flex flex-col items-center gap-1.5 sm:flex-row", i !== 3 && "sm:flex-1",
            i <= stage ? "font-medium text-primary" : "text-muted-foreground")}>
            <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border tabular-nums",
              i <= stage && "border-primary bg-primary text-primary-foreground")}>{i < stage ? <Check size={13}/> : i + 1}</span>
            <span className="shrink-0">{entry}</span>{i !== 3 && <span className={cn("absolute top-2.5 left-[calc(50%+14px)] h-px w-[calc(100%-28px)] bg-border sm:static sm:w-auto sm:flex-1", i < stage && "bg-primary/65")}/>}
          </li>)}
      </ol>
      {!pair && !form && <div className="space-y-2">
        {selectedLink && <p className="rounded-lg bg-primary/10 p-3 text-sm text-primary" role="status">
          已连接「{selectedLink.link.soul_name}」。{selectedLink.notice || "请在 DSH 新开对话，问一条你已保存的偏好。"}</p>}
        {focus && !selectedLink && !error && <p className={help} role="status">上次的连接码已失效。需要时可重新选择角色并生成连接码。</p>}
        {phone ? <>
          <PhoneDoor door={door!} setDoor={setDoor} act={act}/>
          <h3 className="pt-2 text-sm font-medium">在手机的 DSH 里安装「Anima 记忆」</h3>
          <p className={help}>把插件包传到手机，在 DSH 的「插件」或「扩展」里选这个文件安装，再启用。{plugin?.url && "也可以粘贴安装地址。"}
            手机只用来遥控电脑上的 DSH 时不用装，插件装在电脑上就行。</p>
          <div className="flex flex-wrap gap-2">
            {plugin && <Button type="button" variant="outline" size="sm" disabled={act.busy}
              onClick={() => void act.run(() => api.download("/dsh/package/download", plugin.filename))}><Download/>下载插件包</Button>}
            {plugin?.url && <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(plugin.url!)
              .then(() => toast("已复制安装地址"), () => act.setError("没能复制，请改用下载插件包。"))}><Copy/>复制安装地址</Button>}
            <Button type="button" size="sm" disabled={!door!.open || !door!.origin} onClick={begin}>已安装，选择角色<ArrowRight/></Button>
          </div>
        </> : <>
        <h3 className="text-sm font-medium">在 DSH 安装「Anima 记忆」<span className="ml-1 inline-block font-mono text-xs text-muted-foreground">dsh-anima-memory</span></h3>
        <p className={help}>{plugin?.local_path ?
          "点「复制插件路径」，回到 DSH → 插件 → 添加插件，粘贴路径后点「安装 → 立即启用」。如已安装可跳过。" :
          "下载插件包，把文件的完整路径粘贴到 DSH → 插件 → 添加插件，点「安装 → 立即启用」。已从市场或发行包安装可跳过。"}</p>
        <div className="flex flex-wrap gap-2">
          {plugin && <Button type="button" variant="outline" size="sm" disabled={act.busy} onClick={() => void getPlugin()}>
            {plugin.local_path ? <><Copy/>复制插件路径</> : <><Download/>下载 DSH 插件</>}</Button>}
          <Button type="button" size="sm" onClick={begin}>{connected.length ? "配对另一个工作区" : "已安装，选择角色"}<ArrowRight/></Button>
        </div>
        <p className={help}>首次启用时，按插件提示刷新 DSH，再打开「插件 → Anima 记忆」。</p>
        </>}
        {!phone && pathVisible && plugin?.local_path && <Input aria-label="插件路径" readOnly value={plugin.local_path} onFocus={e => e.target.select()}/>}
        {plugin ? <details className={help}>
          <summary className="cursor-pointer">核对包名和版本 · v{plugin.version}</summary>
          <p className="mt-1 break-all font-mono text-xs">{plugin.filename}<br/>SHA-256　{plugin.sha256}</p>
          {plugin.local_path && <Button type="button" size="sm" variant="link" className="px-0"
            onClick={() => void act.run(() => api.download("/dsh/package/download", plugin.filename))}>另存一份插件包</Button>}
        </details> : <p className={help}>找不到内置插件时，可使用发行包内的 dsh-anima-memory 压缩包。</p>}
      </div>}
      {form && (soul ? <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm">连接哪个角色
            <select value={soul.id} className="mt-1 block h-9 w-full rounded-lg border bg-card px-2" onChange={e => {
              setSelected(e.target.value); setShared(false); setWrite(false);
            }}>{options.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select>
          </label>
          <label className="text-sm">{phone ? "给这台手机起个名字（选填）" : "工作区别名（选填）"}
            <Input value={label} maxLength={48} className="mt-1" placeholder={phone ? "我的手机" : "我的工作区"} onChange={e => setLabel(e.target.value)}/>
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="人设来源">
          {(["memory", "soul"] as const).map(m => <button key={m} type="button" aria-pressed={mode === m}
            onClick={() => { if (mode !== m) { setMode(m); setWrite(false); } }}
            className={cn("block min-w-0 rounded-xl border p-3 text-left", mode === m ? "border-primary/60 bg-primary/[0.07]" : "bg-card")}>
            <strong className="flex items-center justify-between text-sm font-medium">{dshModes[m]}{m === mode && <Check size={15} className="text-primary"/>}</strong>
            <span className={cn(help, "mt-1 block")}>{m === "memory" ? "已有灵魂插件继续负责语气和人设。" : "带入角色的语气、称呼和相处经历。"}</span>
          </button>)}
        </div>
        <label className="flex items-start gap-3">
          <Switch className="mt-1 shrink-0" checked={write} onCheckedChange={setWrite}/>
          <span className="text-sm">{mode === "soul" ? "用新对话更新相处记忆" : "允许我在聊天中说「请记住」"}
            <span className={cn(help, "block")}>{mode === "soul" ? "会记录完成对话中的用户短消息。不会同步回复、附件或工具结果。" :
              "只保存明确要求记住的短句，其他内容仅用于查找记忆。"}</span></span>
        </label>
        {soul.share_global && <label className="flex items-start gap-3">
          <Switch className="mt-1 shrink-0" checked={shared} onCheckedChange={setShared}/>
          <span className="text-sm">也能读取「关于我」<span className={cn(help, "block")}>默认只读取这个角色的专属记忆。</span></span>
        </label>}
        <div className="space-y-2 rounded-xl border bg-card/70 p-3">
          <label className="block text-sm font-medium">工作区项目
            <select className="mt-1.5 block h-9 w-full rounded-lg border bg-card px-2 font-normal" value={project?.id || ""}
              onChange={e => { setProject(e.target.value); setUpdate(false); }}>
              <option value="">不接入项目</option>
              {allowed.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </label>
          <ErrorNote error={projects.error}/>
          {project ? <>
            <p className={help}>将向这个工作区提供当前阶段、任务和近期项目笔记。项目权限与相处记忆分开。</p>
            {editable ? <label className="flex items-center gap-3 text-sm">
              <Switch checked={updateProject} onCheckedChange={setUpdate}/>允许在 DSH 面板手动更新进度和交接
            </label> : <p className="text-xs text-primary">角色对该项目只有读取权限</p>}
          </> : <p className={help}>只列出该角色能读的项目。可在<button type="button" className="mx-1 text-primary underline" onClick={() => go("projects")}>项目 → 协作权限</button>中添加。</p>}
        </div>
        {scopeTip && <p role="status" className="rounded-lg bg-primary/10 px-3 py-2 text-sm">{scopeTip}</p>}
        <p className={cn(help, "flex items-start gap-2")}><LockKeyhole size={15} className="mt-1 shrink-0"/>
          个人记忆{write ? "可读写" : "只读"} · 仅限本人工作区。记忆可能随上下文发给 DSH 使用的模型，并保留在会话历史里。{overview.remote_mode && "请在 DSH 可访问的 HTTPS 地址使用。"}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={act.busy} onClick={() => void issue()}>生成一次性连接码</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setForm(false)}>返回</Button>
        </div>
      </div> : <Button type="button" variant="outline" onClick={() => go("new-soul")}>先创建一个角色</Button>)}
      {pair && (rechecking
        ? <p className={help} role="status">{error ? "暂时无法核对连接码，请刷新 DSH 连接。" : "正在核对连接码…"}</p>
        : <Invite value={pair} expire={() => { setPair(undefined); void refresh(); }}/>)}
      {links.length > 0 && <div className="space-y-2 border-t pt-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">连接记录</h3>
          <Button type="button" size="sm" variant="ghost" aria-label="刷新 DSH 连接" onClick={() => void refresh()}><RefreshCw/></Button>
        </div>
        {links.map(row => <div key={row.token_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card p-3 ring-1 ring-border">
          <div className="min-w-0 space-y-1">
            <div className="break-all text-sm font-medium">{row.label.replace(/^DSH · /, "")} · {row.soul_name}</div>
            <p className={help}>{dshModes[row.mode]} · {row.can_write ? "可读写" : "只读"}{row.include_global && " · 含关于我"}</p>
            {row.project_title && <p className={help}>项目 · {row.project_title} · {row.project_write ? "可更新" : "只读"}</p>}
            <p className="text-xs text-primary">{dshReceipt(row)}{(row.last_capture_at || row.last_recall_at) && " · " + fmtTime([row.last_capture_at ?? "", row.last_recall_at ?? ""].sort()[1])}</p>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={act.busy} onClick={() => void revoke(row)}>
            <Unplug/>{row.state === "paired" ? "撤销授权" : "移除连接码"}</Button>
        </div>)}
      </div>}
    </div>}
  </section>;
}
