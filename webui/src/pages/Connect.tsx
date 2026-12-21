import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  FileUp,
  Flame,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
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
import { Callout, Empty, ErrorNote, H2, Page, mono, useAction } from "../bits";
import { AGENT_CATEGORY, fmtRel, platformLabel } from "../labels";

type Mode = "local" | "server";
type ConnectTab = "apps" | "chat" | "advanced";

export default function Connect() {
  const { agents, chars, reload, go, agentColor, dark, overview, route } = useApp();
  const initialTab: ConnectTab =
    route.page === "vessels" && route.astrbot
      ? "chat"
      : overview.remote_mode
        ? "advanced"
        : "apps";
  const [connectTab, setConnectTab] = useState<ConnectTab>(initialTab);
  const [vessels, setVessels] = useState<DetectedVessel[]>([]);
  const [loadingVessels, setLoadingVessels] = useState(true);
  const [infusingId, setInfusingId] = useState<string | null>(null);

  const [capsuleScope, setCapsuleScope] = useState<string>("global");
  const { data: live } = useProgress();
  const [sharing, setSharing] = useState<Record<string, boolean>>({});

  const [showAdvanced, setShowAdvanced] = useState(true);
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
      const [list, active, disabled] = await Promise.all([
        api.get<DetectedVessel[]>("/vessels/detect"), api.get<AppToken[]>("/tokens"),
        api.get<Agent[]>("/agents", { archived: "true" }),
      ]);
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

  useEffect(() => {
    if (route.page === "vessels" && route.astrbot) setConnectTab("chat");
    else if (route.page === "vessels" && route.dsh) setConnectTab("apps");
  }, [route]);

  const infuseVessel = async (v: DetectedVessel) => {
    if (v.id === "astrbot" && !window.confirm("通用 MCP 使用同一个应用身份，无法区分聊天者。多人机器人请使用上方的「AstrBot 私聊记忆」。确认仅供本人使用，并继续配置 MCP？")) return;
    setInfusingId(v.id);
    const res = await act.run(() =>
      api.post<InfuseResult>(`/vessels/${v.id}/infuse`, {
        server_url: location.origin,
        share_global: sharing[v.id] ?? false,
      }),
    );
    setInfusingId(null);
    if (res) {
      toast(
        res.backup_path
          ? `已配置 ${v.name}，原文件已备份。请重新打开应用。`
          : `已向 ${v.name} 写入连接配置，重新打开应用即可生效`,
      );
      await Promise.all([loadVessels(), reload()]);
    }
  };

  const uninfuseVessel = async (v: DetectedVessel) => {
    setInfusingId(v.id);
    const res = await act.run(() => api.post<{ removed: boolean }>(`/vessels/${v.id}/uninfuse`, {}));
    setInfusingId(null);
    if (res) {
      toast(res.removed ? `已从 ${v.name} 移除 Anima MCP 配置` : `${v.name} 中未发现 Anima 条目`);
      await Promise.all([loadVessels(), reload()]);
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
      toast(`已登记容器「${a.name}」`);
      setSelectedSlug(a.slug);
      setAdding(false);
      setForm({ name: "", platform: "mcp", category: "agent", description: "" });
      await Promise.all([loadVessels(), reload()]);
    }
  };

  const toggleGlobal = async (a: Agent, share: boolean) => {
    const res = await act.run(() => api.patch<Agent>(`/agents/${a.id}`, { share_global: share }));
    if (res) {
      toast(share ? `已允许 ${a.name} 感知「关于我」` : `已关闭 ${a.name} 对「关于我」的感知`);
      await reload();
    }
  };

  const toggleWrite = async (a: Agent, allow: boolean) => {
    if (allow && !window.confirm("允许「" + a.name + "」写入「关于我」？有读取权限的其他应用也能看到新增的记忆。")) return;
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
      setConnectTab("advanced");
      setShowAdvanced(true);
      toast(`已为 ${a.name} 签发令牌（仅显示这一次）`);
      await Promise.all([reload(), loadVessels()]);
    }
  };

  const revoke = async (token: AppToken) => {
    if (!window.confirm("撤销「" + token.label + "」？此令牌将立即失效，保留已保存的记忆。")) return;
    if (await act.run(() => api.del("/tokens/" + token.id))) {
      if (issued?.id === token.id) setIssued(null);
      toast("已撤销。需要再次使用时，请重新授权。");
      await Promise.all([reload(), loadVessels()]);
    }
  };

  const reactivate = async (id: string, name: string) => {
    if (!window.confirm("重新启用「" + name + "」？保留专属记忆。原令牌和共享权限继续失效，接入时需要重新授权。")) return;
    const result = await act.run(() => api.post<Agent>("/agents/" + id + "/reactivate"));
    if (result) {
      setSelectedSlug(result.slug);
      setSharing(prev => ({ ...prev, [result.slug]: false }));
      await Promise.all([loadVessels(), reload()]);
      toast("已恢复「" + result.name + "」的专属空间。选择共享范围后重新连接。");
    }
  };

  const removeAgent = async (a: Agent) => {
    if (!window.confirm("停用「" + a.name + "」并撤销全部令牌、项目和资料库权限？专属记忆会保留，之后可以重新启用。")) return;
    if (await act.run(() => api.del(`/agents/${a.id}`))) {
      if (issued?.principal_id === a.id) setIssued(null);
      if (capsuleScope === a.id) setCapsuleScope("global");
      toast(`已停用「${a.name}」并吊销其全部令牌`);
      await Promise.all([loadVessels(), reload()]);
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

  const detectedCount = vessels.filter((v) => v.detected).length;
  const connectedCount = vessels.filter((v) => v.infused).length;

  return (
    <Page
      title="连接应用"
      desc="按使用场景选择接入方式。每个应用都有独立的记忆空间和可随时撤销的令牌。"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => go("import")}>
            <FileUp />导入历史聊天
          </Button>
          <Button size="sm" onClick={() => { setConnectTab("advanced"); setAdding(true); }}>
            <Plus />手动添加应用
          </Button>
        </div>
      }
    >
      <ErrorNote error={act.error} />

      {/* Clean 3-Tab Hub + Compact Status Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1" role="tablist" aria-label="接入方式分类">
          {[
            { id: "apps" as const, label: "常用软件", count: detectedCount ? `${connectedCount}/${detectedCount}` : undefined },
            { id: "chat" as const, label: "聊天与网页端" },
            { id: "advanced" as const, label: "高级与令牌", count: agents.length ? `${agents.length}` : undefined },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={connectTab === t.id}
              onClick={() => setConnectTab(t.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-[14px] font-medium transition-colors",
                connectTab === t.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{t.label}</span>
              {t.count && <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] tabular-nums">{t.count}</span>}
            </button>
          ))}
        </div>
        {!overview.preview_mode && !overview.remote_mode && (
          <Button size="sm" variant="outline" className="h-9 text-[12.5px]" onClick={() => void loadVessels()} disabled={loadingVessels}>
            <RefreshCw className={cn("size-3.5", loadingVessels && "animate-spin")} />重新检测本机应用
          </Button>
        )}
      </div>

      {issued?.token && (
        <Callout tone="blue" className="mb-5" icon={<KeyRound className="size-4" />}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-foreground">新令牌已签发（仅展示这一次，请及时保存）</div>
              <div className="mt-1 break-all font-mono text-[12.5px] text-foreground">{issued.token}</div>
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

      {/* Keep the grant in this page only. The panel unmounts the code field while away. */}
      {!overview.preview_mode && <DeepSeekHarness active={connectTab === "apps"}/>}
      {connectTab === "apps" && (
        <div className="space-y-6">
          {overview.preview_mode || overview.remote_mode ? (
            <Callout tone="blue">
              {overview.preview_mode ? "独立试用不会扫描或修改日常应用配置。可切换到「聊天与网页端」生成网页灵魂胶囊，或在「高级与令牌」体验手动配置。" :
                "自托管模式无法自动配置你的电脑。请切换到「高级与令牌」为各客户端签发独立令牌。"}
            </Callout>
          ) : (
            <div>
              <H2
                className="mt-2"
                right={<span className="text-[12.5px] text-faint">写入配置前会自动备份原文件</span>}
              >
                本机检测到的桌面与编程应用（{detectedCount} / {vessels.length}）
              </H2>

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {vessels.map((v) => {
                  const busy = infusingId === v.id;
                  return (
                    <div
                      key={v.id}
                      className={cn(
                        "surface-card flex flex-col justify-between rounded-2xl border p-4 transition-colors",
                        v.infused && "border-primary/45",
                        !v.detected && "opacity-75",
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "inline-block size-2 rounded-full",
                                  v.infused ? "bg-primary" : v.detected ? "bg-[#c78d42] dark:bg-[#e6c286]" : "bg-muted-foreground/40",
                                )}
                              />
                              <span className="text-[15.5px] font-medium">{v.id === "astrbot" ? "AstrBot · 通用 MCP" : v.name}</span>
                            </div>
                            <div className="mt-0.5 text-[12px] text-faint">
                              {v.kind_label} · {v.archived ? "已停用" : v.infused ? "已连接" : v.connection === "legacy" ? "旧版连接，需重新授权" :
                                v.connection === "revoked" ? "授权已失效" : v.connection === "custom" ? "保留自定义配置" :
                                v.detected ? "已检测到" : "本机未检测到"}
                            </div>
                          </div>
                        </div>
                        <p className="mt-2.5 text-[13px] leading-relaxed text-muted-foreground">{v.id === "astrbot" ? "仅适合个人工具调用。QQ 和微信私聊请切到「聊天与网页端」使用按账号配对的专用插件。" : v.description}</p>
                        {v.config_path && (
                          <p className="mt-2 truncate font-mono text-[11px] text-faint" title={v.config_path}>
                            {v.config_path}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
                        {v.transport === "import_export" ? (
                          <Button size="sm" variant="outline" className="h-8 w-full text-[12.5px]" onClick={() => go("import")}>
                            <FileUp className="size-3.5" />导入酒馆记录 / 角色卡
                          </Button>
                        ) : v.archived && v.agent_id ? (
                          <Button size="sm" variant="outline" className="w-full" disabled={act.busy}
                            aria-label={"重新启用 " + v.name} onClick={() => void reactivate(v.agent_id!, v.name)}>
                            <RefreshCw />重新启用
                          </Button>
                        ) : v.infused ? (
                          <>
                            <span className="flex items-center gap-1 text-[12.5px] font-medium text-primary">
                              <Check className="size-3.5" />{connectionState(live?.clients[v.id])}
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-[12px] text-muted-foreground hover:text-destructive"
                              disabled={busy}
                              onClick={() => void uninfuseVessel(v)}
                            >
                              <Unplug className="size-3" />解除连接
                            </Button>
                          </>
                        ) : v.can_infuse && v.connection !== "custom" ? (
                          <div className="grid w-full gap-2.5">
                            <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                              <input type="checkbox" checked={sharing[v.id] ?? false}
                                onChange={e => setSharing({ ...sharing, [v.id]: e.target.checked })}/>
                              同时允许读取「关于我」名片
                            </label>
                            <Button size="sm" className="w-full" disabled={busy} onClick={() => void infuseVessel(v)}>
                              <Flame className="size-3.5" />{busy ? "正在连接…" : v.connection === "missing" ? "一键连接" : "重新授权"}
                            </Button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSlug(v.id);
                              setConnectTab("advanced");
                              setShowAdvanced(true);
                            }}
                            className="text-[12.5px] text-primary hover:underline"
                          >
                            查看手动 MCP 配置 →
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {connectTab === "chat" && (
        <div className="space-y-6">
          {!overview.preview_mode && <AstrBotPanel legacy={vessels.some(v => v.id === "astrbot" && v.infused)}/>}
          {!overview.preview_mode && <MobileTasks active={tokens.map(t => t.principal_id)} setup={slug => {
            if (slug) setSelectedSlug(slug);
            setConnectTab("advanced");
            setShowAdvanced(true);
            requestAnimationFrame(() => document.getElementById("mcp-settings")?.scrollIntoView({ block: "start" }));
          }}/>}
          <section className="surface-card grid gap-4 rounded-2xl border p-5">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              <h2 id="prompt-editor" className="text-[16px] font-semibold">网页端提示词与灵魂胶囊（ChatGPT / Claude / Gemini）</h2>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              给网页版 AI 写长期自定义指令，或为单次对话精选记忆片段。全程由你预览并手动复制，不会自动修改外部账号。
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
              <Select value={capsuleScope} onValueChange={setCapsuleScope}>
                <SelectTrigger aria-label="选择胶囊的记忆范围" className="w-full min-w-0 sm:w-[260px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">仅「关于我」</SelectItem>
                  {chars.map(c => <SelectItem key={c.id} value={c.id}>关于我 + 角色 {c.name}</SelectItem>)}
                  {agents.map(a => <SelectItem key={a.id} value={a.id}>关于我 + 应用 {a.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <CapsulePicker principal={capsuleScope === "global" ? undefined : capsuleScope} />
            </div>
          </section>
        </div>
      )}

      {connectTab === "advanced" && (
        <div className="space-y-6">
          {adding && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createAgent();
              }}
              className="surface-card rounded-2xl border p-5"
            >
              <div className="text-[15.5px] font-semibold">手动添加应用或插件</div>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                适用于远程服务器或自定义脚本。添加后可在下方签发专属令牌。
              </p>
              <div className="mt-3.5 grid gap-3 sm:grid-cols-3">
                <label className="text-[13px]">
                  <span className="text-muted-foreground">名称</span>
                  <Input
                    className="mt-1"
                    placeholder="如 Claude Code / Cursor"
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
                  <Check />创建并生成专属空间
                </Button>
                <Button size="sm" type="button" variant="ghost" onClick={() => setAdding(false)}>
                  取消
                </Button>
              </div>
            </form>
          )}

          <div>
            <H2 className="mt-0" right={<span className="text-[12.5px] text-faint">每个应用有独立的记忆。修改权限会影响该应用的所有令牌。</span>}>
              已登记的应用与令牌（{agents.length}）
            </H2>
            {agents.length === 0 ? (
              <Empty title="还没有登记应用">
                {overview.preview_mode || overview.remote_mode ? "可以点击右上角「手动添加应用」，只有获得授权的应用才能使用对应记忆。" :
                  "可先在「常用软件」一键连接，或点击右上角「手动添加应用」。"}
              </Empty>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {agents.map((a) => {
                  const col = agentColor(a.id);
                  return (
                    <div key={a.id} className="surface-card flex flex-col justify-between rounded-2xl border p-4">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="grid size-9 shrink-0 place-items-center rounded-xl border text-[14px]"
                              style={{ borderColor: col + (dark ? "80" : "99"), color: col }}
                            >
                              <Cpu className="size-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[15.5px] font-medium">{a.name}</span>
                                <span className={cn(mono, "text-faint")}>{AGENT_CATEGORY[a.category] ?? a.category}</span>
                              </div>
                              <div className="mt-0.5 text-[12px] text-muted-foreground">
                                来自 {platformLabel(a.platform)} · 专属记忆 {a.memory_count} 条 · 最近活跃 {fmtRel(a.last_seen_at)}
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
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[12.5px]">
                        <label className="flex items-center gap-2 text-muted-foreground">
                          <Switch checked={a.share_global} onCheckedChange={(v) => void toggleGlobal(a, v)} />
                          可读「关于我」
                        </label>
                        {a.share_global && <label className="flex items-center gap-2 text-muted-foreground">
                          <Switch checked={a.can_write_global} onCheckedChange={(v) => void toggleWrite(a, v)} />
                          允许写入
                        </label>}
                        <div className="flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => void issueToken(a)}>
                            <KeyRound className="size-3" />签发令牌
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[12px]"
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
            <details className="surface-card rounded-xl border p-4 text-sm">
              <summary className="cursor-pointer font-medium">已停用的应用（{disabledApps.length}）</summary>
              <p className="my-3 text-muted-foreground">重新启用后可以找回专属记忆。旧令牌和共享权限继续失效。</p>
              {disabledApps.map(a => <div key={a.id} className="flex items-center justify-between gap-3 border-t py-3">
                <span className="min-w-0 break-all">{a.name} · {a.memory_count} 条专属记忆</span>
                <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reactivate(a.id, a.name)}>重新启用</Button>
              </div>)}
            </details>
          )}

          {/* Collapsible Manual / Remote Server MCP */}
          <div id="mcp-settings" className="surface-card rounded-2xl border">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-4 text-left"
            >
              <div>
                <div className="text-[15px] font-medium">手动 MCP / Stdio / REST 服务器接入配置</div>
                <div className="mt-0.5 text-[12.5px] text-muted-foreground">
                  把 Anima 部署到云服务器，或手动接入其他支持 MCP / HTTP 的插件与客户端。
                </div>
              </div>
              <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", showAdvanced && "rotate-180")} />
            </button>

            {showAdvanced && (
              <div className="border-t px-5 pb-5 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-[13px]">
                    <span className="text-muted-foreground">目标容器标识</span>
                    <Input
                      value={selectedSlug}
                      onChange={(e) => setSelectedSlug(e.target.value)}
                      className="h-8 w-[180px] font-mono text-[12.5px]"
                      placeholder="claude-code"
                    />
                    {mode === "server" && (
                      <>
                        <span className="text-muted-foreground">服务器地址</span>
                        <Input
                          value={serverUrl}
                          onChange={(e) => setServerUrl(e.target.value)}
                          className="h-8 w-[260px] font-mono text-[12.5px]"
                          placeholder="https://anima.yourdomain.com"
                        />
                      </>
                    )}
                  </div>

                  <div className="inline-flex rounded-full border p-0.5 text-[12px]">
                    <button
                      onClick={() => setMode("local")}
                      className={cn(
                        "flex items-center gap-1 rounded-full px-3 py-1 transition-colors",
                        mode === "local" ? "bg-foreground text-background" : "text-muted-foreground",
                      )}
                    >
                      <Plug className="size-3" />本机运行
                    </button>
                    <button
                      onClick={() => setMode("server")}
                      className={cn(
                        "flex items-center gap-1 rounded-full px-3 py-1 transition-colors",
                        mode === "server" ? "bg-foreground text-background" : "text-muted-foreground",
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
                      <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => void copy(httpSnippet, "HTTP MCP 配置")}>
                        <Copy className="size-3" />复制
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed">{httpSnippet}</pre>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[13px]">
                      <span className="font-medium">方式二 · Stdio MCP（Claude Code 等）</span>
                      <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => void copy(stdioSnippet, "Stdio MCP 配置")}>
                        <Copy className="size-3" />复制
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed">{stdioSnippet}</pre>
                  </div>
                </div>

                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-[13px]">
                    <span className="font-medium">方式三 · REST（自定义脚本）</span>
                    <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => void copy(restSnippet, "REST 示例")}>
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
        </div>
      )}
    </Page>
  );
}
