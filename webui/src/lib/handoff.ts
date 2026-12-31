import type { BotLink } from "./astrbot";
import type { Reminder } from "./reminders";
import type { Note } from "./life";
import type { SavedLine } from "./talk";

/* A topic label or a short list. The server keeps it for two hours, in memory only. */
export type Source = "qq" | "webui";
export type Direction = "web_to_qq" | "qq_to_web";
export type Thread = { item_id: string; title: string; source: Source; created_at: string; expires_at: string; revision: number };
export type ThreadDetail = Thread & { options: { position: number; label: string }[]; selected: number | null };
/* Stands beside an answer only when the other place really was part of it. */
export type Continued = { used: true; source: Source; item_id: string; expires_at: string };
export type HandoffDraft = Pick<Thread, "item_id" | "expires_at"> & { text: string };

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

export function watchHandoffs(refresh: () => void, invalidate = refresh) {
  const bus = channel();
  if (bus) bus.onmessage = invalidate;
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

export const liveThreads = (threads: Thread[], now = Date.now()) =>
  threads.filter(thread => Date.parse(thread.expires_at) > now);

export function liveHandoffDraft(draft: HandoffDraft, threads: Thread[], now = Date.now()) {
  return Date.parse(draft.expires_at) > now && threads.some(t => t.source === "qq" && t.item_id === draft.item_id &&
    t.expires_at === draft.expires_at && pickUp(t) === draft.text);
}

export function isReceiptFor(from: Continued | Thread, detail: ThreadDetail, now = Date.now()) {
  return detail.item_id === from.item_id && detail.source === from.source &&
    detail.expires_at === from.expires_at && Date.parse(from.expires_at) > now &&
    (!("revision" in from) || detail.revision === from.revision);
}

export function sharedWords({ options, selected }: ThreadDetail) {
  if (!options.length) return "这次只带了话题名称，没有带之前的对话或附件。";
  if (options.length === 1 && selected === null) return "这次只讨论了这一项，没有确认选择，也不会改掉原来的决定。";
  return "这次只带了" + (options.length > 1 ? "这几项" : "这一项") + "，没有带整段聊天或附件。";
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
  if (!out && !back) return "";
  const direction = out && back ? "和" + name + "列好选项后，换到 QQ 可以说「就第二个，继续」。从 QQ 回来也一样。"
    : out ? "只能从网页接到 QQ，QQ 里聊的带不回来。" : "只能从 QQ 接回网页，网页里聊的带不过去。";
  const target = out ? "QQ" : "网页";
  return direction + "另一端能用到话题名、简短选项和已确认的选择，最多 2 小时。不会转交聊天原话或附件。" +
    "其他话题可以说「确认接续到 " + target + "：摄影展构图」。";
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
