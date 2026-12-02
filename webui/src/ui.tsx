import { useCallback, useEffect, useState, type ReactNode } from "react";

// ---------------------------------------------------------------- labels

export const REALM: Record<string, string> = { reality: "现实", character_self: "角色自我" };
export const realmLabel = (r: string) => REALM[r] ?? (r.startsWith("fiction:") ? `虚构 · ${r.slice(8)}` : r);

export const EPISTEMIC: Record<string, string> = {
  user_confirmed: "用户确认",
  user_stated: "用户陈述",
  ai_inferred: "AI 推断",
  speculative: "猜测",
};

export const TEMPORAL: Record<string, string> = {
  timeless: "长期",
  planned: "计划中",
  ongoing: "进行中",
  completed: "已完成",
  expired: "已过期",
};

export const NS_KIND: Record<string, string> = {
  global: "公用",
  character: "专属",
  character_self: "自我",
  project: "项目",
  session: "会话",
};

export const ROLE: Record<string, string> = {
  user: "我",
  assistant: "角色",
  system: "旁白 / 系统",
  skip: "跳过不导入",
  merge: "并入上一条",
};

export const FORMAT: Record<string, string> = {
  chatgpt: "ChatGPT 导出",
  sillytavern: "SillyTavern 聊天 (.jsonl)",
  json: "通用 JSON",
  text: "纯文本（说话人：内容）",
};

export function fmtTime(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${date} ${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

// ---------------------------------------------------------------- hooks

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await run());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Wraps an async action with busy + error state for buttons and forms. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

// ---------------------------------------------------------------- components

export function Chip({ children, tone = "neutral", title }: { children: ReactNode; tone?: string; title?: string }) {
  return (
    <span className={`chip chip-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function ErrorNote({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <div className="note note-error" role="alert">{error}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

/** A destructive button that asks for a second click instead of a blocking browser dialog. */
export function ConfirmButton({ label, confirmLabel, onConfirm, disabled }: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed)
    return (
      <button className="btn btn-ghost btn-danger" disabled={disabled} onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  return (
    <span className="confirm">
      <span className="confirm-text">{confirmLabel}</span>
      <button className="btn btn-danger-solid" onClick={() => { setArmed(false); onConfirm(); }}>确定</button>
      <button className="btn btn-ghost" onClick={() => setArmed(false)}>取消</button>
    </span>
  );
}

export function StatusChips({ m }: { m: { realm: string; epistemic: string; temporal: string; pinned?: number; locked?: number } }) {
  return (
    <>
      <Chip tone={m.realm === "reality" ? "blue" : m.realm === "character_self" ? "violet" : "amber"}>{realmLabel(m.realm)}</Chip>
      <Chip tone={m.epistemic === "ai_inferred" || m.epistemic === "speculative" ? "amber" : "neutral"}>
        {EPISTEMIC[m.epistemic] ?? m.epistemic}
      </Chip>
      <Chip tone={m.temporal === "expired" ? "muted" : "neutral"}>{TEMPORAL[m.temporal] ?? m.temporal}</Chip>
      {m.pinned ? <Chip tone="blue" title="每次对话都会带上">常驻</Chip> : null}
      {m.locked ? <Chip tone="dark" title="自动整理不会修改">已锁定</Chip> : null}
    </>
  );
}
