import { useEffect, useRef, useState } from "react";
import { Cable, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { forgetSession } from "../access";
import { Block } from "../bits";
import { checkConnection, serviceKind, type ConnectionState } from "../lib/serviceConnection";
import { useApp } from "../store";
import "./serviceConnection.css";

const notices = {
  offline: "无法连接。请检查网络和 Anima 服务是否还在运行，再试一次。",
  changed: "身份、记忆库或运行方式变了。请先停止编辑，核对地址后锁定当前窗口并重新授权。",
  invalid: "无法确认当前服务的身份信息。请核对地址和服务版本。",
  denied: "当前会话没有管理权限。请从受信任的服务重新授权。",
  cancelled: "服务响应超时。请检查连接后重试。",
};

type Result = { state: Exclude<ConnectionState, "expired">; at: string };

export default function ServiceConnection() {
  const { overview } = useApp();
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const cancel = () => {
      active.current?.abort();
      active.current = null;
    };
    const offline = () => {
      cancel();
      setBusy(false);
      setResult({ state: "offline", at: "" });
    };
    window.addEventListener("offline", offline);
    window.addEventListener("anima-lock", cancel);
    return () => {
      cancel();
      window.removeEventListener("offline", offline);
      window.removeEventListener("anima-lock", cancel);
    };
  }, []);

  async function verify() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(undefined);
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const state = await checkConnection(overview, controller.signal);
      if (active.current !== controller) return;
      if (state === "expired") return forgetSession();
      setResult({ state, at: new Date().toLocaleTimeString() });
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return <Block title="当前服务" className="service-connection" action={
    <Button variant="outline" disabled={busy} onClick={() => void verify()}>
      {busy ? <RotateCw aria-hidden="true"/> : <Cable aria-hidden="true"/>}{busy ? "正在检查…" : "检查连接"}
    </Button>
  }>
    <p className="service-address"><b>{serviceKind(overview)}</b><code>{location.origin}</code></p>
    <div className="service-result" role="status" aria-live="polite" data-warning={!!result && result.state !== "ok"}>
      {busy ? "正在核对当前窗口的授权和记忆库…" : !result ? "检查只访问当前地址，核对本窗口的授权和记忆库。"
        : result.state === "ok" ? result.at + " 已连接，当前身份和记忆库与页面载入时一致。" : notices[result.state]}
    </div>
    <p>在另一台设备打开同一服务，授权同一身份并选择同一伙伴，就能继续已保存的聊天。草稿留在原窗口。</p>
    <details>
      <summary>切换服务与重新授权</summary>
      <p>桌面本机库、独立试用库和服务器库各自保存数据，不会自动合并。切换前先保留草稿，必要时到<a className="text-link" href="#/settings/data">备份与用量</a>下载整库备份。</p>
      <ol>
        <li>在上方选择「锁定当前窗口」。在新窗口手动打开可信服务，别复制含登录信息的链接，也别把当前凭据交给新地址。</li>
        <li><b>桌面版</b>　双击目标电脑托盘里的 Anima 火焰，或从开始菜单打开。源码启动时，在对应的服务窗口按回车。</li>
        <li><b>服务器版</b>　通过 HTTPS 或本机 SSH 隧道打开目标服务。在目标服务器的 Compose 目录执行 <code>docker compose exec anima pair</code>，在「连接服务器」输入新配对码。5 分钟内有效，只能用一次。应用和插件要单独授权。</li>
      </ol>
    </details>
  </Block>;
}
