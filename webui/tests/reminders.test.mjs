import assert from "node:assert/strict";
import test from "node:test";
import { askIn, called, changesOf, draftOf, ready, whenOf } from "../src/lib/reminders.ts";
import { turnsOf } from "../src/lib/talk.ts";

const one = more => ({ id: "rmd_1", what: "交房租", at: "2026-12-29T15:00", due_at: "2026-12-29T07:00:00Z", repeat: null, on: true, place: "Anima", revision: 3, when: "", next: "", ...more });

test("what was not touched is not sent", () => {
  const r = one();
  assert.deepEqual(changesOf(r, draftOf(r)), { revision: 3 });
  assert.deepEqual(changesOf(r, { ...draftOf(r), what: " 交水费 " }), { revision: 3, what: "交水费" });
  assert.deepEqual(changesOf(r, { ...draftOf(r), time: "16:30" }), { revision: 3, at: "2026-12-29T16:30" });
});

test("every way of repeating says exactly what the server asks for", () => {
  const d = draftOf(one());
  assert.deepEqual(d.days, [1]);
  assert.deepEqual(whenOf({ ...d, way: "daily" }), { repeat: { kind: "daily", at: "15:00" } });
  assert.deepEqual(whenOf({ ...d, way: "weekly", days: [4, 0] }), { repeat: { kind: "weekly", at: "15:00", days: [0, 4] } });
  assert.deepEqual(whenOf({ ...d, way: "monthly" }), { repeat: { kind: "monthly", at: "15:00", day: 29 } });
  assert.deepEqual(whenOf({ ...d, way: "yearly" }), { repeat: { kind: "yearly", at: "15:00", month: 12, day: 29 } });
  assert.deepEqual(whenOf({ ...d, way: "every", gap: 45 }), { repeat: { kind: "every", minutes: 45 } });
});

test("a repeated one opens as it is", () => {
  const r = one({ repeat: { kind: "weekly", at: "19:00", days: [0, 2] } });
  assert.deepEqual(changesOf(r, draftOf(r)), { revision: 3 });
  assert.equal(draftOf(r).time, "19:00");
});

test("a week needs a day and a clock needs an hour", () => {
  const d = draftOf(one());
  assert.equal(ready({ ...d, way: "weekly", days: [] }), false);
  assert.equal(ready({ ...d, time: "" }), false);
  assert.equal(ready({ ...d, way: "every", time: "" }), true);
  assert.equal(ready({ ...d, date: "" }), false);
  assert.equal(ready({ ...d, way: "daily", date: "" }), true);
});

test("the page asks on the dot and otherwise now and then", () => {
  assert.equal(askIn(null), 30000);
  assert.equal(askIn(5), 5400);
  assert.equal(askIn(0), 1000);
  assert.equal(askIn(4000), 30000);
});

test("a reminder stays under the answer that promised it", () => {
  const line = (id, role, reminders) => ({ id, role, content: "好", turn: "t1", receipt: null, occurred_at: "2026-12-28T10:00:0" + id + "Z", reminders });
  assert.equal(turnsOf([line("1", "user"), line("2", "assistant", [one()])])[0].reminders[0].what, "交房租");
  assert.equal(called(""), "叫你一声");
});
