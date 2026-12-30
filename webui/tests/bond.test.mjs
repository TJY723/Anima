import assert from "node:assert/strict";
import test from "node:test";
import { changeOf, draftOf, nowOf, sinceWords } from "../src/lib/bond.ts";
import { dayWords } from "../src/lib/time.ts";

const names = ["初识", "熟悉", "亲近", "交心", "相伴"];
const bond = (more = {}) => ({
  enabled: true, revision: 4, stage: 3, chosen: false, held: false, paused: false, days: 23, why: [], open: "", can_write: true,
  view: { text: "你比我想的还倔。", by: "ta", at: "2026-12-20T02:00:00Z", from: null },
  stages: names.map((name, i) => ({ stage: i + 1, name, how: name + "的样子", usual: { name, how: name + "的样子" }, at: null })), ...more,
});

test("only what was changed is sent", () => {
  const b = bond(), d = draftOf(b);
  assert.equal(nowOf(b).name, "亲近");
  assert.equal(changeOf(b, d), null);
  assert.deepEqual(changeOf(b, { ...d, stage: 5, held: true }), { revision: 4, stage: 5, held: true });
  const words = d.words.map((w, i) => i === 4 ? { name: " 家人 ", how: w.how } : w);
  assert.deepEqual(changeOf(b, { ...d, words }), { revision: 4, words: { 5: { name: "家人", how: "相伴的样子" } } });
  assert.deepEqual(changeOf(b, { ...d, view: "" }), { revision: 4, view: "" });
});

test("an emptied field means the usual words", () => {
  const b = bond(), empty = draftOf(b);
  empty.words[1] = { name: "", how: "" };
  assert.equal(changeOf(b, empty), null);
  b.stages[1] = { ...b.stages[1], name: "饭搭子" };
  assert.deepEqual(changeOf(b, empty), { revision: 4, words: { 2: { name: "", how: "" } } });
});

test("the line beside the stage never shows a score", () => {
  assert.equal(sinceWords(bond(), "11 月 3 日"), "从 11 月 3 日起，聊过 23 天");
  assert.equal(sinceWords(bond(), "昨天"), "从昨天起，聊过 23 天");
  assert.equal(sinceWords(bond({ held: true }), "昨天"), "停在这里，不会自己变");
  assert.equal(sinceWords(bond({ days: 0 }), ""), "从第一句话开始算");
  assert.equal(sinceWords(bond({ days: 0, chosen: true }), "今天"), "从今天起");
});

test("days are written the way people say them", () => {
  const now = new Date(2026, 11, 28, 9);
  assert.equal(dayWords(new Date(2026, 11, 28, 1).toISOString(), now), "今天");
  assert.equal(dayWords(new Date(2026, 11, 27, 23).toISOString(), now), "昨天");
  assert.equal(dayWords(new Date(2026, 10, 3).toISOString(), now), "11 月 3 日");
  assert.equal(dayWords(new Date(2025, 10, 3).toISOString(), now), "2025 年 11 月 3 日");
});
