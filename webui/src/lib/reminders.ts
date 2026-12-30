/* What the owner asked to be reminded of. The server reads the time out of a sentence, the page only shows and edits it. */
export type Repeat = { kind: "daily"; at: string } | { kind: "weekly"; at: string; days: number[] } | { kind: "monthly"; at: string; day: number }
  | { kind: "yearly"; at: string; month: number; day: number } | { kind: "every"; minutes: number };
export type Reminder = { id: string; what: string; at: string; due_at: string; repeat: Repeat | null; on: boolean; place: string; revision: number; when: string; next: string };
export type Said = { id: string; what: string; at: string; place: string; arrived: boolean; lost: boolean; state: "new" | "seen" | "missed" };
export type ReminderShelf = { items: Reminder[]; said: Said[]; own_words: boolean; model: { provider_name: string; model: string } | null };
export type Call = { id: string; soul_id: string; name: string; what: string; text: string; due_at: string; said_at: string };
export type Ringing = { calls: Call[]; next: number | null; tray: boolean };

export type Way = "once" | "daily" | "weekly" | "monthly" | "yearly" | "every";
export const WAYS: [Way, string][] = [["once", "只一次"], ["daily", "每天"], ["weekly", "每周"], ["monthly", "每月"], ["yearly", "每年"], ["every", "每隔一阵"]];
export const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
export const GAPS: [number, string][] = [[30, "半小时"], [45, "45 分钟"], [60, "1 小时"], [90, "1 个半小时"], [120, "2 小时"], [180, "3 小时"], [240, "4 小时"]];
export type Draft = { what: string; way: Way; date: string; time: string; days: number[]; gap: number };

export const spaced = (place: string) => /^\w/.test(place) ? " " + place + " " : place;
export const called = (what: string) => what || "叫你一声";

export function draftOf(r: Pick<Reminder, "what" | "at" | "repeat">): Draft {
  const [date, time] = r.at.split("T"), repeat = r.repeat;
  return { what: r.what, way: repeat?.kind ?? "once", date, time: repeat && "at" in repeat ? repeat.at : time,
    days: repeat?.kind === "weekly" ? repeat.days : [(new Date(date + "T12:00").getDay() + 6) % 7], gap: repeat?.kind === "every" ? repeat.minutes : 60 };
}

/* The day of the month and of the year come from the date field, so one field serves three ways. */
export function whenOf(d: Draft): { at: string } | { repeat: Repeat } {
  const [, month, day] = d.date.split("-").map(Number);
  if (d.way === "once") return { at: d.date + "T" + d.time };
  if (d.way === "every") return { repeat: { kind: "every", minutes: d.gap } };
  if (d.way === "daily") return { repeat: { kind: "daily", at: d.time } };
  if (d.way === "weekly") return { repeat: { kind: "weekly", at: d.time, days: [...d.days].sort((a, b) => a - b) } };
  if (d.way === "monthly") return { repeat: { kind: "monthly", at: d.time, day } };
  return { repeat: { kind: "yearly", at: d.time, month, day } };
}
export const ready = (d: Draft) => d.way === "every" || /^\d{2}:\d{2}$/.test(d.time) && (d.way === "daily" || (d.way === "weekly" ? d.days.length > 0 : /^\d{4}-\d{2}-\d{2}$/.test(d.date)));

/* Only what was touched is sent, so renaming one never moves it. */
export function changesOf(r: Reminder, d: Draft) {
  const was = draftOf(r), moved = JSON.stringify(whenOf(was)) !== JSON.stringify(whenOf(d));
  return { revision: r.revision, ...(d.what.trim() !== r.what && { what: d.what.trim() }), ...(moved && whenOf(d)) };
}

/* When to ask again: on the dot when one is close, otherwise now and then. */
export const askIn = (next: number | null) => Math.min(30000, Math.max(1000, next === null ? 30000 : next * 1000 + 400));

export const CHANGED = "anima-reminders";
export const RANG = "anima-rang";
