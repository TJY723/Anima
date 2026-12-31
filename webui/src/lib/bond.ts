/* Where the two of you stand. The server works it out from days really shared; these are the words around it. */

export type Words = { name: string; how: string };
export type Stage = Words & { stage: number; usual: Words; at: string | null };
export type Why = { id: string; at: string; kind: string; session_id: string; text: string; said: string };
export type GrowthSource = { id: string; at: string; session_id: string; correction: string | null };
type Growth = {
  key: string; label: string; why: string; how: string; muted: boolean; since: string; latest: string;
  days: number; sources: GrowthSource[];
};
type GrowthRules = { window_days: number; min_days: number; min_hours: number; fresh_days: number };
type GrowthFields = {
  growth: Growth[]; growth_rules: GrowthRules; growth_choices: Record<string, string>;
  growth_locked: boolean; relationship_revision: number; muted: string[];
};
export type GrowthBond = Bond & GrowthFields;
export type GrowthResult = {
  revision: number; growth: Growth[]; paused: boolean; muted: string[]; feelings: { locked: boolean };
};
export type GrowthPatch = { revision: number } & (
  { paused: boolean } | { muted: string[] } | { reading: { id: string; kind: string } }
);

export type Bond = Partial<GrowthFields> & {
  enabled: true; revision: number; stage: number; chosen: boolean; held: boolean; paused: boolean; stages: Stage[]; days: number;
  why: Why[]; open: string; can_write: boolean;
  view: { text: string; by: "ta" | "owner"; at: string; from: { text: string; event_id?: string; session_id?: string; memory_id?: string } | null } | null;
};
export type Reading = Bond | { enabled: false };

// Older servers know about stages but not growth. Never use a stage revision to patch relationship settings.
export function growthReady(b: Bond): b is GrowthBond {
  return Number.isInteger(b.relationship_revision) && Array.isArray(b.muted) && Array.isArray(b.growth)
    && typeof b.growth_locked === "boolean" && !!b.growth_rules && !!b.growth_choices;
}

export function toggleGrowth(b: Bond, key: string): GrowthPatch | null {
  if (!growthReady(b) || b.paused || b.growth_locked || !b.growth.some(item => item.key === key)) return null;
  const id = "growth_" + key;
  return { revision: b.relationship_revision, muted: b.muted.includes(id) ? b.muted.filter(k => k !== id) : [...b.muted, id] };
}

export function growthUndo(revision: number, source: GrowthSource) {
  return { revision, reading: { id: source.id, kind: source.correction ?? "auto" } };
}

export function withGrowth(b: GrowthBond, value: GrowthResult): GrowthBond {
  if (value.revision < b.relationship_revision) return b;
  return { ...b, relationship_revision: value.revision, muted: value.muted, paused: value.paused,
    growth: value.growth, growth_locked: value.feelings.locked };
}

export function growthRuleText(r: GrowthRules) {
  return `近 ${r.window_days} 天里，至少有 ${r.min_days} 个不同日期的私聊，首尾相隔 ${r.min_hours} 小时以上，最近一次在 ${r.fresh_days} 天内。日期按 UTC 计算。`;
}

export function growthDay(at: string) {
  const d = new Date(at);
  return `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
}

export type Draft = { stage: number; held: boolean; words: Words[]; view: string };
export type Change = { revision: number; stage?: number | null; held?: boolean; words?: Record<string, Words>; view?: string };

export const nowOf = (b: Bond) => b.stages[b.stage - 1];
export const draftOf = (b: Bond): Draft => ({ stage: b.stage, held: b.held, words: b.stages.map(({ name, how }) => ({ name, how })), view: b.view?.text ?? "" });

/* Only what is different is sent, so two open pages do not undo each other. */
export function changeOf(b: Bond, d: Draft): Change | null {
  const words = Object.fromEntries(d.words.flatMap((w, i) => {
    const was = b.stages[i], next = { name: w.name.trim(), how: w.how.trim() };
    return (next.name || was.usual.name) === was.name && (next.how || was.usual.how) === was.how ? [] : [[String(i + 1), next]];
  }));
  const change: Change = {
    revision: b.revision, ...(d.stage !== b.stage && { stage: d.stage }), ...(d.held !== b.held && { held: d.held }),
    ...(Object.keys(words).length > 0 && { words }), ...(d.view.trim() !== (b.view?.text ?? "") && { view: d.view.trim() }),
  };
  return Object.keys(change).length > 1 ? change : null;
}

/* One quiet line beside the name of the stage. ``on`` is the day it began, already in words. */
export function sinceWords(b: Bond, on: string) {
  if (b.held) return "停在这里，不会自己变";
  if (!b.days && !b.chosen) return "从第一句话开始算";
  return [on && "从" + (/^\d/.test(on) ? " " : "") + on + "起", b.days && "聊过 " + b.days + " 天"].filter(Boolean).join("，");
}
