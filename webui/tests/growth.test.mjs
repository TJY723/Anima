import assert from "node:assert/strict";
import test from "node:test";
import * as bond from "../src/lib/bond.ts";

const trait = { key: "warm", label: "更愿意表达", days: 3, muted: false };
const page = {
  enabled: true, revision: 27, paused: false, relationship_revision: 5, muted: ["brief", "growth_joy"],
  growth_rules: { window_days: 90, min_days: 3, min_hours: 48, fresh_days: 45 },
  growth_locked: false, growth: [trait], growth_choices: { warm: "被理解", joy: "分享好消息" },
};

test("the growth controls send the relationship revision and preserve other settings", () => {
  const change = bond.toggleGrowth(page, "warm");
  assert.deepEqual(change, { revision: 5, muted: ["brief", "growth_joy", "growth_warm"] });
  assert.deepEqual(page.muted, ["brief", "growth_joy"]);
  const current = { ...page, relationship_revision: 6, muted: change.muted, growth: [{ ...trait, muted: true }] };
  assert.deepEqual(bond.toggleGrowth(current, "warm"), { revision: 6, muted: ["brief", "growth_joy"] });
});

test("old servers, unknown keys, paused and locked pairs cannot receive a stale toggle", () => {
  assert.equal(bond.growthReady({ enabled: true, revision: 3 }), false);
  assert.equal(bond.growthReady({ ...page, relationship_revision: 0 }), true);
  assert.equal(bond.toggleGrowth(page, "other"), null);
  assert.equal(bond.toggleGrowth({ ...page, paused: true }, "warm"), null);
  assert.equal(bond.toggleGrowth({ ...page, growth_locked: true }, "warm"), null);
  assert.equal(bond.toggleGrowth({ ...page, growth: [] }, "warm"), null);
});

test("growth explanations reflect the server thresholds and UTC dates", () => {
  const message = bond.growthRuleText({ min_days: 8, min_hours: 65, fresh_days: 37, window_days: 82 });
  for (const value of ["8", "65", "37", "82", "UTC"]) assert.ok(message.includes(value));
  assert.equal(bond.growthDay("2026-11-30T23:47:00.000+00:00"), "2026 年 11 月 30 日");
  assert.equal(bond.growthDay("2026-12-01T00:47:00+08:00"), "2026 年 11 月 30 日");
});

test("only a matching fresh correction can be undone, preserving the prior owner interpretation", () => {
  const source = { id: "event-2", correction: "joy" };
  const undo = bond.growthUndo(6, source);
  assert.deepEqual(undo, { revision: 6, reading: { id: "event-2", kind: "joy" } });
  assert.equal(bond.growthUndo(7, { id: "event-1", correction: null }).reading.kind, "auto");
});

test("a relationship mutation updates growth without overwriting stage settings", () => {
  const next = bond.withGrowth(page, { revision: 6, paused: true, muted: ["brief"], growth: [], feelings: { locked: false } });
  assert.equal(next.revision, 27);
  assert.equal(next.relationship_revision, 6);
  assert.deepEqual(next.muted, ["brief"]);
  assert.deepEqual(next.growth, []);
  assert.equal(next.paused, true);
  assert.equal(page.paused, false);
  assert.equal(bond.withGrowth(next, { revision: 5, paused: false, muted: [], growth: [trait], feelings: { locked: false } }), next);
});
