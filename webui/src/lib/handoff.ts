import type { BotLink } from "./astrbot";
import type { Reminder } from "./reminders";
import type { Note } from "./life";
import type { SavedLine } from "./talk";

/* A choice that was being talked over in one place and can be picked up in the other. The server keeps it for two hours, in memory only. */
export type Source = "qq" | "webui";
export type Direction = "web_to_qq" | "qq_to_web";
export type Thread = { item_id: string; title: string; source: Source; created_at: string; expires_at: string; revision: number };
export type ThreadDetail = Thread & { options: { position: number; label: string }[]; selected: number | null };
/* Stands beside an answer only when the other place really was part of it. */
export type Continued = { used: true; source: Source; item_id: string; expires_at: string };

/* A tab sends no IDs or text. Another tab checks its own session and permissions with the server. */
function channel() {
  try { return new BroadcastChannel("anima.continuity.changed"); }
  catch { return undefined; }
}

export function handoffChanged() {
  const bus = channel();
  bus?.postMessage(null);
  bus?.close();
}

export function watchHandoffs(refresh: () => void) {
  const bus = channel();
  if (bus) bus.onmessage = refresh;
  const resume = () => { if (!document.hidden) refresh(); };
  window.addEventListener("focus", resume);
  document.addEventListener("visibilitychange", resume);
  return () => {
    bus?.close();
    window.removeEventListener("focus", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
export type Checked = { level: "none" | "vague" | "faint" | "clear" | "known" | null; checked_final: boolean;
  result: "supported" | "partial" | "clarify" | "fallback" | "unchecked"; review?: "not_run" | "local_only" | "not_needed" | "completed" | "failed" };
/* Somebody took back what they had said a moment ago. The memory itself waits for a yes. */
export type Correction = { candidate_id: string; memory_id: string | null; disputed: boolean; affected_reminders: Reminder[] };

export const placeOf = (source: Source) => source === "qq" ? "QQ" : "网页";
/* The server only knows a few kinds of topics. For everything else its title is just this word. */
const plain = (title: string) => title === "选项";
export const threadWords = (t: Pick<Thread, "title">) => plain(t.title) ? "上次列了几个选项，还没聊完" : "上次聊到" + t.title;
/* These words name the other place, so nobody has to guess which list is meant. */
export const pickUp = (t: Pick<Thread, "title" | "source">) => t.source === "qq" ? "接着 QQ 的" + t.title + "，" : "";

export function leftWords(expires: string, now = Date.now()) {
  const minutes = Math.ceil((Date.parse(expires) - now) / 60000);
  if (!(minutes > 0)) return "";
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return "还能接 " + [hours && hours + " 小时", rest && rest + " 分钟"].filter(Boolean).join(" ");
}

/* An older server says nothing about this. Then the page does not either. */
export function handoffOf(link: BotLink): { can: boolean; on: boolean; revision: number; ways: Direction[]; why: string } | undefined {
  if (link.platform !== "qq" || link.handoff === undefined || link.handoff_revision === undefined) return undefined;
  const can = !!link.can_handoff;
  return { can, on: can && link.handoff, revision: link.handoff_revision, ways: link.handoff_directions ?? [],
    why: can ? "" : link.state !== "paired" ? "先配对好，才能打开。" : "这条连接里要正好有一个你本人的 QQ 号，才能打开。" };
}

/* Exactly what the chosen permission allows, and not more. */
export function wayWords(ways: Direction[], name: string) {
  const out = ways.includes("web_to_qq"), back = ways.includes("qq_to_web");
  if (out && back) return "在这里和" + name + "列了几个选项，去 QQ 说「就第二个，继续」就能接上。从 QQ 回来也一样。";
  if (out) return "只能从这里接到 QQ。这条连接不记录 QQ 里的话，所以 QQ 里聊的带不回来。";
  if (back) return "只能从 QQ 接回这里。这条连接不让 QQ 读取，所以这里聊的带不过去。";
  return "";
}

/* What was looked at before an answer about the past was shown. Nothing here claims more than the server did. */
export function checkWords(c?: Checked) {
  if (!c || !c.level) return "";
  if (!c.checked_final) return "这次没有核对 TA 说的往事。";
  const said = { supported: "TA 说的往事，和记录对得上。", partial: "有记录的部分说了，没有的部分 TA 说了不确定。",
    clarify: "没有找到可靠的记录，TA 没有往下编。", fallback: "原来的回答里有查不到依据的细节，已经换成保守的说法。", unchecked: "" }[c.result];
  return said + (c.review === "completed" ? "为了核对，多请模型看了一次。" : c.review === "failed" ? "想请模型再核对一次，没有成功。" : "");
}

export type Lead =
  | { kind: "letter"; note: Note }
  | { kind: "thread"; thread: Thread }
  | { kind: "talk"; text: string; at: string; mine: boolean }
  | { kind: "model" }
  | { kind: "first" };

/* The one thing the home page starts with: a word that waits, an open topic, the last thing said, or how to begin. */
export function leadOf(at: { note?: Note | null; threads: Thread[]; last?: Pick<SavedLine, "role" | "content" | "occurred_at">; model: boolean }, now = Date.now()): Lead {
  if (at.note) return { kind: "letter", note: at.note };
  if (!at.model) return { kind: "model" };
  const thread = at.threads.find(t => leftWords(t.expires_at, now));
  if (thread) return { kind: "thread", thread };
  if (at.last) return { kind: "talk", text: at.last.content, at: at.last.occurred_at, mine: at.last.role === "user" };
  return { kind: "first" };
}
