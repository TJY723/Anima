import { ask } from "@/components/Ask";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Copy, Download, ExternalLink, Eye, EyeOff, Link2, LockKeyhole, Plus, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { ErrorNote, Tag, useAction } from "../bits";
import { fmtTime } from "../labels";
import { botAccounts, botBase, botGroups, botModes, botPlatforms, botReceipt, composeBase,
  type BotLink, type BotMode, type BotPlatform, type ChatPerson } from "../lib/astrbot";
import { useApp } from "../store";

const linksPath = "/astrbot/links";
const selectStyle = "mt-1 h-9 min-w-0 w-full rounded-lg border border-input bg-card px-2 text-sm text-foreground";
const tips = "text-[13px] leading-relaxed text-muted-foreground";
type Pairing = { id: string; line: string; until: number };

/* Two things have to be there before pairing makes sense, and both are easy to miss. */
function Prepare({ busy, save, version }: { busy: boolean; save: () => void; version?: string }) {
  return <section className="rounded-xl bg-muted/50 p-3.5" aria-label="先准备好这两样">
    <h3 className="font-medium">先准备好这两样</h3>
    <ol className={cn(tips, "mt-2 grid list-decimal gap-2.5 pl-5")}>
      <li><strong className="font-medium text-foreground">AstrBot 已经能在 QQ 或微信里回话。</strong>它是负责收发消息的机器人程序，要单独安装。没装过的话，先照
        <a className="mx-1 inline-flex items-center gap-0.5 text-primary hover:underline" href="https://docs.astrbot.app" target="_blank" rel="noreferrer">它的教程<ExternalLink className="size-3"/></a>
        把机器人接好，能收到回复再回来。</li>
      <li><strong className="font-medium text-foreground">装好 Anima 的插件。</strong>下载后不用解压，在 AstrBot 的「扩展 → 插件」里选从文件安装，再确认它已启用。
        <Button size="sm" variant="outline" className="mt-2 flex" disabled={busy || !version} onClick={save}><Download/>下载插件{version && " v" + version}</Button></li>
    </ol>
  </section>;
}

function PairingLine({ value, onExpire }: { value: Pairing; onExpire: () => void }) {
  const [reveal, setReveal] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((value.until - now) / 1000));
  useEffect(() => { if (!seconds) onExpire(); }, [seconds, onExpire]);
  const copy = async () => {
    if (Date.now() >= value.until) return onExpire();
    try { await navigator.clipboard.writeText(value.line); toast("已复制配对串，请粘贴到 AstrBot 插件设置"); }
    catch { toast("浏览器没有允许复制。请点眼睛图标查看配对串，再手动复制。"); }
  };
  if (!seconds) return null;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-medium">把配对串交给插件</h3>
      <span className="font-mono text-sm text-primary" aria-label="配对剩余时间">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    </div>
    <p className={tips}>打开 AstrBot 的「扩展 → 插件」，找到「Anima · 聊天记忆」，把整行粘贴到它的配置里，保存后重载。每台机器人保留一行。</p>
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-card p-2">
      {reveal ? <textarea value={value.line} aria-label="一次性配对串" onFocus={e => e.target.select()} readOnly
        className="min-h-16 w-full resize-y break-all rounded-lg bg-muted p-2 font-mono text-xs" /> :
        <span className="min-w-0 flex-1 truncate px-1 font-mono tracking-widest text-faint" aria-label="配对串已隐藏">•••• •••• ••••</span>}
      <Button size="sm" variant="ghost" onClick={() => setReveal(!reveal)} aria-label={reveal ? "隐藏配对串" : "显示配对串"}>
        {reveal ? <EyeOff /> : <Eye />}
      </Button>
      <Button size="sm" onClick={() => void copy()}><Copy />复制配对串</Button>
    </div>
    <p className={tips}>仅可兑换一次，成功后这里会自动更新。请勿发到聊天中。关闭页面后无法再次查看，可撤销并重新生成。</p>
  </div>;
}

export function AstrBotPanel({ legacy }: { legacy: boolean }) {
  const { currentSoul, souls, go, overview, route } = useApp();
  const choices = souls.filter(s => s.soul_type === "character");
  const direct = route.page === "vessels" && route.astrbot;
  const active = choices.find(s => s.id === currentSoul?.id) ?? choices[0];
  const [open, setOpen] = useState(!!direct);
  const [links, setLinks] = useState<BotLink[]>([]);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const generation = useRef(0);
  const openFirstForm = useRef(!!direct);
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [soulId, setSoulId] = useState(active?.id ?? "");
  const [bot, setBot] = useState("");
  const [platform, setPlatform] = useState<BotPlatform>("qq");
  const [address, setAddress] = useState(location.origin);
  const [mode, setMode] = useState<BotMode>("recall");
  const [selected, setSelected] = useState<string[]>([]);
  const [account, setAccount] = useState("");
  const [adding, setAdding] = useState(false);
  const [plugin, setPlugin] = useState<{ filename: string; version: string }>();
  const [confirmId, setConfirmId] = useState(false);
  const [consent, setConsent] = useState(false);
  const [persona, setPersona] = useState(true);
  const [groupText, setGroupText] = useState("");
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const act = useAction();
  const owner = people.find(p => p.is_owner);
  const items = botAccounts(people, platform);
  const chosen = items.filter(a => selected.includes(a.id));
  const friend = chosen.some(a => !a.owner);
  const existingOwner = items.some(a => a.owner);
  const soul = choices.find(s => s.id === soulId);
  const base = botBase(address);
  const already = links.some(l => l.adapter_id === bot.trim() && l.platform === platform && l.state !== "expired");
  const recording = mode !== "recall";
  const groups = platform === "qq" ? botGroups(groupText) : [];
  const needConsent = friend || recording || !!groups?.length;
  const refresh = useCallback(async (includePeople = true) => {
    const id = ++generation.current;
    try {
      const [list, persons] = await Promise.all([
        api.get<BotLink[]>(linksPath),
        includePeople ? api.get<ChatPerson[]>("/people") : undefined,
      ]);
      if (id !== generation.current) return;
      if (openFirstForm.current) {
        openFirstForm.current = false;
        if (!list.length) setStep(1);
      }
      setLinks(list); setRefreshError(null);
      if (persons) setPeople(persons);
      if (pairing) {
        const link = list.find(l => l.token_id === pairing.id);
        if (link?.state !== "pending" || !link.account_ids.length) {
          setPairing(null); setStep(0);
          if (link?.state === "paired" && link.account_ids.length)
            toast("配对成功。用刚才选择的账号发一条私聊，核对下方时间。");
          else toast("配对已结束，需要时可以重新连接。");
        }
      }
    } catch (error) {
      if (id === generation.current) setRefreshError((error as Error).message);
    }
  }, [pairing]);
  useEffect(() => {
    void refresh(open);
    if (!open && !pairing) return () => { ++generation.current; };
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(false);
    }, pairing ? 2200 : 12000);
    return () => { ++generation.current; window.clearInterval(timer); };
  }, [refresh, open, pairing]);

  function start() {
    setSoulId(active?.id ?? ""); setSelected([]); setBot(""); setMode("recall"); setPersona(true); setGroupText("");
    setAddress(location.origin); setAdding(false); setAccount(""); setConfirmId(false);
    setConsent(false); act.setError(null); setStep(1);
  }

  async function bindOwner() {
    if (!owner || !confirmId || !account.trim() || act.busy) return;
    const linked = await act.run(() => api.post<{ id: string }>("/people/" + owner.id + "/accounts",
      { platform, external_id: account.trim(), confirmed: true }));
    if (!linked) return;
    setAccount(""); setConfirmId(false); setAdding(false); setConsent(false);
    setSelected(prev => [...new Set([...prev, linked.id])]);
    await refresh();
    toast("已绑定到本人档案", { duration: 1800 });
  }

  async function issue() {
    if (!soul || !base || !bot.trim() || !chosen.length || !groups || already || act.busy || (needConsent && !consent)) return;
    const started = Date.now();
    const data = await act.run(() => api.post<{ id: string; token: string; expires_in: number }>(
      linksPath + "?pair=true", { soul_id: soul.id, adapter_id: bot.trim(), account_ids: chosen.map(a => a.id), mode, persona, group_ids: groups }));
    if (data) {
      setPairing({ id: data.id, line: "anima1 " + base + " " + data.token, until: started + data.expires_in * 1000 });
      setStep(3);
    }
  }

  async function revoke(link: BotLink) {
    if (!await ask({ title: "撤销「" + link.soul_name + " · " + link.adapter_id + "」的连接？", note: "这台机器人将无法继续使用该授权。已保存的记忆会保留。", yes: "撤销", danger: true })) return;
    if (await act.run(() => api.del("/tokens/" + link.token_id))) {
      await refresh();
      toast("已撤销。请从插件配置移除对应的一行。");
    }
  }

  useEffect(() => {
    if (!open || plugin) return;
    void api.get<{ filename: string; version: string }>("/astrbot/package").then(setPlugin, () => {});
  }, [open, plugin]);
  const savePlugin = () => { if (plugin) void act.run(() => api.download("/astrbot/package/download", plugin.filename)); };

  useEffect(() => {
    if (!pairing) return;
    const timer = window.setTimeout(() => {
      setPairing(null); setStep(0); void refresh();
    }, Math.max(0, pairing.until - Date.now()) + 500);
    return () => window.clearTimeout(timer);
  }, [pairing, refresh]);

  const connected = links.filter(l => l.state === "paired" && l.account_ids.length).length;
  const showBinding = !existingOwner || adding;
  return <section aria-label="QQ 和微信"
    className="mb-6 min-w-0 rounded-2xl bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <img src="/anima.svg" alt="" className="soul-mark size-10 shrink-0 rounded-xl bg-primary/5 p-1.5 ring-1 ring-primary/15"/>
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">QQ 和微信</h2>
          <p className={tips}>{connected ? connected + " 条已配对" + (links.some(l => l.group_ids.length) ? " · 含 QQ 群" : "") : "让伙伴带着性格和记忆，住进你的 QQ 和微信。"}</p>
        </div>
      </div>
      <Button aria-expanded={open} variant={open || connected ? "outline" : "default"} size="sm"
        className="max-[480px]:w-full" disabled={act.busy} onClick={() => {
          if (!open && !links.length && !step) start();
          setOpen(!open);
        }}>
        {open ? <><ChevronDown className="rotate-180"/>收起</> :
          pairing ? "继续配对" : connected || links.length ? "管理 AstrBot" : <><Link2/>连接 AstrBot</>}
      </Button>
    </div>
    {open && <div className="mt-4 grid min-w-0 gap-4 border-t pt-4 text-sm">
      {legacy && <p className={tips}>检测到通用 AstrBot MCP 配置。它不区分聊天者。多人机器人请先在「本机应用」解除通用连接，避免同时注入个人记忆。</p>}
      {refreshError && <div><ErrorNote error={refreshError}/><Button size="sm" variant="outline" onClick={() => void refresh()}>重新加载</Button></div>}
      {!step && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={tips}>更换账号、灵魂或权限时，撤销旧连接后重新配对。</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" disabled={act.busy || !plugin} onClick={savePlugin}><Download/>下载插件{plugin && " v" + plugin.version}</Button>
          <Button size="sm" disabled={act.busy} onClick={start}><Plus/>添加机器人</Button>
        </div>
      </div>}
      {!!step && <div className="grid min-w-0 gap-4">
        <ol className="grid grid-cols-3 gap-1.5" aria-label="连接进度">
          {["选择机器人", "核对权限", "插件配对"].map((label, i) => <li key={label}
            aria-current={step === i + 1 ? "step" : undefined}
            className={cn("flex items-center justify-center gap-1.5 border-b-2 pb-2 text-xs sm:text-sm",
              step > i ? "border-primary text-primary" : "text-muted-foreground")}>
            {step > i + 1 ? <Check className="size-3.5"/> : <span className="font-mono">{i + 1}</span>}{label}
          </li>)}
        </ol>
        {step === 1 && (choices.length ? <>
          <Prepare busy={act.busy} save={savePlugin} version={plugin?.version}/>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="min-w-0">使用哪个灵魂
              <select aria-label="使用哪个灵魂" className={selectStyle} value={soulId} onChange={e => { setSoulId(e.target.value); setConsent(false); }}>
                {choices.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="min-w-0">聊天平台
              <select aria-label="聊天平台" className={selectStyle} value={platform} onChange={e => {
                setPlatform(e.target.value as BotPlatform); setSelected([]); setAccount(""); setBot("");
                setAdding(false); setConfirmId(false); setConsent(false);
              }}>
                <option value="qq">QQ · OneBot 11</option>
                <option value="wechat">微信 · weixin_oc</option>
              </select>
            </label>
          </div>
          <label className="min-w-0">机器人 ID
            <Input className="my-1.5 bg-card" aria-label="机器人 ID" maxLength={96} autoComplete="off"
              value={bot} onChange={e => { setBot(e.target.value); setConsent(false); }} placeholder="粘贴 AstrBot 里这台机器人的唯一 ID" />
            <span className={cn(tips, already && "text-destructive")}>
              {already ? "该 ID 已有连接。请先核对下方记录，撤销旧授权后再配对。" :
                "在 AstrBot 的机器人配置中复制 ID。下一步再填你自己的账号。"}
            </span>
          </label>
          <details className="min-w-0 rounded-xl bg-muted/50 px-3 py-2.5 text-[13px]">
            <summary className="cursor-pointer break-all">插件访问地址
              <span className="ml-2 text-xs text-primary">更改</span>
              <span className="mt-1 block font-mono text-xs sm:ml-3 sm:inline">{address}</span>
            </summary>
            <p className={cn(tips, "my-2")}>普通程序在同一主机运行可沿用本机地址。跨设备请填自己的 Anima HTTPS 根地址。SSH 隧道和容器中的本机地址可能指向不同设备。</p>
            <Input aria-label="插件访问地址" value={address} type="url" autoComplete="off" maxLength={400}
              className="bg-card font-mono text-xs" onChange={e => setAddress(e.target.value)}/>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setAddress(location.origin)}>当前地址</Button>
              {overview.remote_mode && <Button size="sm" variant="outline"
                onClick={() => setAddress(composeBase)}>同一专用 Docker 网络</Button>}
            </div>
            {base === composeBase && <p className={cn(tips, "mt-2")}>仅适合两个容器共享可信的独立网络，服务名为 anima。此网络内使用明文 HTTP。</p>}
            {!base && <p role="alert" className="mt-2 text-destructive">请使用 HTTPS 根地址、本机地址或专用容器地址。去掉路径、账号和参数。</p>}
          </details>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setStep(0)}>取消</Button>
            <Button disabled={!base || !bot.trim() || !soul || already || !owner} onClick={() => setStep(2)}>
              下一步<ArrowRight/>
            </Button>
          </div>
        </> : <div>
          <p className={tips}>需要一个角色来保存与你的相处印象。创建时选「情感陪伴」或「思考搭子」。</p>
          <Button className="mt-3" onClick={() => go("new-soul")}><Plus/>新建灵魂</Button>
        </div>)}
        {step === 2 && <>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">允许哪些人私聊时使用记忆</h3>
              <button className="text-xs text-primary hover:underline" onClick={() => go("people/" + soulId)}>管理人物和账号 →</button>
            </div>
            <p className={cn(tips, "mt-1 break-all")}>{soul?.name} · {botPlatforms[platform]} · {bot.trim()}。未选的账号和陌生人私聊时都会跳过。</p>
            {items.length > 0 && <div className="mt-2 grid max-h-48 gap-1.5 overflow-auto">
              {items.map(a => <label key={a.id} className={cn("flex cursor-pointer items-center gap-2 rounded-xl border p-2.5",
                selected.includes(a.id) ? "border-primary/45 bg-primary/5" : "bg-card")}>
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={selected.includes(a.id)}
                  disabled={act.busy || (chosen.length >= 64 && !selected.includes(a.id))}
                  onChange={e => { setConsent(false); setSelected(e.target.checked ?
                    [...selected, a.id] : selected.filter(x => x !== a.id)); }}/>
                <span className="min-w-0 flex-1 break-all">{a.owner ? "我本人" : a.name}　<span className="font-mono text-xs">{a.external_id}</span></span>
                <span aria-hidden="true"><Tag color={a.owner ? "purple" : "gray"}>{a.owner ? "本人" : "友人"}</Tag></span>
              </label>)}
            </div>}
            {!showBinding && <button className="mt-2 text-[13px] text-primary hover:underline" onClick={() => setAdding(true)}>＋ 绑定另一个本人账号</button>}
            {showBinding && <div className="mt-3 grid gap-2 rounded-xl border bg-card p-3">
              <label>我的{botPlatforms[platform]}账号
                <Input className="mt-1.5" aria-label={"我的" + botPlatforms[platform] + "账号"} autoComplete="off"
                  maxLength={160} inputMode={platform === "qq" ? "numeric" : "text"} disabled={act.busy}
                  placeholder={platform === "qq" ? "填写和机器人聊天的 QQ 号" : "填写适配器给出的发送者 ID"}
                  value={account} onChange={e => { setAccount(e.target.value); setConfirmId(false); }}/>
              </label>
              {platform === "wechat" && <p className={tips}>以 AstrBot 会话里的发送者 ID 为准，微信昵称或微信号可能不同。</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 items-center gap-2 text-[13px]">
                  <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={confirmId}
                    disabled={!account.trim() || act.busy} onChange={e => setConfirmId(e.target.checked)}/>
                  已核对，这是我本人的账号
                </label>
                <Button size="sm" variant="outline" disabled={!confirmId || act.busy} onClick={() => void bindOwner()}>绑定并选中</Button>
              </div>
            </div>}
          </div>
          {platform === "qq" && <label className="min-w-0">也在这些 QQ 群里出现<span className="text-muted-foreground">（可不填）</span>
            <Input className="my-1.5 bg-card" aria-label="QQ 群号" value={groupText} maxLength={600} autoComplete="off"
              placeholder="填群号，多个用空格隔开" disabled={act.busy} aria-invalid={!groups}
              onChange={e => { setGroupText(e.target.value); setConsent(false); }}/>
            <span className={cn(tips, !groups && "text-destructive")}>{groups
              ? "在群里 @ 机器人时生效。群里只会带入标为「可分享」的记忆，不会提到私聊、心情和相处记录。" : "请只填数字群号，最多 32 个。"}</span>
          </label>}
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={persona} disabled={act.busy}
              onChange={e => setPersona(e.target.checked)}/>
            <span>带上{soul?.name}的性格和说话方式<span className={cn(tips, "block")}>接在 AstrBot 原有人设后面。如果那边已经写了别的人设，建议只保留一个。</span></span>
          </label>
          <div className="min-w-0">
            <h3 className="font-medium">允许灵魂做什么</h3>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
              {(Object.keys(botModes) as BotMode[]).map(m => <button key={m} aria-pressed={mode === m}
                className={cn("rounded-lg px-1 py-2 text-xs sm:text-sm", mode === m ? "bg-card font-medium text-primary shadow-sm" : "text-muted-foreground")}
                onClick={() => { setMode(m); setConsent(false); }}>{botModes[m]}</button>)}
            </div>
            <div className={cn(tips, "mt-3 grid gap-1.5")}>
              {mode !== "capture" && <>
                {chosen.some(a => a.owner) && <p><strong className="font-medium text-foreground">与你私聊　</strong>
                  {soul?.share_global ? "可读取该灵魂的专属记忆和「关于我」。" : "只读取该灵魂的专属记忆。"}</p>}
                {friend && <p><strong className="font-medium text-foreground">与友人私聊　</strong>只带入对方的称呼与相处提示。</p>}
                <p>当前消息会发给 Anima，匹配的内容会交给 AstrBot 和它使用的模型。</p>
              </>}
              {recording && <p>保存{groups?.length ? "私聊和群里" : "私聊中"}所选账号的文字和模型回复{!!groups?.length && "，群里其他人说的话不保存"}。开启自动整理后，内容可能发给整理模型。</p>}
            </div>
            {needConsent && <label className="mt-2 flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={consent}
                onChange={e => setConsent(e.target.checked)}/>
              {friend ? "我已征得所选友人的同意，允许以上用途" : recording ? "我同意记录所选账号的聊天文字"
                : "我确认所填的群允许机器人这样回复"}
            </label>}
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" disabled={act.busy} onClick={() => { act.setError(null); setConsent(false); setStep(1); }}><ArrowLeft/>上一步</Button>
            <Button disabled={act.busy || !chosen.length || !groups || (needConsent && !consent) || already}
              onClick={() => void issue()}><LockKeyhole/>生成配对串</Button>
          </div>
        </>}
        {step === 3 && pairing && <PairingLine value={pairing} onExpire={() => {
          setPairing(null); setStep(0); toast("配对有效期已过，请重新生成。");
        }}/>}
      </div>}
      <ErrorNote error={act.error}/>
      {links.length > 0 && <div className="min-w-0 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">连接记录</h3>
          <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void refresh()}><RefreshCw/>刷新状态</Button>
        </div>
        <p className={tips}>{!pairing && links.some(l => l.state === "pending")
          ? "等待插件兑换。如已丢失配对串，请撤销这条记录并重新生成。"
          : "首次配对后，用已选账号发一条普通文字私聊。读写时间来自实际请求。"}</p>
        {links.map(link => {
          const accounts = botAccounts(people, link.platform).filter(a => link.account_ids.includes(a.id));
          return <div key={link.token_id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
            <div className="min-w-0 flex-1 basis-60 space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 break-all font-medium">{link.soul_name} · {botPlatforms[link.platform]} · {link.adapter_id}</span>
                <Tag color={link.state === "expired" || !link.account_ids.length ? "orange" :
                  link.last_recall_at || link.last_capture_at ? "green" : "blue"}>{botReceipt(link)}</Tag>
              </div>
              <details className="break-all text-xs leading-relaxed text-muted-foreground">
                <summary className="cursor-pointer">{botModes[link.mode]} · {accounts.length ?
                  accounts.length + " 个账号" + (link.group_ids.length ? "，" + link.group_ids.length + " 个群" : "") + (link.persona ? " · 带性格" : "") + "　查看范围" : "没有可用账号"}</summary>
                {accounts.map(a => <p key={a.id}>{a.owner ? "本人" : a.name}　<span className="font-mono">{a.external_id}</span></p>)}
                {link.group_ids.map(g => <p key={g}>QQ 群　<span className="font-mono">{g}</span></p>)}
              </details>
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {link.mode !== "capture" && <span>上次读取　{fmtTime(link.last_recall_at)}</span>}
                {link.mode !== "recall" && <span>上次记录　{fmtTime(link.last_capture_at)}</span>}
              </p>
            </div>
            <Button size="sm" variant="outline" aria-label={"撤销 " + link.adapter_id} disabled={act.busy} onClick={() => void revoke(link)}>
              <Unplug/>撤销
            </Button>
          </div>;
        })}
      </div>}
    </div>}
  </section>;
}
