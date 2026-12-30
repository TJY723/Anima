import { kindLabel, toDate } from "./labels";
import { chapterOf, type Entry } from "./lib/archive";
import { asYou } from "./lib/personal";

/* One name for one record, wherever it is listed. */
export function entryTitle(row: Entry) {
  switch (row.type) {
    case "memory": return asYou(row.item.content.trimStart().split(/\r?\n/, 1)[0]);
    case "insight": return row.item.category === "用语" ? "「" + row.item.term + "」" : row.item.meaning;
    case "moment": return row.item.label + (row.item.topic_label ? " · " + row.item.topic_label : "");
  }
}

export function entryLabel(row: Entry) {
  switch (row.type) {
    case "memory": return kindLabel(row.item.kind);
    case "insight": return "默契 · " + row.item.category;
    case "moment": return chapterOf(row) === "plans" ? "约定" : "相处经历";
  }
}

export function dayLabel(iso: string, today = new Date()) {
  const day = toDate(iso);
  if (Number.isNaN(day.getTime())) return "";
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((midnight(today) - midnight(day)) / 86400000);
  if (ago === 0) return "今天";
  if (ago === 1) return "昨天";
  const date = day.getMonth() + 1 + "月" + day.getDate() + "日";
  return day.getFullYear() === today.getFullYear() ? date : day.getFullYear() + "年" + date;
}
