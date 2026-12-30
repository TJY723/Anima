/* The copy Anima makes of everything by itself, once a day. */

export type AutoCopy = { name: string; at: string; size: number; memories: number | null; mine: boolean; aside: boolean };
export type AutoPage = { on: boolean; keep: number; weeks: number; folder: string; home: string; items: AutoCopy[]; total: number;
  last: string | null; error: string; broken: boolean; aside: string; busy: boolean; elsewhere: boolean; drives: string[] };
/* What the home page has to say about it, which is nothing while all is well. */
export type BackupTrouble = { kind: "broken" | "failed"; text: string; last: string | null } | null;

export const KEEPS = [3, 7, 14, 30];
export const MOST = 60;

export const sizeWords = (n: number) => n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + " GB" : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";

export const copyWords = (c: AutoCopy) =>
  [c.memories === null ? "重装前或别的电脑存的" : c.memories + " 条记忆", sizeWords(c.size)].join(" · ") + (c.aside ? " · 在这台电脑上" : "");

/* One sentence under the switch. ``when`` turns a moment into words. */
export function lastWords(p: AutoPage, when: (iso: string) => string): string {
  if (!p.on) return p.items.length ? "已关掉。以前存的还在下面。" : "已关掉。";
  if (!p.last) return "还没有存过。有了伙伴或记忆以后，一两分钟内就会存第一份。";
  return "上次存好是" + when(p.last) + "，已经检查过能打开。";
}

export const troubleWords = (t: NonNullable<BackupTrouble>, when: (iso: string) => string) =>
  t.kind === "broken" ? "记忆库里有读不出来的地方" + (t.last ? "。最好换回" + when(t.last) + "的自动备份" : "，还没有能换回的备份")
    : "自动备份没存成：" + t.text;

/* A whole number of days the server will take, or nothing yet. */
export const keepOf = (text: string) => { const n = Number(text); return /^\d{1,2}$/.test(text.trim()) && n >= 1 && n <= MOST ? n : undefined; };
