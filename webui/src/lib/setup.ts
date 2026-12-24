export type Receipt = { connected: boolean; recalled: boolean };
export type Progress = {
  total: number; remaining: number; memories: number; preferences: number; shared: number; pending: number;
  configured: boolean; running: boolean; paused: boolean; queued: number; automatic: boolean; failed: boolean;
  clients: Record<string, Receipt>;
};

export function stage(p: Progress) {
  const read = Math.max(0, p.total - p.remaining);
  const percent = p.total ? Math.floor(100 * read / p.total) : 0;
  const label = !p.total ? "还没有待整理的对话"
    : !p.remaining ? "已读完全部对话"
    : p.running ? "正在整理记忆"
    : !p.configured ? "原文已保存，尚未配置整理模型"
    : p.paused ? "整理已暂停"
    : p.automatic && p.queued ? "等待后台整理"
    : p.failed ? "上次整理未完成，请检查模型设置"
    : "有新消息待整理";
  return { read, percent, label };
}

export function connectionState(client?: Receipt) {
  if (client?.recalled) return "已成功读到记忆";
  return client?.connected ? "已连通，等待读取记忆" : "已写入配置，等待应用连接";
}

export function startStep(hasSoul: boolean, saved: string | null) {
  if (!hasSoul) return 0;
  return saved && /^[2-4]$/.test(saved) ? Number(saved) : 1;
}

export function checkedMemory<T extends { id: string }>(hits: T[], savedId?: string): T | undefined {
  return savedId ? hits.find(hit => hit.id === savedId) : hits[0];
}

export function setupState(owner: string, next?: string) {
  try {
    const key = "anima.setup." + owner;
    if (next !== undefined) localStorage.setItem(key, next);
    return localStorage.getItem(key);
  } catch { return null; }
}
