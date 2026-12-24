export type UpdateState = { current: string; watch: boolean; latest: string | null; newer: boolean; url: string; checked_at: string | null };

/* Once a day is enough, and only for someone who asked to be told. */
export const DAY = 24 * 60 * 60 * 1000;
export const due = (s: UpdateState, now = Date.now()) => s.watch && (!s.checked_at || now - Date.parse(s.checked_at) >= DAY);
export function newsWords(s: UpdateState) {
  if (s.newer) return `有新版本 ${s.latest}`;
  return s.latest ? "已经是最新的" : s.checked_at ? "还没有公开的版本" : "还没有查过";
}
