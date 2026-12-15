import { useEffect, useState, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import { loginWithToken, openSession } from "./access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initial = openSession().catch(() => false);

export default function AccessGate({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<boolean>();
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState(false);
  useEffect(() => {
    let current = true;
    void initial.then(ok => { if (current) setOpen(ok); });
    const lock = () => { setToken(""); setMessage(""); setOpen(false); };
    window.addEventListener("anima-lock", lock);
    return () => { current = false; window.removeEventListener("anima-lock", lock); };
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
      setMessage("无法打开，请检查管理令牌和服务状态。");
    } finally { setBusy(false); }
  };
  if (open === undefined) return null;
  if (open) return children;
  return (
    <main className="anima-shell grid min-h-dvh place-items-center bg-background p-6">
      <div className="w-full max-w-[410px] text-center">
        <img src="/anima.svg" width={84} height={84} className="soul-mark mx-auto mb-6" alt="Anima" />
        <h1 className="text-2xl font-semibold tracking-tight">记忆空间已锁定</h1>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          {remote ? "请用服务器管理令牌打开你的记忆空间。" :
            "双击系统托盘里的 Anima 火焰图标，或从开始菜单重新打开 Anima，即可回到你的记忆空间。"}
        </p>
        <details open={remote} className="mt-6 rounded-2xl border bg-card p-4 text-left">
          <summary className="cursor-pointer text-sm font-medium">使用管理令牌打开</summary>
          <form className="mt-4 grid gap-3" onSubmit={e => { e.preventDefault(); void login(); }}>
            <Input aria-label="管理令牌" placeholder="输入管理令牌" type="password" autoComplete="off"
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
