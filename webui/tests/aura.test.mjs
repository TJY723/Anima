import { test } from "node:test";
import assert from "node:assert/strict";
import { auraFor, moodHue, gestureFor } from "../src/lib/aura.ts";

const reading = { enabled: true, locked: false, inferred: false, current: "apology", strength: .24 };

test("the flame follows the current emotion, never the soul name, old messages or a timer", () => {
  const soft = auraFor(reading);
  const care = auraFor({ ...reading, current: "care" });
  const bright = auraFor({ ...reading, current: "joy" });
  assert.notEqual(soft.form, care.form);
  assert.notEqual(bright.form, care.form);
  assert.notEqual(soft.hue, care.hue);
  assert.deepEqual(soft, auraFor({ ...reading, mood: "自定义", timeline: [{kind:"joy"}], last_at: "yesterday" }));
  const strong = auraFor({ ...reading, strength: .91 });
  assert.ok(strong.height > soft.height);
  assert.ok(strong.seconds < soft.seconds);
  assert.equal(strong.bars, 3);
  assert.equal(soft.bars, 1);
});

test("off, fixed, uncertain and resting readings never imply a known intensity", () => {
  for (const input of [{ enabled: false }, { locked: true }, { inferred: true }, { current: "" }]) {
    const view = auraFor({ ...reading, ...input });
    assert.deepEqual(view, auraFor({ ...reading, current: "joy", strength: .9, ...input }));
    assert.equal(view.bars, 0);
    assert.equal(view.moving, input.current === "");
  }
  assert.notEqual(auraFor({ ...reading, enabled:false }).form, auraFor({ ...reading, locked:true }).form);
  assert.deepEqual(auraFor({ ...reading, paused:true }), auraFor(reading));
});

test("unknown signals and invalid levels do not produce invalid geometry", () => {
  assert.equal(auraFor({ ...reading, current: "unknown" }).form, "rest");
  for (const strength of [0, -1, 1, 12, NaN, Infinity]) {
    const view = auraFor({ ...reading, strength });
    assert.ok(view.height > 0 && view.height <= 1.2);
    assert.ok(view.seconds >= 4 && view.seconds <= 10);
  }
});

test("temperament changes motion without changing the reading or inventing intensity", () => {
  const vivid = auraFor({...reading, strength:.85, current:"joy"});
  const quiet = auraFor({...reading, strength:.12, current:"joy"});
  assert.ok(gestureFor("playful", vivid).lift > gestureFor("calm", vivid).lift);
  assert.ok(gestureFor("frank", vivid).angle < gestureFor("gentle", vivid).angle);
  assert.ok(gestureFor("gentle", vivid).lift > gestureFor("gentle", quiet).lift);
  for (const flag of [{enabled:false}, {locked:true}, {inferred:true}]) {
    const g = gestureFor("playful", auraFor({...reading,...flag}));
    assert.equal(g.lift + g.angle, 0);
  }
  assert.equal(moodHue("开心"), moodHue("愉悦"));
  assert.notEqual(moodHue("挂念"), moodHue("温暖"));
  assert.equal(moodHue("constructor", 203), 203);
});
