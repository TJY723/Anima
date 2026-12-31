import type { Memory, SimulateResult } from "../api";
import type { Level } from "./time";
import type { Shot } from "./pictures";
import type { Sent } from "./stickers";
import type { Reminder } from "./reminders";
import type { Continued, Correction } from "./handoff";

/* One exchange on the companion's own page: what was said, what came back, and what it rested on. */
/* ``corrected``: the memory was changed after this answer, or a change to it is waiting. */
export type Recalled = { id: string; content: string; level: Level; corrected?: boolean };
export type Receipt = { provider: string; model: string; tokens_in: number | null; tokens_out: number | null;
  duration_ms: number | null; memories: Recalled[]; gone: number; asked?: string | null; can_retry_without?: boolean };
export type UndoEdit = Pick<Memory, "id" | "revision" | "content" | "epistemic">;
export type RetrySource = { answer_id: string; memory_id: string };
export type SavedLine = { id: string; role: "user" | "assistant"; content: string; occurred_at: string;
  turn: string | null; receipt: Receipt | null; pictures?: Shot[]; sticker?: Sent | null; reminders?: Reminder[]; continuity?: Continued };
/* A picture picked in this window that has not been put into the vault yet. */
export type Held = { key: string; blob: Blob };
export type SavedPage = { session_id: string | null; lines: SavedLine[]; more: boolean };
export type Turn = {
  key: string; at: string; said?: string; reply?: string;
  /* "look" only shows what would come to mind. Nothing is sent or kept. */
  state: "waiting" | "done" | "failed" | "look";
  saved: boolean; mine?: string; answer?: string; problem?: string;
  receipt?: Receipt | null; result?: SimulateResult; mood?: { from: string; to: string };
  /* How the companion felt before this was said, and which reading that came from. */
  was?: { mood: string; felt?: string };
  shots?: Shot[]; drawn?: Shot[]; sticker?: Sent | null; reminders?: Reminder[];
  /* Pictures still to be stored, and stored ones no model has looked at. */
  held?: Held[]; unseen?: string[];
  /* The first words of the answer are here. */
  speaking?: boolean;
  /* The other place this answer went on from. */
  continuity?: Continued;
  correction?: Correction;
  /* The connection broke while waiting. The page is asking whether the answer was kept. */
  checking?: boolean;
  /* "busy" while the companion draws, otherwise why it could not. */
  drawing?: string;
};

export function turnsOf(lines: SavedLine[]): Turn[] {
  const turns: Turn[] = [];
  for (const line of lines) {
    const last = turns.at(-1);
    if (line.role === "user") {
      turns.push({ key: line.turn ?? line.id, at: line.occurred_at, said: line.content, state: "done", saved: true, mine: line.id, shots: line.pictures });
    } else if (last && !last.reply && (line.turn ? last.key === line.turn : true)) {
      last.reply = line.content; last.answer = line.id; last.receipt = line.receipt; last.drawn = line.pictures; last.sticker = line.sticker; last.reminders = line.reminders;
      if (line.continuity) last.continuity = line.continuity;
    } else {
      turns.push({ key: line.turn ? line.turn + ":ta" : line.id, at: line.occurred_at, reply: line.content, state: "done", saved: true,
        answer: line.id, receipt: line.receipt, drawn: line.pictures, sticker: line.sticker, reminders: line.reminders, ...(line.continuity && { continuity: line.continuity }) });
    }
  }
  return turns;
}

/* The first guess only matches phrases. Once the exchange has been read, its answer takes the guess's place. */
export const moodRead = (t: Turn, felt?: { id: string; mood: string } | null): Turn =>
  !t.was || !felt || felt.id === t.was.felt || t.mood?.to === felt.mood ? t :
    { ...t, mood: felt.mood === t.was.mood ? undefined : { from: t.was.mood, to: felt.mood } };

/* A fresh page from the server, together with what only this window knows. */
export function mergeTurns(fresh: Turn[], here: Turn[], replaceSaved = false): Turn[] {
  const known = new Map(here.map(t => [t.key, t]));
  const kept = fresh.map(t => {
    const old = known.get(t.key);
    known.delete(t.key);
    if (old?.state === "waiting") return old;
    // Identifiers can survive an edit. A missing receipt is also authoritative.
    if (!old || old.answer && old.answer !== t.answer || old.mine && old.mine !== t.mine || old.said !== t.said || old.reply !== t.reply ||
      JSON.stringify(old.receipt ?? null) !== JSON.stringify(t.receipt ?? null) ||
      JSON.stringify(old.continuity) !== JSON.stringify(t.continuity)) return t;
    return { ...t, result: replaceSaved ? undefined : old.result, mood: old.mood, was: old.was,
      drawing: old.drawing, correction: old.correction };
  });
  const start = fresh[0]?.at;
  const only = [...known.values()].filter(t => !t.saved || t.state === "waiting" ||
    (t.state === "failed" && !t.mine && !t.answer) || !replaceSaved && (!start || t.at < start));
  return [...kept, ...only].sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
}

/* The thread the model gets. Unsaved words never travel along with a turn that will be saved. */
export function pastOf(turns: Turn[], saving: boolean, limit = 24) {
  const lines: { role: "user" | "assistant"; content: string }[] = [];
  for (const t of turns) {
    if (t.state !== "done" || saving && !t.saved) continue;
    if (t.said) lines.push({ role: "user", content: t.said.slice(0, 8000) });
    if (t.reply) lines.push({ role: "assistant", content: (t.reply + (t.drawn ?? []).map(d => "\n［你画的图：" + d.alt + "］").join("")).slice(0, 8000) });
  }
  return lines.slice(-limit);
}

export const savedLines = (turns: Turn[]) => turns.reduce((n, t) => n + (t.mine ? 1 : 0) + (t.answer ? 1 : 0), 0);

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysBetween = (from: Date, to: Date) => Math.round((day(to) - day(from)) / 86400000);

/* The time is written once when a conversation starts again, not under every line. */
export function pauseBefore(turn: { at: string }, before: { at: string } | undefined, now = new Date()) {
  const at = new Date(turn.at), last = before && new Date(before.at);
  if (last && at.getTime() - last.getTime() < 30 * 60000 && !daysBetween(last, at)) return "";
  const clock = String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0");
  const ago = daysBetween(at, now);
  if (ago <= 0) return clock;
  if (ago === 1) return "昨天 " + clock;
  return (at.getFullYear() === now.getFullYear() ? "" : at.getFullYear() + "年") + (at.getMonth() + 1) + "月" + at.getDate() + "日 " + clock;
}

/* Asked about something TA does not know. What came along by chance is not what was remembered. */
export const unknownIn = (turn: Pick<Turn, "result" | "receipt">) => (turn.result ? turn.result.asked : turn.receipt?.asked) === "none";

/* Older servers ignore unknown request fields. Offer the action only on a bound, capable receipt. */
export function retrySource(turn: Turn, id: string): RetrySource | undefined {
  if (!turn.saved || !turn.answer || turn.shots?.length || turn.state !== "done" || !turn.receipt?.can_retry_without) return;
  if (turn.receipt.memories.some(m => m.id === id)) return { answer_id: turn.answer, memory_id: id };
}

export const mended = (now: Memory) => (t: Turn): Turn => t.receipt?.memories.some(m => m.id === now.id)
  ? { ...t, receipt: { ...t.receipt, memories: t.receipt.memories.map(m => m.id === now.id ? { ...m, content: now.content, corrected: true } : m) } } : t;

/* Only what stood in the text the model received, or would have received. */
export function recalledIn(turn: Pick<Turn, "result" | "receipt">): Recalled[] {
  // The receipt is what was bound to these very words. A look ahead has none.
  if (turn.receipt) return turn.receipt.memories;
  if (!turn.result) return [];
  const sent = new Set(turn.result.compiled_context.sections.flatMap(s => s.refs ?? []));
  return turn.result.memories.filter(m => sent.has(m.id)).map(m => ({ id: m.id, content: m.content, level: m.level ?? "daily" }));
}

/* Short enough to read past. The words themselves are one touch away. */
export const groundWords = (n: number) => "依据 " + n;

/* What was found and still not brought up, with the reason. */
export function leftOut(r: SimulateResult): string[] {
  const has = (id: string) => r.compiled_context.sections.find(s => s.id === id)?.refs?.length ?? 0;
  const place = r.audience === "group" ? "群聊里" : "公开场合";
  const sent = has("vivid_memories") + has("woken_memories");
  const lines: string[] = [];
  if (r.audience !== "dm" && r.decision.blocked_private_count) lines.push(r.decision.blocked_private_count + " 条私密的回忆，在" + place + "不能提");
  if (r.audience !== "dm") lines.push("你们私聊的原话，在" + place + "一律不带");
  if (r.meta.dormant_skipped) lines.push(r.meta.dormant_skipped + " 条快要淡忘的，换成「仔细想」会重新想起");
  if (r.memories.length > sent) lines.push(r.memories.length - sent + " 条有些关联，这次没有放进去");
  if (r.history.length > has("history")) lines.push(r.history.length - has("history") + " 段以前的聊天，换成「仔细想」才会翻出来");
  return lines;
}

/* A status number helps nobody who is just talking. */
export const plainly = (problem: string) => problem.replace(/模型接口返回 HTTP \d+[，。]?/, "");

/* The server explains a failed reply in a sentence written for the old test page. */
export function problemOf(r: SimulateResult) {
  const note = r.meta.notes.find(n => n.includes("模型回复")) ?? "";
  return plainly(/（(.+)）/.exec(note)?.[1] ?? "") || "模型这次没有返回文字";
}

/* Chinese names stand close to the words around them; Latin ones need air. */
export const among = (name: string) => (/^\w/.test(name) ? " " : "") + name + (/\w$/.test(name) ? " " : "");

export function greetingAt(hour: number) {
  if (hour < 5) return "夜深了，想说什么都行。";
  if (hour < 9) return "早。今天想从哪里说起？";
  if (hour < 12) return "上午好。有什么想说的吗？";
  if (hour < 14) return "中午了，歇一会儿，聊两句。";
  if (hour < 18) return "下午好。有什么想说的吗？";
  if (hour < 22) return "晚上好。今天过得怎么样？";
  return "夜里了，慢慢说。";
}

/* Browsers offer randomUUID only on secure pages; a companion on the home network may not be one. */
export function newKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
}
