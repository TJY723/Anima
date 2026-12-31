/* How a companion talks. The server owns the rules; this file holds the words of the page and what counts as a change. */
export type Example = { you: string; ta: string };
/* What only the two of them understand. */
export type Sign = { you: string; ta: string; match?: SignMode; until_exit?: boolean };
/* When it counts as said. Without a choice it only counts when said to the companion. */
export type SignMode = "direct" | "contains" | "exact";
export type Mark = "no_period" | "ellipsis" | "tilde" | "particles" | "split" | "plain_words";
export type Manner = {
  length: "auto" | "short" | "medium" | "long"; heat: "auto" | "steady" | "natural" | "lively"; self_name: string;
  emoji: "auto" | "none" | "some" | "many"; actions: "auto" | "none" | "some"; marks: Mark[];
  phrases: string[]; phrase_rate: "rare" | "some" | "often"; avoid: string[]; plain: string[]; mend: "off" | "local" | "model";
  examples: Example[]; signs: Sign[]; in_group: string; forgot: string; prompt: string;
  length_own: string; emoji_own: string; actions_own: string; heat_own: number | null; marks_own: string[];
};
export type Tone = "auto" | "gentle" | "frank" | "calm" | "playful";
export type Initiative = "auto" | "listen" | "idea" | "opinion";
export type ModelNote = { model: string; provider: string; speaks: boolean; note: string; starter: string };
/* What to keep out of the answers belongs to a model, or to an app that brings its own. */
export type Habits = { plain: string[]; avoid: string[]; mend: Manner["mend"] };
export type Speaker = ModelNote & { app: boolean; saved: boolean; habits: Habits; family: string };
export type Speakers = { speakers: Speaker[]; tics: MannerPage["tics"]; families: { key: string; label: string; plain: string[]; note: string }[] };
export type MannerPage = {
  manner: Manner; address: string; revision: number; tics: { key: string; label: string; example: string }[];
  card: { examples: Example[]; prompt: string }; models: ModelNote[];
  sign_modes?: SignMode[]; sign_idle_seconds?: number;
};
export type Count = { text: string; count: number };
export type Heard = { replies: number; tics: { key: string; count: number }[]; often: Count[]; phrases: Count[] };
export type Spoken = { tidied: boolean; rewritten: boolean; left: string[] };

/* Everything this page edits, wherever it is stored. */
export type Draft = { manner: Manner; address: string; style: string; tone: Tone; initiative: Initiative; tone_own: string; initiative_own: string };

type Choices<K extends string> = [K, string][];
export const TONES: Choices<Tone> = [["auto", "随情境"], ["gentle", "温和"], ["frank", "坦率"], ["calm", "沉静"], ["playful", "轻松"]];
export const INITIATIVES: Choices<Initiative> = [["auto", "自然回应"], ["listen", "多听一会"], ["idea", "多给灵感"], ["opinion", "有自己的判断"]];
export const LENGTHS: Choices<Manner["length"]> = [["auto", "看情况"], ["short", "一两句"], ["medium", "三五句"], ["long", "多说一些"]];
export const HEATS: Choices<Manner["heat"]> = [["auto", "跟随模型设置"], ["steady", "稳"], ["natural", "自然"], ["lively", "跳脱"]];
export const EMOJI: Choices<Manner["emoji"]> = [["auto", "随 TA"], ["none", "不用"], ["some", "偶尔"], ["many", "常用"]];
export const ACTIONS: Choices<Manner["actions"]> = [["auto", "随 TA"], ["none", "不写"], ["some", "可以写一点"]];
export const RATES: Choices<Manner["phrase_rate"]> = [["rare", "难得一次"], ["some", "偶尔"], ["often", "经常"]];
export const MARKS: Choices<Mark> = [["no_period", "句末不加句号"], ["split", "分成几段短句"], ["plain_words", "只说大白话"],
  ["ellipsis", "爱用省略号"], ["tilde", "句尾带～"], ["particles", "爱用语气词"]];
export const SIGN_MODES: Choices<SignMode> = [["direct", "对 TA 说的时候"], ["contains", "句子里提到就算"], ["exact", "只说这一句才算"]];
export const MENDS: [Manner["mend"], string, string][] = [
  ["off", "只提醒", "在要求里写明，不改 TA 的回复，也不核对 TA 说的往事"],
  ["local", "顺手清理", "去掉加粗、列表符号和客服套话，不多花用量"],
  ["model", "说之前再看一遍", "发现模型腔就请模型改一次，会多用一次模型，回答要等写完才出现"],
];

export const PHRASE_MAX = 24;
export const LIMITS = { phrases: 12, avoid: 40, examples: 6, signs: 12, habits: 60, marks: 6 } as const;

/* Several can be written at once. What is already there, too long or over the limit is left out. */
export function addWords(have: string[], text: string, max: number, other: string[] = []): { next: string[]; note: string } {
  const next = [...have], low = (s: string) => s.toLowerCase(), taken = new Set(next.map(low)), against = new Set(other.map(low));
  let note = "";
  for (const word of text.split(/[、,，;；\n]/).map(s => s.trim()).filter(Boolean)) {
    if (taken.has(low(word))) continue;
    if (word.length > PHRASE_MAX) note = "每句最多 " + PHRASE_MAX + " 个字";
    else if (against.has(low(word))) note = "「" + word + "」已经在另一栏里了";
    else if (next.length >= max) note = "最多 " + max + " 句";
    else { next.push(word); taken.add(low(word)); }
  }
  return { next, note };
}

/* What people commonly notice in one maker's models. It adds to what is there and never takes a choice away. */
export function advised(now: Habits & { note: string }, kind: { plain: string[]; note: string }): Habits & { note: string } {
  return { ...now, plain: [...kind.plain], note: !kind.note || now.note.includes(kind.note) ? now.note : (now.note.trim() ? now.note.trim() + "\n" : "") + kind.note };
}
/* Pairs with one side still empty are not ready. Empty ones are simply left out. */
export function ready<T extends { you: string; ta: string }>(pairs: T[]): T[] | null {
  const full = pairs.filter(p => p.you.trim() && p.ta.trim());
  return full.length < pairs.filter(p => p.you.trim() || p.ta.trim()).length ? null : full;
}
/* An older server would turn the whole page away for a field it does not know. */
export const signsFor = (signs: Sign[], modes?: SignMode[]): Sign[] => signs.map(({ you, ta, match, until_exit }) =>
  modes?.length ? { you, ta, ...(match && modes.includes(match) && { match }), ...(until_exit !== undefined && { until_exit }) } : { you, ta });
export const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
export const toggled = <T,>(list: T[], item: T) => list.includes(item) ? list.filter(x => x !== item) : [...list, item];

/* One line for the home page and the card of a companion. */
export function mannerLine(m: Pick<Manner, "length" | "self_name" | "phrases" | "avoid"> & { length_own?: string }): string {
  const length = m.length_own || { auto: "", short: "话不多，一两句", medium: "三五句说清楚", long: "愿意多说一些" }[m.length];
  return [length, m.self_name && "自称「" + m.self_name + "」", m.phrases.length > 0 && "常说" + m.phrases.slice(0, 3).map(p => "「" + p + "」").join("")]
    .filter(Boolean).join("，");
}

export function spokenLine(s: Spoken): string {
  const done = s.rewritten ? "说之前改过一次" : s.tidied ? "顺手清理过" : "";
  return [done, s.left.length > 0 && "还有：" + s.left.join("、")].filter(Boolean).join("。") || "没有发现模型腔";
}
