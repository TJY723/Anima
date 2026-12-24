import { useEffect, useState } from "react";
import { ArrowUpRight, MoonStar } from "lucide-react";
import { api } from "../api";
import { useApp } from "../store";
import { stage, type Progress } from "../lib/setup";

export function useProgress(enabled = true, refreshKey = 0) {
  const [data, set] = useState<Progress>();
  const [error, fail] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      try {
        const next = await api.get<Progress>("/first-run/progress");
        if (active) { set(next); fail(""); }
      } catch (e) { if (active) fail((e as Error).message); }
      if (active) timer = setTimeout(tick, document.hidden ? 8000 : 1800);
    }
    void tick();
    return () => { active = false; clearTimeout(timer); };
  }, [enabled, refreshKey]);
  return { data, error };
}

export function MemoryProgress({ data, error, compact = false }: { data?: Progress; error: string; compact?: boolean }) {
  const { go, route } = useApp();
  if (error) return <p role="alert" className="text-sm text-destructive">{error} · 正在重连</p>;
  if (!data) return <p role="status">正在读取整理进度…</p>;
  const { read, percent, label } = stage(data);
  const action = !data.configured && data.remaining ? "settings" : "dream";
  const items = [["长期记忆", data.memories], ["其中偏好", data.preferences], ["待你确认", data.pending]];
  return <section className={"memory-meter " + (compact ? "compact" : "")} aria-label="全库整理进度">
    <div className="flex items-center gap-2"><MoonStar size={17}/><strong role="status">{label}</strong>
      {data.total > 0 && <span className="ml-auto">{percent}%</span>}</div>
    {data.total > 0 && <><progress value={read} max={data.total} aria-label="已整理的消息" />
      <div>可整理的对话已读 {read.toLocaleString()} / {data.total.toLocaleString()} 条消息</div></>}
    <dl>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>全库统计 · 公用记忆 {data.shared} 条</span>
      {route.page !== action && (data.remaining > 0 || data.pending > 0) &&
        <button type="button" onClick={() => go(action)}>{action === "settings" ? "选择整理模型" : "查看整理详情"}<ArrowUpRight size={15}/></button>}
    </div>
  </section>;
}

export function LiveProgress() {
  const progress = useProgress();
  return <MemoryProgress {...progress} />;
}
