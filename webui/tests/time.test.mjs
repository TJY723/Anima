import {test} from "node:test";
import assert from "node:assert/strict";
import { dateWords, dayNumber, groupTime, levelOf, lunarDay, shelfOf, spanOf, stampOf, turnWords, zone } from "../src/lib/time.ts";

const now = new Date(2026, 11, 23, 15, 0); // Wednesday
const at = (...d) => new Date(...d).toISOString();

test("time is grouped by calendar days where the reader lives, not by elapsed hours", () => {
  assert.equal(spanOf(at(2026, 11, 23, 0, 1), now), "今天");
  assert.equal(spanOf(at(2026, 11, 22, 23, 59), now), "本周");
  assert.equal(spanOf(at(2026, 11, 21, 0, 0), now), "本周");
  assert.equal(spanOf(at(2026, 11, 20, 23, 59), now), "本月");
  assert.equal(spanOf(at(2026, 10, 30), now), "更早");
  assert.equal(spanOf(at(2025, 11, 23), now), "更早");
  assert.equal(spanOf("2026-12-23", now), "今天");
  assert.equal(spanOf(at(2026, 11, 20, 12), new Date(2026, 11, 21, 9)), "本月", "Sunday belongs to the week before");
  assert.equal(spanOf(at(2026, 11, 30), new Date(2027, 0, 2)), "本周", "a week can span two years");
});

test("each time is written the way people say it and only once in a row", () => {
  assert.equal(stampOf(at(2026, 11, 23, 9, 5), now), "09:05");
  assert.equal(stampOf("2026-12-23", now), "今天");
  assert.equal(stampOf(at(2026, 11, 22, 9), now), "昨天");
  assert.equal(stampOf(at(2026, 11, 21, 9), now), "周一");
  assert.equal(stampOf("2026-08-17", now), "8月17日");
  assert.equal(stampOf("2024-08-07", now), "2024.8.7");
  const rows = ["2026-12-21", "2026-12-21", "2026-12-02", "2026-11-02"].map((d, i) => ({ key: String(i), at: d, type: "met" }));
  assert.deepEqual(groupTime(rows, now).map(g => [g.span, g.rows.map(r => r.again)]), [["本周", [false, true]], ["本月", [false]], ["更早", [false]]]);
});

test("the first day together counts as day one", () => {
  assert.equal(dayNumber(at(2026, 11, 23, 23), now), 1);
  assert.equal(dayNumber(at(2026, 11, 22, 23), now), 2);
  assert.equal(dayNumber(at(2027, 0, 1), now), 1);
});

test("days to come read naturally", () => {
  const say = (next_on, days) => dateWords({ next_on, days }, now);
  assert.equal(say("2026-12-23", 0), "今天");
  assert.equal(say("2026-12-24", 1), "明天");
  assert.equal(say("2026-12-26", 3), "周六，3 天后");
  assert.equal(say("2027-01-20", 28), "1月20日，28 天后");
  assert.equal(say("2027-08-17", 237), "2027年8月17日");
  assert.equal(say("2026-12-01", -22), "12月1日");
});

test("the lunar day uses traditional names, and levels fall back to pinning", () => {
  assert.equal(lunarDay(new Date(2026, 1, 17, 12)), "正月初一");
  assert.match(lunarDay(now), /^冬月(初|十|廿|二十|三十)/);
  assert.equal(levelOf({ pinned: 1 }), "core");
  assert.equal(levelOf({ pinned: 0, level: "habit" }), "habit");
  assert.equal(zone(new Date()), -new Date().getTimezoneOffset());
});

test("one thing has one shelf, whether it was saved, noticed or lived", () => {
  const memory = (level) => ({ type: "memory", item: { pinned: 0, level } });
  assert.deepEqual(["core", "milestone", "habit", "daily"].map(l => shelfOf(memory(l))), ["core", "milestone", "habit", "daily"]);
  assert.equal(shelfOf({ type: "insight", item: {} }), "habit");
  assert.equal(shelfOf({ type: "moment", item: { kind: "plan" } }), "milestone");
  assert.equal(shelfOf({ type: "moment", item: { kind: "thanks" } }), "daily");
  assert.equal(turnWords({ title: "我的生日", turns: 27 }), "，27 岁");
  assert.equal(turnWords({ title: "相识", turns: 2 }), "，2 周年");
  assert.equal(turnWords({ title: "看展", turns: null }), "");
});
