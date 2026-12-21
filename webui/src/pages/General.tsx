import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AppWindow, Bot, LockKeyhole, ChevronRight, DatabaseBackup, Feather, Monitor, MoonStar, Palette, PlugZap, Power, RotateCw,
  SlidersHorizontal, Sun, Waypoints, Wrench, type LucideIcon,
} from "lucide-react";
import { lockSession } from "../access";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api } from "../api";
import { ErrorNote, Loading, Page } from "../bits";
import { startupChoice, type GeneralSettings, type StartupMode } from "../lib/general";
import { useApp } from "../store";
import "./general.css";

const SettingsPanel = lazy(() => import("./Settings"));
const tabPaths = { general: "general", models: "settings", tools: "general/tools" };

const hosts = { windows: "Windows 常用版", preview: "独立试用", source: "本地服务", server: "服务器版" };
const notes = {
  windows: "关闭网页后继续运行。双击托盘图标打开，右键可退出。",
  preview: "试用记忆单独保存。登录自启和外部应用配对可在 Windows 常用版设置。",
  source: "请保持启动 Anima 的进程运行。登录自启可在 Windows 常用版设置。",
  server: "关闭浏览器不影响服务器。启动和停止由服务器管理。",
};

function Section({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
  return <section className="general-panel">
    <h2><Icon aria-hidden="true"/>{title}</h2>{children}
  </section>;
}

function Row({ icon: Icon, title, to, hint }: { icon: LucideIcon; title: string; to: string; hint?: string }) {
  const { go } = useApp();
  return <button className="general-link" onClick={() => go(to)}>
    <Icon aria-hidden="true"/><span>{title}</span>{hint && <small>{hint}</small>}<ChevronRight aria-hidden="true"/>
  </button>;
}

function Startup({ value, busy, change }: {
  value: GeneralSettings["startup"]; busy: boolean; change: (mode: StartupMode) => void;
}) {
  const choice = startupChoice(value);
  if (!choice) return <div role="alert" className="general-notice">
    {value === "foreign"
      ? "同名启动项由其他程序创建或已被修改，原文件已保留。按 Win + R，输入 shell:startup 检查 Anima 快捷方式，再刷新状态。"
      : "无法读取 Windows 启动项。请刷新状态，或从托盘退出后重新打开 Anima。"}
  </div>;
  const { enabled, quiet, needsRepair } = choice;
  return <>
    {needsRepair && <div className="general-notice">
      <p>登录启动项仍指向旧版。更新到当前版本后会保留原来的静默选择。</p>
      <Button variant="outline" size="sm" className="mt-2" disabled={busy}
        onClick={() => change(quiet ? "quiet" : "window")}>修复启动项</Button>
    </div>}
    <label className="general-option">
      <span><b>登录 Windows 后自动启动</b><small id="login-help">仅对当前用户生效。退出后，下次登录仍会启动。</small></span>
      <Switch aria-label="登录 Windows 后自动启动" aria-describedby="login-help" checked={enabled} disabled={busy}
        onCheckedChange={on => change(on ? "quiet" : "off")}/>
    </label>
    <label className="general-option">
      <span><b>静默启动</b><small id="quiet-help">{!enabled ? "开启登录自启时默认生效，手动打开不受影响。"
        : quiet ? "登录后只在托盘运行，不弹出网页。" : "登录后会自动打开 Anima 网页。"}</small></span>
      <Switch aria-label="静默启动" aria-describedby="quiet-help" checked={enabled && quiet}
        disabled={busy || !enabled || needsRepair} onCheckedChange={on => change(on ? "quiet" : "window")}/>
    </label>
    {enabled && <p className="general-tip">若未启动，请检查 Windows「设置 → 应用 → 启动」中的 Anima。</p>}
  </>;
}

function Appearance() {
  const { dark, setDark } = useApp();
  return <Section icon={Palette} title="外观">
    <div className="theme-pair">
      {([false, true] as const).map(night => {
        const Icon = night ? MoonStar : Sun;
        const title = night ? "深色" : "浅色";
        return <button key={title} aria-pressed={dark === night} className={night ? "evening" : "morning"}
          onClick={() => setDark(night)}>
          <span aria-hidden="true"><i/><i/><i/></span><Icon aria-hidden="true"/>{title}
        </button>;
      })}
    </div>
    <p className="general-hint">外观偏好保存在当前浏览器。</p>
  </Section>;
}

function Connections({ host, connections: c }: GeneralSettings) {
  if (host === "preview") return <Section icon={Waypoints} title="试用范围">
    <p className="general-hint">这里不会改动日常客户端。可以先创建角色、试聊，再查看它形成的印象。</p>
    <Row title="伙伴档案" icon={Feather} to="workbench"/>
  </Section>;
  return <Section icon={Waypoints} title="应用连接">
    <Row icon={PlugZap} title="DeepSeek Harness" hint={c.dsh ? "已配对 " + c.dsh : "去配对"} to="vessels/dsh"/>
    <Row icon={Bot} title="AstrBot" hint={c.astrbot ? "已配对 " + c.astrbot : "去配对"} to="vessels/astrbot"/>
    <Row icon={Monitor} title={host === "server" ? "其他应用" : "本机应用"} hint={c.managed ? "已配置 " + c.managed : "管理连接"} to="vessels"/>
    <p className="general-hint">数量表示有效授权，不代表应用在线。</p>
  </Section>;
}

export default function General({ children }: { children?: ReactNode }) {
  const { overview, go, route } = useApp();
  const tab = route.page === "settings" ? "models" : route.page === "general" && route.tools ? "tools" : "general";
  const [info, setInfo] = useState<GeneralSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState("");
  const running = useRef(false);

  const refresh = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      setInfo(await api.get<GeneralSettings>("/general"));
      setChecked(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  async function change(mode: StartupMode) {
    if (!info || running.current || error) return;
    running.current = true;
    setBusy(true);
    try {
      const { startup } = await api.patch<{ startup: StartupMode }>("/general/startup", { mode, expected: info.startup });
      setInfo({ ...info, startup });
      toast.success({ off: "已关闭登录自启", quiet: "登录后会静默启动", window: "登录后会打开 Anima 网页" }[startup]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const conflicts = overview?.stats?.conflict_candidates ?? 0;

  return <Page
    title="系统设置"
    desc="在这里统一管理外观与启动、大模型与费用、整库备份恢复及系统工具。"
    actions={tab === "general" ? <div className="general-refresh">
      {checked && !error && <small>上次检查 {checked}</small>}
      <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>
        <RotateCw aria-hidden="true"/>{busy ? "同步中" : "刷新状态"}
      </Button>
    </div> : undefined}
  >
    <div className="mb-6 inline-flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1" role="tablist" aria-label="系统设置分类">
      {[
        { id: "general" as const, label: "常规与外观", Icon: SlidersHorizontal },
        { id: "models" as const, label: "模型与备份", Icon: DatabaseBackup },
        { id: "tools" as const, label: "更多工具", Icon: Wrench, badge: conflicts > 0 ? conflicts : undefined },
      ].map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => go(tabPaths[t.id])}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-[14px] font-medium transition-colors",
            tab === t.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <t.Icon className="size-4" aria-hidden="true" />
          <span>{t.label}</span>
          {t.badge !== undefined && (
            <span className="rounded-full bg-[#f0b45c]/20 px-1.5 text-[11px] text-[#9c621b] dark:text-[#f0b45c]">{t.badge}</span>
          )}
        </button>
      ))}
    </div>

    {tab === "general" && <>
      <ErrorNote error={error}/>
      {!info && !error && <Loading>正在读取运行状态…</Loading>}
      <div className="general-layout">
        <div>
          {info && <section className="general-runtime" aria-label="运行和启动">
            <div className="general-status">
              <div><small>ANIMA　/　{hosts[info.host]}　v{info.version}</small>
                <h2><i data-stale={!!error}/>{error ? "请重新核对状态" : info.host === "server" ? "服务器运行中" : "本地服务运行中"}</h2>
                <p>{notes[info.host]}</p>
              </div>
              <img src="/anima.svg" alt=""/>
            </div>
            {info.host === "windows" && <div className="general-startup">
              <h2><Power aria-hidden="true"/>启动偏好</h2>
              <Startup value={info.startup} busy={busy || !!error} change={change}/>
            </div>}
          </section>}
          <Appearance/>
        </div>
        <div>
          {info && !error && <Connections {...info}/>}
          <Section title="快捷入口" icon={AppWindow}>
            <button className="general-link" onClick={() => go(tabPaths.models)}>
              <DatabaseBackup aria-hidden="true"/><span>模型接口与整库备份</span><ChevronRight aria-hidden="true"/>
            </button>
            <Row icon={MoonStar} title="自动整理" hint={conflicts > 0 ? conflicts + " 待确认" : undefined} to="dream"/>
            <Row icon={Feather} title="新手引导" to="setup"/>
            <button className="general-link" onClick={() => void lockSession()}><LockKeyhole/><span>锁定当前窗口</span></button>
          </Section>
        </div>
      </div>
    </>}

    <Suspense fallback={tab === "models" ? <Loading>正在加载模型与备份…</Loading> : null}>
      <SettingsPanel active={tab === "models"} />
    </Suspense>

    {tab === "tools" && (
      <div className="rounded-2xl border bg-card p-5 shadow-xs">
        {children}
      </div>
    )}
  </Page>;
}
