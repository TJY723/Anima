import { ask } from "@/components/Ask";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FileUp,
  Flame,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Unplug,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api, type Agent, type AppToken, type DetectedVessel, type InfuseResult } from "../api";
import { MobileTasks } from "./MobileTasks";
import { AstrBotPanel } from "./AstrBot";
import { DeepSeekHarness } from "./DeepSeekHarness";
import { CapsulePicker } from "../components/CapsulePicker";
import { useProgress } from "../components/MemoryProgress";
import { connectionState } from "../lib/setup";
import { useApp } from "../store";
import { Callout, Empty, ErrorNote, H2, Loading, Page, useAction } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { useBoard } from "../companion/Board";
import { travellerOf, whoGoes } from "../lib/companions";
import { appWords, type BoardApp } from "../lib/board";
import { PLACES, deliveryWords, type Connection } from "../lib/connections";
import { daysAgo, stampOf } from "../lib/time";
import { AppTile } from "../components/AppTile";
import "./connections.css";
import { AGENT_CATEGORY, fmtRel } from "../labels";

type Mode = "local" | "server";
export default function Connect() {
  const { agents, chars, currentSoul, souls, mems, reload, go, overview, route } = useApp();
  const { board, load: loadBoard } = useBoard();
  // One row is open at a time. What was opened stays alive behind, so a pairing code is not lost by looking elsewhere.
  const [open, setOpen] = useState(route.page === "vessels" ? route.app ?? "" : "");
  const [visited, setVisited] = useState<string[]>(open ? [open] : []);
  const [ways, setWays] = useState(overview.remote_mode ? "manual" : "");
  const [cards, setCards] = useState<Connection[]>([]);
  const [vessels, setVessels] = useState<DetectedVessel[]>([]);
  const [loadingVessels, setLoadingVessels] = useState(true);
  const [infusingId, setInfusingId] = useState<string | null>(null);

  const [capsuleScope, setCapsuleScope] = useState<string>("global");
  const { data: live } = useProgress();
  const [sharing, setSharing] = useState<Record<string, boolean>>({});
  // Who each app speaks as, and whether its own instruction file tells it to use the memory.
  const [identity, setIdentity] = useState<Record<string, string>>({});
  const [leaving, setLeaving] = useState<Record<string, boolean>>({});
  const [unguided, setUnguided] = useState<Record<string, boolean>>({});
  const [changing, setChanging] = useState("");

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [mode, setMode] = useState<Mode>("local");
  const [serverUrl, setServerUrl] = useState("https://anima.example.com");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ name: string; platform: string; category: "agent" | "plugin" | "app"; description: string }>({
    name: "",
    platform: "mcp",
    category: "agent",
    description: "",
  });
  const [disabledApps, setDisabledApps] = useState<Agent[]>([]);
  const [tokens, setTokens] = useState<AppToken[]>([]);
  const [issued, setIssued] = useState<AppToken | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string>(agents[0]?.slug ?? "claude-code");
  const act = useAction();

  const loadVessels = useCallback(async () => {
    setLoadingVessels(true);
    try {
      const [list, active, disabled, places] = await Promise.all([
        api.get<DetectedVessel[]>("/vessels/detect"), api.get<AppToken[]>("/tokens"),
        api.get<Agent[]>("/agents", { archived: "true" }), api.get<Connection[]>("/connections"),
      ]);
      setCards(places);
      setDisabledApps(disabled);
      setVessels(list);
      setTokens(active);
    } catch {
      toast.error("无法检查应用连接，请重新检测。");
    } finally {
      setLoadingVessels(false);
    }
  }, []);

  useEffect(() => {
    void loadVessels();
  }, [loadVessels]);

  const show = (id: string) => { setOpen(id); if (id) setVisited(v => v.includes(id) ? v : [...v, id]); };
  const manual = () => { setWays("manual"); window.setTimeout(() => document.getElementById("way-manual")?.scrollIntoView({ block: "start" }), 60); };
  useEffect(() => {
    if (route.page !== "vessels" || !route.app) return;
    if (route.app.startsWith("token:")) { manual(); return; }
    show(route.app);
    const id = route.app;
    const timer = window.setTimeout(() => document.getElementById("app-" + id)?.scrollIntoView({ block: "nearest" }), 80);
    return () => window.clearTimeout(timer);
  }, [route]);

  const traveller = travellerOf(currentSoul, chars);
  const identityOf = (v: DetectedVessel) => whoGoes(v, identity, traveller);
  // What the app wrote down while nobody was there. It can go along to the companion moving in.
  const keptBy = (v: DetectedVessel) => {
    const own = agents.find(a => a.id === v.agent_id)?.namespace_id;
    return own ? mems.filter(m => m.namespace_id === own && !m.locked && m.temporal !== "expired" && m.realm === "reality") : [];
  };
  const infuseVessel = async (v: DetectedVessel) => {
    if (v.id === "astrbot" && !await ask({ title: "这台机器人只有你自己用吗？", note: "通用 MCP 使用同一个应用身份，无法区分聊天者。多人机器人请用上面的 QQ 或微信。", yes: "只有我用，继续" })) return;
    setInfusingId(v.id);
    const who = chars.find(c => c.id === identityOf(v));
    const res = await act.run(() =>
      api.post<InfuseResult>(`/vessels/${v.id}/infuse`, {
        server_url: location.origin,
        ...(who ? { soul_id: who.id, bring: !leaving[v.id] } : { share_global: sharing[v.id] ?? false }),
        guide: !!v.guide_path && !unguided[v.id],
      }),
    );
    if (res && who && sharing[v.id]) await act.run(() => api.patch("/souls/" + who.id, { share_global: true }));
    setInfusingId(null);
    if (res) {
      setChanging("");
      if (res.guide_note) toast.warning("已连接，但没能写入使用说明：" + res.guide_note);
      toast(`${who ? `「${who.name}」可以去 ${v.name} 了` : `${v.name} 已连接`}。重新打开 ${v.name} 后生效${res.backup_path ? "，原来的配置已备份" : ""}`);
      await Promise.all([loadVessels(), loadBoard(), reload()]);
    }
  };

  const refreshGuide = async (v: DetectedVessel) => {
    if (!await act.run(() => api.post(`/vessels/${v.id}/guide`, {}))) return;
    toast(`${v.name} 会主动读写项目进度了，新开一个对话就生效`);
    await loadVessels();
  };

  const uninfuseVessel = async (v: DetectedVessel) => {
    setInfusingId(v.id);
    const res = await act.run(() => api.post<{ removed: boolean; guide_note: string }>(`/vessels/${v.id}/uninfuse`, {}));
    setInfusingId(null);
    if (res) {
      if (res.guide_note) toast.warning("使用说明没能移除：" + res.guide_note);
      toast(res.removed ? `已从 ${v.name} 移除 Anima MCP 配置` : `${v.name} 中未发现 Anima 条目`);
      await Promise.all([loadVessels(), loadBoard(), reload()]);
    }
  };

  const createAgent = async () => {
    const a = await act.run(() =>
      api.post<Agent>("/agents", {
        name: form.name.trim(),
        platform: form.platform,
        category: form.category,
        description: form.description.trim(),
        share_global: false,
      }),
    );
    if (a) {
      toast(`已添加「${a.name}」`);
      setSelectedSlug(a.slug);
      setAdding(false);
      setForm({ name: "", platform: "mcp", category: "agent", description: "" });
      await Promise.all([loadVessels(), loadBoard(), reload()]);
    }
  };

  const toggleGlobal = async (a: Agent, share: boolean) => {
    const res = await act.run(() => api.patch<Agent>(`/agents/${a.id}`, { share_global: share }));
    if (res) {
      toast(share ? `已允许 ${a.name} 读取「关于我」` : `已关闭 ${a.name} 对「关于我」的读取权`);
      await reload();
    }
  };

  const toggleWrite = async (a: Agent, allow: boolean) => {
    if (allow && !await ask({ title: "允许「" + a.name + "」写入「关于我」？", note: "有读取权限的其他应用也能看到新增的记忆。", yes: "允许" })) return;
    const updated = await act.run(() => api.patch<Agent>("/agents/" + a.id, { can_write_global: allow }));
    if (updated) {
      toast(allow ? "已允许写入公用记忆" : "已收回公用写入权限");
      await reload();
    }
  };

  const issueToken = async (a: Agent) => {
    const t = await act.run(() => api.post<AppToken>(`/agents/${a.id}/tokens`, { label: `${a.name} 实时令牌` }));
    if (t) {
      setIssued(t);
      setSelectedSlug(a.slug);
      manual();
      setShowAdvanced(true);
      toast(`已为 ${a.name} 签发令牌（仅显示这一次）`);
      await Promise.all([reload(), loadVessels()]);
    }
  };

  const revoke = async (token: AppToken) => {
    if (!await ask({ title: "撤销「" + token.label + "」？", note: "此令牌将立即失效，保留已保存的记忆。", yes: "撤销", danger: true })) return;
    if (await act.run(() => api.del("/tokens/" + token.id))) {
      if (issued?.id === token.id) setIssued(null);
      toast("已撤销。需要再次使用时，请重新授权。");
      await Promise.all([reload(), loadVessels()]);
    }
  };

  const reactivate = async (id: string, name: string) => {
    if (!await ask({ title: "重新启用「" + name + "」？", note: "保留专属记忆。原令牌和共享权限继续失效，接入时需要重新授权。", yes: "重新启用" })) return;
    const result = await act.run(() => api.post<Agent>("/agents/" + id + "/reactivate"));
    if (result) {
      setSelectedSlug(result.slug);
      setSharing(prev => ({ ...prev, [result.slug]: false }));
      await Promise.all([loadVessels(), loadBoard(), reload()]);
      toast("已恢复「" + result.name + "」的专属空间。选择共享范围后重新连接。");
    }
  };

  const removeAgent = async (a: Agent) => {
    if (!await ask({ title: "停用「" + a.name + "」？", note: "会撤销全部令牌、项目和资料库权限。专属记忆会保留，之后可以重新启用。", yes: "停用", danger: true })) return;
    if (await act.run(() => api.del(`/agents/${a.id}`))) {
      if (issued?.principal_id === a.id) setIssued(null);
      if (capsuleScope === a.id) setCapsuleScope("global");
      toast(`已停用「${a.name}」并吊销其全部令牌`);
      await Promise.all([loadVessels(), loadBoard(), reload()]);
    }
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`已复制${label}`);
    } catch {
      toast("复制失败，请手动选中复制");
    }
  };

  const baseUrl = mode === "local" ? location.origin : serverUrl.replace(/\/+$/, "");
  const tokenVal = issued && agents.find(a => a.id === issued.principal_id)?.slug === selectedSlug &&
    baseUrl === location.origin ? issued.token ?? "anm_你的专属令牌" : "anm_你的专属令牌";
  const slug = selectedSlug || "claude-code";

  const httpSnippet = JSON.stringify(
    {
      mcpServers: {
        anima: {
          url: mode === "local" ? `${baseUrl}/mcp?agent=${slug}&platform=${slug}` : `${baseUrl}/mcp`,
          headers: { Authorization: `Bearer ${tokenVal}` },
        },
      },
    },
    null,
    2,
  );

  const stdioSnippet = JSON.stringify(
    {
      mcpServers: {
        anima: {
          command: "anima",
          args: ["mcp", "--url", baseUrl, "--agent", slug],
          env: { ANIMA_TOKEN: tokenVal },
        },
      },
    },
    null,
    2,
  );

  const restSnippet = `curl -X POST "${baseUrl}/api/v1/remember" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${tokenVal}" \\
  -d '{"agent_slug":"${slug}","platform":"${slug}","scope":"agent","content":"用户偏好简洁直接的代码风格"}'`;


  /* What one app on this computer needs to be joined up. Whether it works is said by its row. */
  const vesselBody = (v: DetectedVessel) => { const busy = infusingId === v.id; return <div className="grid gap-3">
    <p className="place-way">{v.id === "astrbot" ? "这是通用接法，只适合你自己一个人用。要在 QQ 或微信里聊，请用上面的 QQ、微信。" : v.description}</p>
    <div className="flex flex-wrap items-center gap-2">
    {v.transport === "import_export" ? (
      <Button size="sm" variant="outline" className="h-8 w-full text-[14px]" onClick={() => go("import")}>
        <FileUp className="size-3.5" />导入酒馆记录 / 角色卡
      </Button>
    ) : v.archived && v.agent_id ? (
      <Button size="sm" variant="outline" className="w-full" disabled={act.busy}
        aria-label={"重新启用 " + v.name} onClick={() => void reactivate(v.agent_id!, v.name)}>
        <RefreshCw />重新启用
      </Button>
    ) : v.infused && changing !== v.id ? (
      <>
        <span className="w-full text-[13px] font-medium text-primary">
          {/* The row above already says when it was last used. */}
          {!board?.apps.find(a => a.id === v.id)?.last_at && <span className="flex items-center gap-1"><Check className="size-3.5" />{connectionState(live?.clients[v.id])}</span>}
          <span className="mt-0.5 block font-normal text-muted-foreground">
            {v.soul ? v.soul.name + "住在这里" : v.id === "astrbot" ? "用自己的记忆" : "没带伙伴，只用记忆"}{v.guide_path && (v.guided ? " · 会主动使用" : " · 要你提醒才用")}
          </span>
        </span>
        {v.guide_old && <Button size="sm" variant="outline" disabled={busy} title={"只改 " + v.guide_path.split(/[\\/]/).slice(-2).join("/") + " 里 Anima 自己那一段"}
          onClick={() => void refreshGuide(v)}><RefreshCw className="size-3"/>更新使用说明</Button>}
        {v.id !== "astrbot" && <Button size="sm" variant={v.soul ? "ghost" : "default"} disabled={busy} onClick={() => setChanging(v.id)}>{v.soul ? "更改" : "带伙伴过来"}</Button>}
        <Button
          size="sm"
          variant="ghost"
          className=" text-muted-foreground hover:text-destructive"
          disabled={busy}
          onClick={() => void uninfuseVessel(v)}
        >
          <Unplug className="size-3" />解除连接
        </Button>
      </>
    ) : v.can_infuse && v.connection !== "custom" ? (
      v.id !== "astrbot" && !chars.length && identity[v.id] === undefined ?
      <div className="grid w-full gap-2.5 text-[13px] text-muted-foreground">
        <p className="leading-relaxed">先有一个伙伴，再带 TA 去 {v.name}。换到哪个应用，TA 都是同一个。</p>
        <Button size="sm" onClick={() => go("new-soul")}><Plus className="size-3.5"/>新建伙伴</Button>
        <button type="button" className="text-link" onClick={() => setIdentity({ ...identity, [v.id]: "" })}>先不带伙伴，只用记忆</button>
      </div>
      : <div className="grid w-full gap-2.5 text-[13px] text-muted-foreground">
        {v.id !== "astrbot" && chars.length > 0 && <label className="grid gap-1.5">带谁过去
          <select aria-label={"带谁去 " + v.name} value={identityOf(v)}
            className="h-9 w-full rounded-lg border border-input bg-card px-2 text-[14px] text-foreground"
            onChange={e => setIdentity({ ...identity, [v.id]: e.target.value })}>
            {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">不带伙伴，只用记忆</option>
          </select>
        </label>}
        {identityOf(v) && <p className="leading-relaxed">{`在 ${v.name} 里和你说话的就是${chars.find(c => c.id === identityOf(v))?.name}，带着 TA 的性格和你们的记忆。这些内容会经过 ${v.name} 使用的模型。`}</p>}
        {!souls.find(s => s.id === identityOf(v))?.share_global && <label className="flex items-center gap-2">
          <input type="checkbox" checked={sharing[v.id] ?? false}
            onChange={e => setSharing({ ...sharing, [v.id]: e.target.checked })}/>
          {identityOf(v) ? "TA 也能读「关于我」" : "可以读取「关于我」"}
        </label>}
        {identityOf(v) && keptBy(v).length > 0 && <label className="flex items-center gap-2">
          <input type="checkbox" checked={!leaving[v.id]} onChange={e => setLeaving({ ...leaving, [v.id]: !e.target.checked })}/>
          {v.name} 记过的 {keptBy(v).length} 条也交给 TA
        </label>}
        {v.guide_path && <label className="flex items-start gap-2" title={v.guide_path}>
          <input type="checkbox" className="mt-0.5" checked={!unguided[v.id]}
            onChange={e => setUnguided({ ...unguided, [v.id]: !e.target.checked })}/>
          <span>{identityOf(v) ? "让 TA 主动想起你" : "主动使用记忆"}<small className="block break-all text-[12px]">也会主动读写项目进度。在 {v.guide_path.split(/[\\/]/).slice(-2).join("/")} 里加一小段说明，解除连接时移除</small></span>
        </label>}
        <div className="flex gap-2">
          {changing === v.id && <Button size="sm" variant="ghost" onClick={() => setChanging("")}>取消</Button>}
          <Button size="sm" className="flex-1" disabled={busy} onClick={() => void infuseVessel(v)}>
            <Flame className="size-3.5" />{busy ? "正在连接…" : v.connection === "missing" || changing === v.id ? identityOf(v) ? "带 TA 过去" : "只连接记忆" : "重新授权"}
          </Button>
        </div>
      </div>
    ) : (
      <button
        type="button"
        onClick={() => { setSelectedSlug(v.id); setShowAdvanced(true); manual(); }}
        className="text-link"
      >
        手动配置
      </button>
    )}
    </div>
    {v.config_path && <p className="break-all text-[13px] text-faint">{v.config_path}</p>}
  </div>; };
  const setSend = async (card: Connection, on: boolean) => {
    if (!await act.run(() => api.patch("/astrbot/links/" + card.delivery!.token_id, { deliver: on }))) return;
    await loadVessels();
    toast(on ? card.delivery!.soul + "想先开口时，会送到你的 QQ" : "以后只在 Anima 里等你");
  };
  const placeBody = (id: string) => {
    const card = cards.find(c => c.key === id), vessel = vessels.find(v => v.id === id);
    if (id === "qq" || id === "wechat") return <>
      <p className="place-way">{PLACES[id].way}。</p>
      {card?.delivery && <label className="switch-line"><span>TA 先开口时送到 QQ<small>{deliveryWords(card.delivery)}</small></span>
        <Switch aria-label="把想说的话送到 QQ" checked={card.delivery.on} disabled={act.busy} onCheckedChange={v => void setSend(card, v)}/></label>}
      <AstrBotPanel platform={id} legacy={vessels.some(v => v.id === "astrbot" && v.infused)}/></>;
    if (vessel) return vesselBody(vessel);
    return <p className="place-way">这是你手动加的。权限和令牌在下面的「手动接别的应用」里管。<button type="button" className="text-link" onClick={manual}>去看看</button></p>;
  };
  const apps = (overview.preview_mode || overview.remote_mode ? board?.apps.filter(a => a.state !== "off") : board?.apps) ?? [];
  const using = apps.filter(a => a.state !== "off"), idle = apps.filter(a => a.state === "off");
  const others = vessels.filter(v => !apps.some(a => a.id === v.id));
  const row = (a: BoardApp) => { const on = open === a.id; return <li key={a.id} id={"app-" + a.id} data-state={a.state}>
    <button type="button" aria-expanded={on} onClick={() => show(on ? "" : a.id)}>
      <AppTile id={a.id} name={a.name} off={a.state === "off"}/><strong>{a.name}</strong><span>{appWords(a, stampWords)}</span>
      <small>{a.soul && (a.soul.name === a.name ? "没带伙伴，只用记忆" : a.soul.name + "在那边")}</small>
      <em>{on ? "收起" : a.state === "off" ? "接上" : a.state === "fix" ? "重新接" : a.state === "wait" ? "继续" : "管理"}</em></button>
    {a.id !== "deepseek" && visited.includes(a.id) && <div className="place-body" hidden={!on}>{placeBody(a.id)}</div>}
    {/* The grant of DeepSeek Harness lives in this panel only, so the panel is never thrown away. */}
    {a.id === "deepseek" && !overview.preview_mode && <div className="place-body" hidden={!on}><DeepSeekHarness bare active={on}/></div>}
  </li>; };
  const way = (key: string, title: string, note: string, body: ReactNode) => <section id={"way-" + key} className="way">
    <button type="button" aria-expanded={ways === key} onClick={() => setWays(ways === key ? "" : key)}><strong>{title}</strong><span>{note}</span><ChevronDown/></button>
    {ways === key && <div className="way-body">{body}</div>}
  </section>;

  return (
    <Page title="连接应用" desc="在哪儿聊都是同一个 TA。首页的连接状态说的就是这里，点一行就能管理。"
      actions={!overview.preview_mode && !overview.remote_mode && <Button size="sm" variant="ghost" onClick={() => { void loadVessels(); void loadBoard(); }} disabled={loadingVessels}>
        <RefreshCw className={cn(loadingVessels && "animate-spin")}/>重新检测</Button>}>
      <ErrorNote error={act.error}/>
      {issued?.token && (
        <Callout tone="blue" className="mb-5" icon={<KeyRound className="size-4" />}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-foreground">新令牌已签发（仅展示这一次，请及时保存）</div>
              <div className="mt-1 break-all text-[14px] text-foreground">{issued.token}</div>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-7" onClick={() => void copy(issued.token!, "令牌")}>
                <Copy />复制令牌
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setIssued(null)}>
                知道了
              </Button>
            </div>
          </div>
        </Callout>
      )}

      {overview.preview_mode && <Callout tone="blue">这是独立试用，不会碰你电脑上的应用。真正连接请用日常安装的 Anima。</Callout>}
      {!board ? <Loading/> : <>
        {using.length > 0 && <section className="places"><h2>在用的</h2><ul>{using.map(row)}</ul></section>}
        {idle.length > 0 && <section className="places"><h2>还能接的</h2><ul>{idle.map(row)}</ul></section>}
      </>}
      <section className="ways"><h2>别的接法</h2><div className="way-list">
        {way("web", "带一份记忆去网页版 AI", "ChatGPT、Claude、DeepSeek、Gemini 的网页版", <>
            <p className="text-sm leading-relaxed text-muted-foreground">
              把挑选好的记忆复制到 ChatGPT、Claude 或 Gemini。发送前你能看到全部内容，Anima 不会改动那边的账号。
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
              <Select value={capsuleScope} onValueChange={setCapsuleScope}>
                <SelectTrigger aria-label="选择带上的记忆" className="w-full min-w-0 sm:w-[260px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">仅「关于我」</SelectItem>
                  {chars.map(c => <SelectItem key={c.id} value={c.id}>关于我和{c.name}</SelectItem>)}
                  {agents.map(a => <SelectItem key={a.id} value={a.id}>关于我和{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <CapsulePicker principal={capsuleScope === "global" ? undefined : capsuleScope} />
            </div>
        </>)}
        {!overview.preview_mode && way("phone", "从手机发任务", "手机发消息，电脑上的助手去做", <MobileTasks active={tokens.map(t => t.principal_id)} setup={slug => {
              if (slug) setSelectedSlug(slug);
              setShowAdvanced(true); manual();
              requestAnimationFrame(() => document.getElementById("mcp-settings")?.scrollIntoView({ block: "start" }));
            }}/>)}
        {others.length > 0 && !overview.preview_mode && way("rest", "没检测到的应用", others.map(v => v.name).join("、"), <div className="grid gap-6">
          {others.map(v => <div key={v.id}><h3 className="mb-1 font-medium">{v.id === "astrbot" ? "AstrBot（通用 MCP）" : v.name}</h3>{vesselBody(v)}</div>)}</div>)}
        {way("manual", "手动接别的应用", "MCP、令牌和自己的脚本" + (agents.length ? "，已登记 " + agents.length + " 个" : ""), <div className="space-y-6">
          {!adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus/>添加应用</Button>}
          {adding && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createAgent();
              }}
              className="rounded-2xl border p-5"
            >
              <div className="text-[16px] font-semibold">手动添加应用或插件</div>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                适合服务器或自己写的脚本。添加后在下方签发令牌。
              </p>
              <div className="mt-3.5 grid gap-3 sm:grid-cols-3">
                <label className="text-[13px]">
                  <span className="text-muted-foreground">名称</span>
                  <Input
                    className="mt-1"
                    placeholder="例如 Cursor"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </label>
                <label className="text-[13px]">
                  <span className="text-muted-foreground">类型</span>
                  <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v as "agent" | "plugin" | "app" })}>
                    <SelectTrigger className="mt-1 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="agent">AI Agent（编程 / 对话助手）</SelectItem>
                      <SelectItem value="plugin">通用平台插件</SelectItem>
                      <SelectItem value="app">桌面应用（如酒馆 / 客户端）</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <label className="text-[13px]">
                  <span className="text-muted-foreground">平台标识</span>
                  <Input
                    className="mt-1 font-mono text-[13px]"
                    placeholder="claude-code / cursor / mcp"
                    value={form.platform}
                    onChange={(e) => setForm({ ...form, platform: e.target.value })}
                  />
                </label>
              </div>
              <div className="mt-4 flex gap-2">
                <Button size="sm" type="submit" disabled={act.busy || !form.name.trim()}>
                  <Check />添加应用
                </Button>
                <Button size="sm" type="button" variant="ghost" onClick={() => setAdding(false)}>
                  取消
                </Button>
              </div>
            </form>
          )}

          <div>
            <H2 className="mt-0" right={<span className="text-[13px] text-faint">改动权限会影响这个应用的全部令牌</span>}>
              已授权的应用
            </H2>
            {agents.length === 0 ? (
              <Empty title="还没有授权应用">
                {overview.preview_mode || overview.remote_mode ? "可以点上面的「添加应用」，只有获得授权的应用才能使用对应记忆。" :
                  "上面列出的应用点一下就能接，别的可以点「添加应用」。"}
              </Empty>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {agents.map((a) => {
                  return (
                    <div key={a.id} className="flex flex-col justify-between rounded-2xl border p-4">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <SoulAvatar name={a.name} size={36} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[16px] font-medium">{a.name}</span>
                                <span className="text-[13px] text-muted-foreground">{AGENT_CATEGORY[a.category] ?? a.category}</span>
                              </div>
                              <div className="mt-0.5 text-[12px] text-muted-foreground">
                                {a.memory_count} 条记忆 · {fmtRel(a.last_seen_at)}活跃
                              </div>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="size-7 p-0 text-faint hover:text-destructive"
                            title="停用并吊销令牌" aria-label={"停用 " + a.name}
                            onClick={() => void removeAgent(a)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>

                        {a.digest?.summary && (
                          <p className="mt-3 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{a.digest.summary}</p>
                        )}
                      </div>

                      {tokens.some(t => t.principal_id === a.id) && (
                        <details className="mt-3 text-[13px]">
                          <summary className="cursor-pointer font-medium text-primary">
                            管理授权 · {tokens.filter(t => t.principal_id === a.id).length} 个有效令牌
                          </summary>
                          {tokens.filter(t => t.principal_id === a.id).map(t => (
                            <div key={t.id} className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2">
                              <div className="min-w-0">
                                <div className="truncate">{t.label}</div>
                                <div className="text-xs text-muted-foreground">{t.token_prefix} · {t.last_used_at ? fmtRel(t.last_used_at) + "使用" : "尚未使用"}</div>
                              </div>
                              <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void revoke(t)}>撤销</Button>
                            </div>
                          ))}
                        </details>
                      )}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[14px]">
                        <label className="flex items-center gap-2 text-muted-foreground">
                          <Switch checked={a.share_global} onCheckedChange={(v) => void toggleGlobal(a, v)} />
                          可读「关于我」
                        </label>
                        {a.share_global && <label className="flex items-center gap-2 text-muted-foreground">
                          <Switch checked={a.can_write_global} onCheckedChange={(v) => void toggleWrite(a, v)} />
                          允许写入
                        </label>}
                        <div className="flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" className="" onClick={() => void issueToken(a)}>
                            <KeyRound className="size-3" />签发令牌
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className=""
                            onClick={() => go(`memories/owners/${a.id}`)}
                          >
                            看记忆<ArrowRight className="size-3" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {disabledApps.length > 0 && (
            <details className="rounded-xl border p-4 text-sm">
              <summary className="cursor-pointer font-medium">已停用的应用（{disabledApps.length}）</summary>
              <p className="my-3 text-muted-foreground">重新启用后可以找回专属记忆。旧令牌和共享权限继续失效。</p>
              {disabledApps.map(a => <div key={a.id} className="flex items-center justify-between gap-3 border-t py-3">
                <span className="min-w-0 break-all">{a.name} · {a.memory_count} 条专属记忆</span>
                <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reactivate(a.id, a.name)}>重新启用</Button>
              </div>)}
            </details>
          )}

          {/* Collapsible Manual / Remote Server MCP */}
          <div id="mcp-settings" className="rounded-2xl border">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-4 text-left"
            >
              <div>
                <div className="text-[16px] font-medium">手动配置（MCP / REST）</div>
                <div className="mt-0.5 text-[13px] text-muted-foreground">
                  给支持 MCP 的应用、服务器或自己的脚本使用。
                </div>
              </div>
              <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", showAdvanced && "rotate-180")} />
            </button>

            {showAdvanced && (
              <div className="border-t px-5 pb-5 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-[13px]">
                    <span className="text-muted-foreground">应用标识</span>
                    <Input
                      value={selectedSlug}
                      onChange={(e) => setSelectedSlug(e.target.value)}
                      className="h-8 w-[180px] text-[14px]"
                      placeholder="claude-code"
                    />
                    {mode === "server" && (
                      <>
                        <span className="text-muted-foreground">服务器地址</span>
                        <Input
                          value={serverUrl}
                          onChange={(e) => setServerUrl(e.target.value)}
                          className="h-8 w-[260px] text-[14px]"
                          placeholder="https://anima.yourdomain.com"
                        />
                      </>
                    )}
                  </div>

                  <div className="inline-flex rounded-lg bg-muted p-1 text-[13px]">
                    <button
                      onClick={() => setMode("local")}
                      className={cn(
                        "flex items-center gap-1 rounded-md px-3 py-1 transition-colors",
                        mode === "local" ? "bg-card text-foreground" : "text-muted-foreground",
                      )}
                    >
                      <Plug className="size-3" />本机运行
                    </button>
                    <button
                      onClick={() => setMode("server")}
                      className={cn(
                        "flex items-center gap-1 rounded-md px-3 py-1 transition-colors",
                        mode === "server" ? "bg-card text-foreground" : "text-muted-foreground",
                      )}
                    >
                      <Server className="size-3" />服务器模式（HTTPS）
                    </button>
                  </div>
                </div>

                {mode === "server" && (
                  <Callout tone="blue" className="mt-3">
                    自托管请先按服务器指南启动 Docker Compose，通过 HTTPS 访问。用服务器控制台的
                    <code className="mx-1 font-mono">docker compose exec anima pair</code>
                    为浏览器配对。每个客户端使用独立的应用令牌，切勿填写管理凭据。
                  </Callout>
                )}

                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[13px]">
                      <span className="font-medium">方式一 · HTTP MCP（Cursor 等）</span>
                      <Button size="sm" variant="ghost" className="" onClick={() => void copy(httpSnippet, "HTTP MCP 配置")}>
                        <Copy className="size-3" />复制
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed">{httpSnippet}</pre>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[13px]">
                      <span className="font-medium">方式二 · Stdio MCP（Claude Code 等）</span>
                      <Button size="sm" variant="ghost" className="" onClick={() => void copy(stdioSnippet, "Stdio MCP 配置")}>
                        <Copy className="size-3" />复制
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed">{stdioSnippet}</pre>
                  </div>
                </div>

                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-[13px]">
                    <span className="font-medium">方式三 · REST（自定义脚本）</span>
                    <Button size="sm" variant="ghost" className="" onClick={() => void copy(restSnippet, "REST 示例")}>
                      <Copy className="size-3" />复制
                    </Button>
                  </div>
                  <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed">{restSnippet}</pre>
                  <p className="mt-2 text-[12px] text-faint">
                    另有 <code className="font-mono">POST /api/v1/events</code>（实时同步对话并自动后台提取）与{" "}
                    <code className="font-mono">POST /api/v1/recall</code>（支持快速/深度检索与全局快照）。
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>)}
      </div></section>
    </Page>
  );
}
const stampWords = (iso: string) => stampOf(iso) + (daysAgo(iso) === 0 ? " " : "");
