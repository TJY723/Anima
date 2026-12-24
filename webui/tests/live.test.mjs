import assert from "node:assert/strict";
import test from "node:test";
import { common, letters, lineReader, pace } from "../src/lib/live.ts";

const time = (total, done) => { let n = 0, t = 0; while (n < total && t < 60) { n = pace(n, total, .016, done); t += .016; } return t; };

test("words come at a readable pace and never keep anyone waiting", () => {
  assert.ok(time(10, false) > .2 && time(10, false) < .6);
  assert.ok(time(400, true) < 2.5, String(time(400, true)));
  assert.equal(pace(5, 5, .016, false), 5);
  assert.ok(pace(0, 1000, 30, false) < 200, "a sleeping tab does not jump to the end");
});

test("a character is what a reader takes for one", () => {
  assert.deepEqual(letters("好👨‍👩‍👧。"), ["好", "👨‍👩‍👧", "。"]);
  assert.equal(common(letters("你好呀"), letters("你好。")), 2);
});

test("lines survive being cut anywhere", () => {
  const got = [], take = lineReader(l => got.push(l));
  for (const c of '\n{"say":"嗯。"}\n\n{"done":{"reply":"嗯。"}}\n') take(c);
  assert.deepEqual(got, [{ say: "嗯。" }, { done: { reply: "嗯。" } }]);
});
