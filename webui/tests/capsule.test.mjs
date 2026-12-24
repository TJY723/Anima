import { test } from "node:test";
import assert from "node:assert/strict";
import { initialCapsule, selectedText, sameSelection } from "../src/lib/capsule.ts";

const entries = [
  { id: "a", revision: 1, section: "关于我", visibility: "private", line: "个人日程" },
  { id: "b", revision: 7, section: "关于我", visibility: "public", line: "喜欢举例" },
  { id: "c", revision: 2, section: "星舟的专属脉络", visibility: "shareable", line: "协作方式" },
];

test("只有公开条目默认勾选，复制结果不含其他内容和内部编号", () => {
  const selected = initialCapsule(entries);
  assert.deepEqual([...selected], ["b"]);
  const text = selectedText(entries, selected);
  assert.ok(text.includes("喜欢举例"));
  assert.doesNotMatch(text, /个人日程|协作方式|星舟|revision|visibility|private/);
  assert.equal(selectedText(entries, new Set()), "");
  assert.match(selectedText(entries, new Set(["a", "c"])), /个人日程[\s\S]*星舟的专属脉络[\s\S]*协作方式/);
});

test("改变所选条目的版本、可见性、归属、顺序或正文后必须重新核对", () => {
  const ids = new Set(["a", "b"]);
  assert.ok(sameSelection(entries, entries.slice(0, 2), ids));
  assert.ok(!sameSelection(entries, entries.slice(1), ids));
  assert.ok(!sameSelection(entries, Array.from(entries).reverse(), ids));
  for (const change of [{ revision: 2 }, { visibility: "public" }, { line: "更新" }, { section: "新名" }]) {
    const updated = [{ ...entries[0], ...change }, ...entries.slice(1)];
    assert.ok(!sameSelection(entries, updated, ids));
  }
});

test("permanent instructions never include selected memories, task prompts never include raw handoffs", async () => {
  const { composePrompt, mobileTask } = await import("../src/lib/capsule.ts");
  const picked = selectedText(entries, new Set(["a"]));
  assert.equal(composePrompt("memory", "草稿", picked), picked);
  assert.equal(composePrompt("standing", " 先听完 ", picked), "先听完");
  assert.match(composePrompt("chat", "先听完", picked), /^先听完[\s\S]*个人日程/);
  const read = mobileTask("下一步呢", false, "城市声音");
  assert.match(read, /城市声音.*下一步呢/);
  assert.match(read, /get_project/);
  assert.doesNotMatch(read, /update_project_task|个人日程/);
  assert.match(mobileTask("处理录音", true, "城市声音"), /update_project_task.*revision/);
});
