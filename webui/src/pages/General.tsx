import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Bot, ChevronRight, Cpu, DatabaseBackup, Feather, LifeBuoy, ListChecks, LockKeyhole, Monitor, MoonStar, PlugZap, RotateCw, SlidersHorizontal, Sparkles, Sun, type LucideIcon } from "lucide-react";
import { lockSession } from "../access";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { Block, ErrorNote, Frame, Loading, type FrameTab } from "../bits";
import { SpacePicker } from "../components/SpacePicker";
import { startupChoice, type GeneralSettings, type StartupMode } from "../lib/general";
import { useApp } from "../store";
import Help from "./Help";
import "./general.css";

const SettingsPanel = lazy(() => import("./Settings"));
const tabs: FrameTab[] = [
  { key: "general", label: "常规与外观", icon: <SlidersHorizontal/>, to: "general" },
  { key: "models", label: "AI 模型", icon: <Cpu/>, to: "settings" },
  { key: "plain", label: "去 AI 腔", icon: <Feather/>, to: "settings/plain" },
  { key: "rules", label: "整理规则", icon: <ListChecks/>, to: "settings/rules" },
  { key: "data", label: "备份与用量", icon: <DatabaseBackup/>, to: "settings/data" },
  { key: "help", label: "帮助", icon: <LifeBuoy/>, to: "settings/help" },
];

const hosts = { windows: "Windows 常用版", preview: "独立试用", source: "本地服务", server: "服务器版" };
const notes = {
  windows: "关闭网页后继续运行。双击托盘图标打开，右键可退出。",
  preview: "试用记忆单独保存。登录自启和外部应用配对可在 Windows 常用版设置。",
  source: "请保持启动 Anima 的进程运行。登录自启可在 Windows 常用版设置。",
  server: "关闭浏览器不影响服务器。启动和停止由服务器管理。",
};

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

const themes = [["light", "浅色", Sun], ["dark", "深色", MoonStar]] as const;
const sizes = [["standard", "标准"], ["large", "舒适大字"]] as const;

function Appearance() {
  const { prefs, setPrefs } = useApp();
  return <>
    <Block title="空间模式" hint="决定侧边栏先放什么。其他入口收在「更多工具」里，随时能换。"><SpacePicker/></Block>
    <Block title="外观">
      <div className="theme-pair" role="group" aria-label="主题">
        {themes.map(([key, title, Icon]) => <button key={key} aria-pressed={prefs.theme === key} data-theme-choice={key}
          onClick={() => setPrefs({ theme: key })}>
          <span aria-hidden="true"><i/><i/><i/></span><Icon aria-hidden="true"/>{title}
        </button>)}
      </div>
      <div className="text-sizes" role="group" aria-label="文字大小">
        {sizes.map(([key, title]) => <button key={key} aria-pressed={prefs.text === key} data-size={key} onClick={() => setPrefs({ text: key })}>
          <b aria-hidden="true">文</b>{title}</button>)}
      </div>
      <p className="general-hint">这些偏好只保存在当前浏览器。</p>
    </Block>
  </>;
}

function Connections({ host, connections: c }: GeneralSettings) {
  if (host === "preview") return <Block title="试用范围">
    <p className="general-hint">这里不会改动你日常使用的应用。可以先新建伙伴、聊上几句，再看看 TA 怎么记住你。</p>
    <Row title="新建伙伴" icon={Feather} to="new-soul"/>
  </Block>;
  return <Block title="应用连接">
    <Row icon={PlugZap} title="DeepSeek Harness" hint={c.dsh ? "已配对 " + c.dsh : "去配对"} to="vessels/dsh"/>
    <Row icon={Bot} title="AstrBot" hint={c.astrbot ? "已配对 " + c.astrbot : "去配对"} to="vessels/astrbot"/>
    <Row icon={Monitor} title={host === "server" ? "其他应用" : "本机应用"} hint={c.managed ? "已配置 " + c.managed : "管理连接"} to="vessels"/>
    <p className="general-hint">数量是有效授权数，应用不一定在线。</p>
  </Block>;
}

export default function General() {
  const { route } = useApp();
  const section = route.page === "settings" ? route.section : undefined;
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

  const active = section ?? "general";
  return <Frame title="系统设置" tabs={tabs} active={active}
    actions={!section && <div className="general-refresh">
      {checked && !error && <small>{checked} 检查</small>}
      <Button variant="ghost" size="sm" onClick={refresh} disabled={busy}><RotateCw aria-hidden="true"/>{busy ? "同步中" : "刷新状态"}</Button>
    </div>}>
    <div className="page page-body">
      {!section && <>
        <ErrorNote error={error}/>
        {!info && !error && <Loading>正在读取运行状态…</Loading>}
        {info && <section className="general-status" aria-label="运行状态">
          <img src="/anima.svg" alt="" width={52} height={52}/>
          <div>
            <h2><i data-stale={!!error}/>{error ? "请重新核对状态" : info.host === "server" ? "服务器运行中" : "Anima 正在运行"}</h2>
            <p>{notes[info.host]}</p>
          </div>
          <small>{hosts[info.host]} v{info.version}</small>
        </section>}
        <div className="split">
          <div>
            {info?.host === "windows" && <Block title="启动"><Startup value={info.startup} busy={busy || !!error} change={change}/></Block>}
            <Appearance/>
          </div>
          <aside>
            {info && !error && <Connections {...info}/>}
            <Block title="其他">
              <Row icon={Sparkles} title="新手引导" to="setup"/>
              <Row icon={LifeBuoy} title="帮助和反馈" to="settings/help"/>
              <button className="general-link" onClick={() => void lockSession()}><LockKeyhole/><span>锁定当前窗口</span></button>
            </Block>
          </aside>
        </div>
      </>}
      {section === "help" && <Help/>}
      {/* Mounted for every tab, so an unfinished model form is never lost. */}
      <Suspense fallback={section && section !== "help" ? <Loading>正在打开设置…</Loading> : null}><SettingsPanel section={section}/></Suspense>
    </div>
  </Frame>;
}
