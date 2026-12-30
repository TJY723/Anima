import type { Memory, Namespace } from "../api";
import type { Level } from "./time";
import { searchable } from "./personal.ts";

/* What the memory library does with a list, without anything on the screen. */

// The same reading as in ./time, which the tests cannot load from here.
const levelOf = (m: Pick<Memory, "level" | "pinned">): Level => m.level ?? (m.pinned ? "core" : "daily");
export const ALWAYS = "*";
export const CUES = { most: 12, long: 24 } as const;
const BETWEEN = /[、,，;；\n]+/;

/* The server keeps one word per line. "*" stands for a memory that is always in mind. */
export const cuesOf = (m: Pick<Memory, "cues">) => (m.cues ?? "").split("\n").filter(w => w && w !== ALWAYS);
export const isAlways = (m: Pick<Memory, "cues">) => (m.cues ?? "").split("\n").includes(ALWAYS);
export const cueText = (words: string[], always: boolean) => [...words, ...(always ? [ALWAYS] : [])].join("\n");

export function addCues(have: string[], text: string): { next: string[]; note: string } {
  const next = [...have], low = new Set(have.map(w => w.toLowerCase()));
  let note = "";
  for (const word of text.split(BETWEEN).map(w => w.trim()).filter(Boolean)) {
    if (low.has(word.toLowerCase()) || word === ALWAYS) continue;
    if (word.length > CUES.long) note = "每个词最多 " + CUES.long + " 个字";
    else if (next.length >= CUES.most - 1) note = "最多 " + (CUES.most - 1) + " 个词";
    else { next.push(word); low.add(word.toLowerCase()); }
  }
  return { next, note };
}

/* A few words out of a sentence that are worth tying a memory to. Only a suggestion, the owner picks. */
const FILLER = /[的了吗呢吧啊呀哦么嘛得地着过]|今天|昨天|明天|最近|什么|怎么|为什么|可以|一下|一个|我们|你们|他们|觉得|知道|想要|想|我|你|他|她|是|在|有|和|跟|去|就|都|也|很|还|又|再|要|会|不|没/g;
export function cueIdeas(sentence: string, most = 5): string[] {
  const parts = sentence.replace(FILLER, " ").split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 2 && w.length <= 10);
  return [...new Set(parts)].slice(0, most);
}

export type State = "all" | "guess" | "cued" | "faded" | "locked" | "expired";
export type Sort = "created" | "date" | "importance";
export type Filter = { q: string; kind: string; year: string; platform: string; level: "all" | Level; state: State; sort: Sort };
export const NO_FILTER: Filter = { q: "", kind: "all", year: "all", platform: "all", level: "all", state: "all", sort: "created" };
/* The search box shows what it does by itself, so it is not counted among the hidden filters. */
export const filtersOn = (f: Filter) => [f.kind, f.year, f.platform, f.level, f.state].filter(v => v !== "all").length + Number(f.sort !== "created");

export const isGuess = (m: Pick<Memory, "epistemic">) => m.epistemic === "ai_inferred" || m.epistemic === "speculative";
export const platformOf = (m: Pick<Memory, "source_platform">) => (m.source_platform || "manual").replace(/^import:/, "");
const dayOf = (m: Memory) => m.occurred_at ?? m.created_at;
const yearOf = (m: Memory) => String(new Date(dayOf(m).length === 10 ? dayOf(m) + "T00:00" : dayOf(m)).getFullYear());
const STATE: Record<State, (m: Memory) => boolean> = {
  all: () => true, guess: isGuess, cued: m => !!m.cues, locked: m => !!m.locked, expired: m => m.temporal === "expired",
  faded: m => levelOf(m) !== "core" && !m.pinned && m.activation < .25 && m.temporal !== "expired",
};

export function sift(list: Memory[], f: Filter): Memory[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kept = list.filter(m => (f.kind === "all" || m.kind === f.kind) && (f.platform === "all" || platformOf(m) === f.platform)
    && (f.year === "all" || yearOf(m) === f.year) && (f.level === "all" || levelOf(m) === f.level) && STATE[f.state](m)
    && words.every(w => searchable(m.content + "\n" + (m.cues ?? "")).includes(w)));
  const key = (m: Memory) => f.sort === "importance" ? m.importance : f.sort === "date" ? dayOf(m) : m.created_at;
  return kept.sort((a, b) => { const x = key(a), y = key(b); return x < y ? 1 : x > y ? -1 : 0; });
}

/* Find and replace, shown in full before anything happens. */
export type Swap = { memory: Memory; next: string };
export function planSwap(list: Memory[], find: string, put: string): Swap[] {
  if (!find) return [];
  return list.filter(m => m.content.includes(find)).map(memory => ({ memory, next: memory.content.split(find).join(put).trim() }))
    .filter(s => s.next && s.next !== s.memory.content);
}

/* What a place is called on the page. The names in the library were made for the machine. */
export function spaceName(kind: string | undefined, title: string | undefined): string {
  if (kind === "global") return "关于我";
  const name = (title ?? "").replace(/\s*·\s*(?:专属记忆|自我记忆)$/, "") || "其他";
  return kind === "character_self" ? name + "自己的设定" : kind === "character" ? "和" + name + "之间" : name;
}

/* Where a memory may go. The owner's facts and a companion's own story stay apart. */
export function placesFor(rows: Pick<Memory, "namespace_id" | "realm">[], spaces: Namespace[]): Namespace[] {
  const own = rows.some(m => m.realm !== "reality"), facts = rows.some(m => m.realm === "reality");
  return spaces.filter(n => ["global", "character", "character_self", "project"].includes(n.kind)
    && !rows.some(m => m.namespace_id === n.id)
    && !(own && n.kind === "global") && !(facts && n.kind === "character_self"));
}

/* Lines of one memory that could stand on their own. */
export const linesOf = (text: string) => [...new Set(text.split(/\n+/).map(t => t.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, "").trim()).filter(Boolean))];

export function exported(list: Memory[], as: "md" | "json", space: (m: Memory) => string, kind: (k: string) => string): string {
  if (as === "json") return JSON.stringify(list.map(m => ({
    content: m.content, space: space(m), kind: m.kind, status: m.temporal, certainty: m.epistemic, importance: m.importance, level: levelOf(m),
    occurred_at: m.occurred_at, created_at: m.created_at, cues: cuesOf(m), always: isAlways(m), source: platformOf(m),
  })), null, 2) + "\n";
  const groups = new Map<string, Memory[]>();
  for (const m of list) groups.set(space(m), [...(groups.get(space(m)) ?? []), m]);
  return [...groups].map(([title, rows]) => "# " + title + "\n\n" + rows.map(m => {
    const cues = [...cuesOf(m), ...(isAlways(m) ? ["每次都带着"] : [])];
    return "- " + m.content.replace(/\n+/g, "\n  ") + "  \n  " + [dayOf(m).slice(0, 10), kind(m.kind), cues.length && "说到 " + cues.join("、")].filter(Boolean).join(" · ");
  }).join("\n") + "\n").join("\n");
}

export type Written = { content: string; kind?: string; occurred_at?: string; importance?: number; cues?: string };
/* Many at once: a list somebody typed, a Markdown file, or what this page exported. One line is one memory. */
export function readNotes(text: string): Written[] {
  const seen = new Set<string>(), all: Written[] = [];
  const keep = (w: Written) => { const content = w.content.trim(); if (content && !seen.has(content)) { seen.add(content); all.push({ ...w, content }); } };
  const start = text.trim();
  if (start.startsWith("[") || start.startsWith("{")) {
    try {
      const data: unknown = JSON.parse(start);
      const rows = Array.isArray(data) ? data : (data as { memories?: unknown }).memories;
      if (Array.isArray(rows)) {
        for (const r of rows as (string | Record<string, unknown>)[]) {
          if (typeof r === "string") { keep({ content: r }); continue; }
          const content = r?.content ?? r?.text ?? r?.memory;
          if (typeof content !== "string") continue;
          const words = Array.isArray(r.cues) ? r.cues.filter((w): w is string => typeof w === "string") : [];
          keep({ content, ...(typeof r.kind === "string" && { kind: r.kind }), ...(typeof r.occurred_at === "string" && { occurred_at: r.occurred_at }),
            ...(typeof r.importance === "number" && r.importance >= 0 && r.importance <= 1 && { importance: r.importance }),
            ...((words.length > 0 || r.always === true) && { cues: cueText(words, r.always === true) }) });
        }
        return all;
      }
    } catch { /* Not data after all, so it is read as lines. */ }
  }
  for (const line of text.replace(/^---\n[\s\S]*?\n---\n/, "").split(/\r?\n/)) {
    if (/^\s*(#{1,6}\s|---+\s*$|\*\*\*+\s*$|```|\|[\s:|-]+\|?\s*$)/.test(line)) continue;
    keep({ content: line.replace(/^\s*(?:>\s*)?(?:[-*•+]\s+(?:\[[ xX]\]\s*)?|\d+[.、)]\s*)?/, "").replace(/\*\*(.+?)\*\*/g, "$1") });
  }
  return all;
}
