import {test} from "node:test";
import assert from "node:assert/strict";
import { askAbout, costWords, monthName, nearHours, quietWords, rulesOf, sentWords } from "../src/lib/life.ts";

const off = { day: false, journal: false, care: false, weekly: 2, quiet_from: 22, quiet_to: 8, topics: ["dates"] };
const day = (now) => ["07:30", "09:00", "12:00", "15:00", "18:00", "22:00"].map((at, i) =>
  ({ at, doing: "做事", energy: "", when: i < now ? "past" : i === now ? "now" : "next" }));

test("the price and what leaves the computer cover exactly what is on", () => {
  assert.equal(costWords(off), "");
  assert.equal(sentWords(off), "");
  assert.equal(costWords({ ...off, day: true }), "作息每天 1 次");
  assert.equal(costWords({ ...off, care: true, weekly: 3 }), "主动关心每周最多 3 次");
  assert.match(costWords({ ...off, day: true, journal: true, care: true }), /作息.*日记.*回顾.*主动关心/);
  assert.match(sentWords({ ...off, journal: true }), /当天你们的私聊/);
  assert.doesNotMatch(sentWords({ ...off, day: true }), /私聊/);
});

test("only the rules are sent back, never the notice or the model's name", () => {
  const life = { ...off, model: { key: "k", provider_name: "p", model: "m" }, stale: false, notice: "注意", tries: 6 };
  assert.deepEqual(rulesOf(life), off);
});

test("a phone opens on the hours around now", () => {
  assert.deepEqual([...nearHours(day(1))], ["09:00", "12:00", "15:00"]);
  assert.deepEqual([...nearHours(day(5))], ["15:00", "18:00", "22:00"]);
  assert.deepEqual([...nearHours(day(-1))], ["07:30", "09:00", "12:00"], "before the day begins");
  assert.equal(nearHours(day(0).slice(0, 2)).size, 2);
});

test("words for the night, a month and a question", () => {
  assert.equal(quietWords(22, 8), "22:00 到第二天 08:00");
  assert.equal(quietWords(1, 7), "01:00 到 07:00");
  assert.equal(quietWords(0, 0), "全天都可以");
  assert.equal(monthName("2026-06-01"), "6 月");
  assert.match(askAbout("那只怀表"), /^你今天.*怀表/);
});
