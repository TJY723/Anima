/* Where the companion works right now: the apps, and the two kinds of model behind it. */
import type { BackupTrouble } from "./backups";

export type AppState = "fix" | "wait" | "now" | "on" | "new" | "own" | "off";
export type BoardApp = { id: string; name: string; state: AppState; soul: { id: string; name: string } | null;
  read_at: string | null; wrote_at: string | null; last_at: string | null; note: string };
export type BoardModel = { state: "missing" | "untried" | "ok" | "error"; provider: string; model: string; at: string | null; error: string };
export type Board = { apps: BoardApp[]; paused: boolean; backup?: BackupTrouble; models: { talk: BoardModel; search: BoardModel & { done: number; total: number } } };

type When = (iso: string) => string;
export const appRoute = (id: string) => "#/vessels/" + encodeURIComponent(id);

/* What really happened there, never just that a setting exists. */
export function appWords(app: BoardApp, when: When): string {
  switch (app.state) {
    case "fix": return app.note || "需要重新连接";
    case "wait": return app.note || "等你确认配对";
    case "now": return "正在用";
    case "own": return "你自己接的";
    case "off": return "没接";
    case "new": return "接好了，还没用过";
    default: return app.last_at ? when(app.last_at) + (app.wrote_at === app.last_at ? "记下过话" : "用过") : "接好了，还没用过";
  }
}
/* The home page has room for a word or two. What is wrong is told in full there as well. */
export function appShort(app: BoardApp, when: When): string {
  return app.state === "on" && app.last_at ? when(app.last_at).trim() : { fix: "要重新接", wait: "等你确认", now: "正在用", own: "自己接的", off: "没接", new: "还没用过", on: "还没用过" }[app.state];
}
export function modelWords(m: BoardModel, when: When): string {
  if (m.state === "missing") return "没设置";
  if (m.state === "error") return m.error || "上次没连上";
  return m.state === "ok" && m.at ? when(m.at) + "用过" : "还没用过";
}
/* Search works without a model, only by the words themselves. */
export function searchWords(m: Board["models"]["search"], when: When): string {
  if (m.state === "missing") return "没设置，现在按字面找";
  if (m.state === "error") return modelWords(m, when) + "，现在按字面找";
  return m.total && m.done < m.total ? "建好 " + m.done + " / " + m.total : modelWords(m, when);
}
/* What is in use comes first. Everything else that could be connected shares one line. */
export function splitBoard(apps: BoardApp[], most = 7) {
  const used = apps.filter(a => a.state !== "off");
  return { shown: used.slice(0, most), more: Math.max(0, used.length - most), off: apps.filter(a => a.state === "off") };
}
export const needsYou = (b: Board) => b.apps.filter(a => a.state === "fix" || a.state === "wait").length
  + Number(b.models.talk.state === "missing" || b.models.talk.state === "error");
