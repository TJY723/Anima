import type { Memory } from "../api";
import type { Entry } from "./archive";
import type { Note, Switches, Today } from "./life";
import type { Look } from "./outside";

/* Four levels of memory. The server decides which one applies; these are the words for them. */
export const LEVELS = ["core", "milestone", "habit", "daily"] as const;
export type Level = typeof LEVELS[number];
export const LEVEL: Record<Level, string> = { core: "核心铭刻", milestone: "重要节点与约定", habit: "相处默契", daily: "日常" };
export const LEVEL_DESC: Record<Level, string> = {
  core: "永远不会淡忘，聊天时最先想起。", milestone: "一起走过的大事和说好的事，不会淡忘。",
  habit: "你的习惯和相处的方式，淡得很慢。", daily: "平常的小事，久了会慢慢变淡，提起时又会清楚。",
};
export const levelOf = (m: Pick<Memory, "level" | "pinned">): Level => m.level ?? (m.pinned ? "core" : "daily");

export type Shelf = "all" | Level | "about";
/* The same four levels hold saved notes, shared habits and lived moments, so one thing has one place. */
export function shelfOf(entry: Entry): Level {
  if (entry.type === "memory") return levelOf(entry.item);
  if (entry.type === "insight") return "habit";
  return ["plan", "kept", "letdown", "friction", "repair", "loss", "joy"].includes(entry.item.kind) ? "milestone" : "daily";
}

type Common = { key: string; at: string; title: string; text: string; platform?: string;
  origin?: { session_id: string; event_id: string } | null };
export type TimeItem = Common & (
  | { type: "memory"; id: string; level: Level; kind: string; guessed: boolean; mood?: string }
  | { type: "moment"; id: string; kind: string; topic: string; mood: string; from?: string; guessed: boolean }
  | { type: "talk"; said: number }
  | { type: "scene"; id: string; with: string[] }
  | { type: "diary"; id: string; kind: "day" | "review"; mood: string; month: string; edited: boolean }
  | { type: "met" });
export type TimePage = { items: TimeItem[]; next: string | null };
export type View = "all" | "key" | "diary" | "mood";

export type SoulDate = { id: string; title: string; month: number; day: number; year: number | null; yearly: boolean;
  lead_days: number; memory_id: string | null; next_on: string; days: number; turns: number | null };
export type Suggestion = Pick<SoulDate, "title" | "month" | "day" | "year" | "yearly" | "memory_id"> & { text: string };
export type Place = { platform: string; label: string; heard_at: string | null; read_at: string | null };
export type Home = { met_at: string; dates: SoulDate[]; places: Place[]; life: Switches; today: Today | null; note: Note | null;
  outside: { lunar: string; today: string[]; weather: Look | null }; steps?: Record<"model" | "voice" | "chat" | "date" | "place", boolean>;};

/* The server counts days where the reader is. */
export const zone = (now = new Date()) => -now.getTimezoneOffset();

const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
/* A bare day is that day everywhere; it must not slip across midnight. */
export const local = (iso: string) => {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return day ? new Date(+day[1], +day[2] - 1, +day[3]) : new Date(iso);
};
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const daysAgo = (iso: string, now = new Date()) =>
  Math.round((midnight(now).getTime() - midnight(local(iso)).getTime()) / 86400000);

export const SPANS = ["今天", "本周", "本月", "更早"] as const;
export type Span = typeof SPANS[number];
export function spanOf(iso: string, now = new Date()): Span {
  const ago = daysAgo(iso, now), day = local(iso);
  if (ago <= 0) return "今天";
  if (ago <= (now.getDay() + 6) % 7) return "本周";
  return day.getFullYear() === now.getFullYear() && day.getMonth() === now.getMonth() ? "本月" : "更早";
}

const two = (n: number) => String(n).padStart(2, "0");
const clock = (d: Date) => two(d.getHours()) + ":" + two(d.getMinutes());
export function stampOf(iso: string, now = new Date()) {
  const ago = daysAgo(iso, now), day = local(iso);
  if (ago <= 0) return iso.length === 10 ? "今天" : clock(day);
  if (ago === 1) return "昨天";
  if (spanOf(iso, now) === "本周") return WEEK[day.getDay()];
  return day.getFullYear() === now.getFullYear() ? day.getMonth() + 1 + "月" + day.getDate() + "日"
    : day.getFullYear() + "." + (day.getMonth() + 1) + "." + day.getDate();
}

/* A day in the middle of a sentence. */
export function dayWords(iso: string, now = new Date()) {
  const ago = daysAgo(iso, now), day = local(iso);
  if (ago <= 0) return "今天";
  if (ago === 1) return "昨天";
  return (day.getFullYear() === now.getFullYear() ? "" : day.getFullYear() + " 年 ") + (day.getMonth() + 1) + " 月 " + day.getDate() + " 日";
}

export type Row = { item: TimeItem; stamp: string; again: boolean };
/* Entries under their span, each time written once even when several share it. */
export function groupTime(items: TimeItem[], now = new Date()) {
  const spans: { span: Span; rows: Row[] }[] = [];
  for (const item of items) {
    const span = spanOf(item.at, now), stamp = stampOf(item.at, now);
    let last = spans.at(-1);
    if (last?.span !== span) spans.push(last = { span, rows: [] });
    last.rows.push({ item, stamp, again: last.rows.at(-1)?.stamp === stamp });
  }
  return spans;
}

/* "相识第 N 天": the day you met is the first one. */
export const dayNumber = (met: string, now = new Date()) => Math.max(1, daysAgo(met, now) + 1);

export function dateWords(d: Pick<SoulDate, "next_on" | "days">, now = new Date()) {
  const day = local(d.next_on);
  const on = (day.getFullYear() === now.getFullYear() || d.days < 90 && d.days > 0 ? "" : day.getFullYear() + "年")
    + (day.getMonth() + 1) + "月" + day.getDate() + "日";
  if (d.days === 0) return "今天";
  if (d.days === 1) return "明天";
  if (d.days === 2) return "后天";
  if (d.days > 0 && d.days < 7) return WEEK[day.getDay()] + "，" + d.days + " 天后";
  return d.days > 0 && d.days <= 30 ? on + "，" + d.days + " 天后" : on;
}

export const turnWords = (d: Pick<SoulDate, "title" | "turns">) =>
  !d.turns ? "" : d.title.includes("生日") ? "，" + d.turns + " 岁" : "，" + d.turns + " 周年";

/* "冬月十五" from the calendar built into the browser. Nothing is shown where it is missing. */
export function lunarDay(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", { month: "long", day: "numeric" }).formatToParts(now);
    const month = parts.find(p => p.type === "month")?.value ?? "", day = Number(parts.find(p => p.type === "day")?.value);
    if (!/月$/.test(month) || !(day >= 1 && day <= 30)) return "";
    const digits = "一二三四五六七八九十";
    const name = day <= 10 ? "初" + digits[day - 1] : day < 20 ? "十" + digits[day - 11] : day === 20 ? "二十"
      : day < 30 ? "廿" + digits[day - 21] : "三十";
    return month.replace("十一月", "冬月").replace("十二月", "腊月") + name;
  } catch { return ""; }
}

/* Reminders in ordinary words. */
export const LEADS: Record<string, string> = { 0: "当天", 1: "前一天", 3: "提前 3 天", 7: "提前一周", 14: "提前两周", 30: "提前一个月" };
export const daysIn = (month: number) => new Date(2000, month, 0).getDate();

export const monthOf = (date: Date) => date.getFullYear() + "-" + two(date.getMonth() + 1);
export function monthAfter(month: string, shift: number) {
  const [year, m] = month.split("-").map(Number);
  return monthOf(new Date(year, m - 1 + shift, 1));
}

/* The timeline orders a bare calendar date at noon UTC. Include it even at UTC+14 or UTC-12. */
export function monthCursor(month: string) {
  if (!month) return "";
  const [year, m] = month.split("-").map(Number);
  return Math.max(+new Date(year, m, 1), Date.UTC(year, m, 0, 12) + 1) + "|month";
}

export function withinMonth(page: TimePage, month: string): TimePage {
  if (!month) return page;
  const [year, m] = month.split("-").map(Number);
  const earliest = Math.min(+new Date(year, m - 1, 1), Date.UTC(year, m - 1, 1, 12));
  const items = page.items.filter(item => monthOf(local(item.at)) === month);
  return { items, next: page.next && Number(page.next.split("|")[0]) >= earliest ? page.next : null };
}

export function calendarDates(dates: SoulDate[], month: string) {
  if (!month) return [];
  const [year, m] = month.split("-").map(Number);
  const end = new Date(year, m, 0).getDate();
  return dates.filter(d => d.month === m && (d.yearly ? !d.year || d.year <= year : d.year === year))
    .map(d => ({ ...d, next_on: month + "-" + two(Math.min(end, d.day)),
      turns: d.yearly && d.year && d.year < year ? year - d.year : null }))
    .sort((a, b) => a.next_on.localeCompare(b.next_on));
}
