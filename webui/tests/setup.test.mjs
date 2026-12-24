import { personalMemories } from "../src/lib/personal.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { stage, connectionState, startStep, checkedMemory } from "../src/lib/setup.ts";

test("首页按权限展示刚写下的公用偏好，不混入别的角色", () => {
  const notes = ["other", "global", "partner"].map((namespace_id, i) => ({
    namespace_id, created_at: String(i), updated_at: String(i),
  }));
  const soul = { character_namespace_id: "partner", share_global: true };
  const visible = (s) => personalMemories(notes, s, "global", true).map(x => x.namespace_id);
  assert.deepEqual(visible(soul), ["partner", "global"]);
  assert.deepEqual(visible({ ...soul, share_global: false }), ["partner"]);
});

test("存了原文不能算整理完成", () => {
  const initial = { total: 1000, remaining: 1000, configured: false, running: false };
  assert.deepEqual(stage(initial), { read: 0, percent: 0, label: "原文已保存，尚未配置整理模型" });
  assert.equal(stage({ ...initial, total: 0, remaining: 0 }).percent, 0);
  assert.equal(stage({ ...initial, configured: true, remaining: 200, running: true }).percent, 80);
  assert.equal(stage({ ...initial, remaining: 0 }).percent, 100);
  assert.equal(stage({ ...initial, total: 20001, remaining: 1 }).percent, 99);
  assert.match(stage({ ...initial, configured: true, paused: true }).label, /暂停/);
  assert.match(stage({ ...initial, configured: true, failed: true }).label, /检查/);
});

test("写入配置、建立连接和真正读到记忆分开显示", () => {
  assert.match(connectionState(null), /等待/);
  assert.match(connectionState({connected: true, recalled: false}), /等待读取/);
  assert.match(connectionState({connected: true, recalled: true}), /成功/);
});

test("回到上次步骤时不会再次创建灵魂", () => {
  assert.equal(startStep(false, "3"), 0);
  assert.equal(startStep(true, "done"), 1);
  assert.equal(startStep(true, "2"), 2);
  assert.equal(startStep(true, "3"), 3);
  assert.equal(startStep(true, "4"), 4);
  assert.equal(startStep(true, "9"), 1);
});

test("回看刚保存的偏好只展示该条命中，切换场合不能代用其他结果", () => {
  const notes = [{ id: "other", content: "另一条" }, { id: "saved", content: "刚刚记下的" }];
  assert.deepEqual(checkedMemory(notes, "saved"), notes[1]);
  assert.equal(checkedMemory(notes.slice(0, 1), "saved"), undefined);
  assert.deepEqual(checkedMemory(notes), notes[0]);
  assert.equal(checkedMemory([]), undefined);
});
