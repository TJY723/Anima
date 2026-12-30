/* Where the two of you stand. The server works it out from days really shared; these are the words around it. */

export type Words = { name: string; how: string };
export type Stage = Words & { stage: number; usual: Words; at: string | null };
export type Why = { id: string; at: string; kind: string; session_id: string; text: string; said: string };
export type Bond = {
  enabled: true; revision: number; stage: number; chosen: boolean; held: boolean; paused: boolean; stages: Stage[]; days: number;
  why: Why[]; open: string; can_write: boolean;
  view: { text: string; by: "ta" | "owner"; at: string; from: { text: string; event_id?: string; session_id?: string; memory_id?: string } | null } | null;
};
export type Reading = Bond | { enabled: false };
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
