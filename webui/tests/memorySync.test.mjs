import { test } from "node:test";
import assert from "node:assert/strict";
import { syncMemories } from "../src/lib/memorySync.ts";

const item = id => ({ id, created_at: "2026-01-01", content: id });
const old = { cursor: 3, epoch: 0, mems: [item("c"), item("a")] };
const newer = { cursor: 6, epoch: 0 };
const part = { until: 6, epoch: 0, more: false, cursor: 6, items: [item("b")], removed: [] };

test("没有变化时复用列表，更新时按原顺序合并，忽略的旧记录不会重现", async () => {
  assert.equal(await syncMemories(old, old, assert.fail), old);
  const result = await syncMemories(old, newer, async (after, until) => {
    assert.equal(until, 6);
    if (after === 3) return { ...part, cursor: 4, more: true, removed: ["c"] };
    assert.equal(after, 4);
    return { ...part, items: [{ ...item("a"), content: "已修改" }] };
  });
  assert.deepEqual(result.mems.map(m => m.content), ["b", "已修改"]);
  assert.deepEqual(old.mems.map(m => m.content), ["c", "a"]);
});

test("彻底删除会重置浏览器里的列表，包括加载期间发生的删除", async () => {
  let reads = 0;
  const result = await syncMemories(old, newer, async after => {
    assert.equal(after, reads++ ? 0 : 3);
    return { ...part, epoch: 1 };
  });
  assert.deepEqual(result.mems, [item("b")]);
  assert.equal(result.epoch, 1);
  const empty = await syncMemories(old, { cursor: 0, epoch: 1 }, assert.fail);
  assert.deepEqual(empty.mems, []);
});

test("网络错误和停滞的同步位置不覆盖用户正在看的列表", async () => {
  const snapshot = structuredClone(old);
  await assert.rejects(syncMemories(old, newer, async after => {
    if (after === 3) return { ...part, more: true, cursor: 4, removed: ["a"] };
    throw new Error("断开连接");
  }), /断开连接/);
  await assert.rejects(syncMemories(old, newer, async () => ({ ...part, more: true, cursor: 3 })), /未能完整同步/);
  assert.deepEqual(old, snapshot);
});
