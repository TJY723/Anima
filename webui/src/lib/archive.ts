import type { Memory } from "../api";
import type { FeelingPage, Moment, Pending } from "./feelings";
import type { Relationship } from "../pages/RelationshipPanel";
import { searchable } from "./personal.ts";

type Insight = Relationship["insights"][number];
export type Chapter = "all" | "notes" | "insights" | "plans" | "stories" | "about";
export type Entry = { key: string; at: string; time: number; text: string } & (
  | { type: "memory"; item: Memory }
  | { type: "insight"; item: Insight }
  | { type: "moment"; item: Moment; plan?: Pending }
);

export type HistoryPart = FeelingPage & { revision: number; path: string; first: string };

// Only join older pages to the exact reading they were requested from.
export function attachHistory(head: FeelingPage, extra: HistoryPart | undefined, revision: number, path: string): FeelingPage {
  if (!extra || !head.more || extra.revision !== revision || extra.path !== path || extra.first !== head.timeline[0]?.id)
    return head;
  const ids = new Set(head.timeline.map(row => row.id));
  return { timeline: [...head.timeline, ...extra.timeline.filter(row => !ids.has(row.id))], more: extra.more };
}

function stamp(key: string, at: string, text: string) {
  const time = new Date(at.length === 10 ? at + "T00:00:00" : at).getTime();
  return { key, at, text, time: Number.isFinite(time) ? time : 0 };
}

// Notes are scoped by personalMemories before reaching the index. A single
// source can support an interpretation and a moment; neither is a saved note.
export function archiveEntries(notes: Memory[], data?: Relationship, moments = data?.feelings.timeline ?? []) {
  const entries: Entry[] = [];
  for (const item of notes) {
    if (item.deleted_at || item.temporal === "expired") continue;
    entries.push({ type:"memory", item, ...stamp("memory:" + item.id, item.occurred_at || item.created_at, item.content) });
  }
  if (!data) return entries;
  for (const item of data.insights) {
    if (!item.active || item.excluded || item.retention === "past") continue;
    const text = [item.category, item.term, item.situation, item.meaning, item.excerpt].join(" ");
    entries.push({ type:"insight", item, ...stamp("insight:" + item.id, item.at, text) });
  }
  if (data.feelings.enabled) for (const item of moments) {
    if (item.excluded || item.ignored) continue;
    const plan = item.kind === "plan" && !data.feelings.locked
      ? data.feelings.threads.find(t => t.kind === "plan" && t.since === item.at) : undefined;
    const text = [item.label, item.topic_label, item.mood, item.excerpt, plan?.due].join(" ");
    entries.push({ type:"moment", item, plan, ...stamp("moment:" + item.id, item.at, text) });
  }
  return entries;
}

export function chapterOf(entry: Entry) {
  if (entry.type === "insight") return "insights";
  if (entry.type === "moment")
    return ["plan", "kept", "delay", "letdown"].includes(entry.item.kind) ? "plans" : "stories";
  if (["agreement", "plan"].includes(entry.item.kind)) return "plans";
  return entry.item.kind === "event" ? "stories" : "notes";
}

export function bookPage(entries: Entry[], chapter: Chapter, query: string, kind: string, oldest: boolean) {
  const needle = query.trim().toLowerCase();
  return entries.filter(entry => {
    if (chapter === "notes") {
      if (entry.type !== "memory") return false;
    } else if (chapter !== "all" && chapter !== "about" && chapterOf(entry) !== chapter) return false;
    if (kind && (entry.type !== "memory" || (kind === "pinned" ? !entry.item.pinned : entry.item.kind !== kind))) return false;
    return !needle || (entry.type === "memory" ? searchable(entry.text) : entry.text.toLowerCase()).includes(needle);
  }).sort((a,b) => (oldest ? a.time - b.time : b.time - a.time) || a.key.localeCompare(b.key));
}

export function splitNote(text: string) {
  const line = text.indexOf("\n");
  const first = line < 0 ? "" : text.slice(0,line).trim();
  if (first && first.length <= 44 && text.slice(line+1).trim())
    return { title: first, body: text.slice(line+1).replace(/^\r?\n/, "") };
  return { title: "", body: text };
}

// Link a literal expression to the entries that actually contain it. A link
// neither creates a new memory nor changes the stored interpretation.
export function linkedTerms(entries: Entry[], current: Entry) {
  if (current.type === "moment") return [];
  return entries.filter(other => {
    if (current.type === other.type || other.type === "moment") return false;
    const clue = current.type === "insight" ? current : other;
    const note = current.type === "memory" ? current : other;
    if (clue.type !== "insight" || clue.item.category !== "用语" || note.type !== "memory") return false;
    const term = clue.item.term.trim();
    return !!term && note.item.content.includes(term);
  }).sort((a,b) => b.time - a.time).slice(0, 4);
}
