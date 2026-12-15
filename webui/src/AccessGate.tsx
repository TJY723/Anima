import { useEffect, useState, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import { loginWithToken, openSession, resumeAfterRestore, type RestartReceipt } from "./access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initial = openSession().catch(() => false);

export default function AccessGate({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<boolean>();
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState(false);
  const [restoring, setRestoring] = useState(false);
  useEffect(() => {
    let current = true;
    void initial.then(ok => { if (current) setOpen(ok); });
    const lock = () => { setToken(""); setMessage(""); setOpen(false); };
    const restart = async (event: Event) => {
      setRestoring(true);
      const resumed = await resumeAfterRestore((event as CustomEvent<RestartReceipt>).detail).catch(() => false);
      if (!current) return;
      setOpen(resumed); setRestoring(false);
      if (!resumed) setMessage("未能自动重新连接，请从托盘打开 Anima，在备份与恢复中检查结果。");
    };
    window.addEventListener("anima-lock", lock);
    window.addEventListener("anima-restart", restart);
    return () => {
      current = false;
      window.removeEventListener("anima-lock", lock);
      window.removeEventListener("anima-restart", restart);
    };
  }, []);
  useEffect(() => {
    if (open !== false) return;
    void fetch("/api/health", { redirect: "error" })
      .then(res => res.json()).then(data => setRemote(data.remote_mode))
      .catch(() => setMessage("服务暂时没有响应。请重新打开 Anima。"));
  }, [open]);
  const login = async () => {
    setBusy(true);
    try {
      await loginWithToken(token.trim());
      setMessage(""); setToken(""); setOpen(true);
    } catch {
      setMessage(remote ? "配对码无效或已过期。请在服务器上重新获取，或检查管理令牌。" :
        "无法打开，请检查管理令牌和服务状态。");
    } finally { setBusy(false); }
  };
  if (restoring) return <main className="anima-shell grid min-h-dvh place-items-center bg-background p-6" role="status">
    <div className="text-center">
      <img src="/anima.svg" width={74} height={74} className="soul-mark mx-auto mb-6 motion-safe:animate-pulse" alt="Anima" />
      <h1 className="text-xl font-medium">正在切换记忆库</h1>
      <p className="mt-3 text-sm text-muted-foreground">正在保留恢复点并重新打开 Anima，请稍候。</p>
    </div>
  </main>;
  if (!window.isSecureContext) return <main className="anima-shell grid min-h-dvh place-items-center p-6">
    <section className="max-w-sm space-y-4 text-center">
      <img src="/anima.svg" width={72} height={72} alt="Anima" className="mx-auto" />
      <h1 className="text-xl font-semibold">请用安全连接打开</h1>
      <p className="text-sm leading-7 text-muted-foreground">请通过 HTTPS 访问服务器，或使用 SSH 隧道连接到本机的 127.0.0.1。请勿在此地址输入凭据。</p>
    </section>
  </main>;
  if (open === undefined) return null;
  if (open) return children;
  return (
    <main className="anima-shell grid min-h-dvh place-items-center bg-background p-6">
      <div className="w-full max-w-[410px] text-center">
        <img src="/anima.svg" width={84} height={84} className="soul-mark mx-auto mb-6" alt="Anima" />
        <h1 className="text-2xl font-semibold tracking-tight">记忆空间已锁定</h1>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          {remote ? "从服务器获取一次性配对码，连接你的记忆空间。" :
            "双击系统托盘里的 Anima 火焰图标，或从开始菜单重新打开 Anima，即可回到你的记忆空间。"}
        </p>
        <details open={remote} className="mt-6 rounded-2xl border bg-card p-4 text-left">
          <summary className="cursor-pointer text-sm font-medium">{remote ? "连接服务器" : "使用管理令牌打开"}</summary>
          {remote && <div className="mt-3 space-y-2 text-xs leading-6 text-muted-foreground">
            <p>在服务器的 Anima 目录中执行</p>
            <code className="block select-all break-all rounded-lg bg-muted px-2 py-1.5 text-foreground">docker compose exec anima pair</code>
            <p>配对码 5 分钟内有效，仅用一次。自行部署的服务也可以使用管理令牌。</p>
          </div>}
          <form className="mt-4 grid gap-3" onSubmit={e => { e.preventDefault(); void login(); }}>
            <Input aria-label={remote ? "配对码或管理令牌" : "管理令牌"}
              placeholder={remote ? "粘贴配对码或管理令牌" : "输入管理令牌"} type="password" autoComplete="off"
              value={token} onChange={e => setToken(e.target.value)} />
            <Button type="submit" disabled={!token.trim() || busy}><LockKeyhole />{busy ? "验证中…" : "打开记忆空间"}</Button>
          </form>
        </details>
        {message && <p role="alert" className="mt-3 text-sm text-destructive">{message}</p>}
        {!remote && <p className="mt-5 text-xs text-muted-foreground">从源码启动时，在服务窗口按回车重新打开。</p>}
      </div>
    </main>
  );
}
