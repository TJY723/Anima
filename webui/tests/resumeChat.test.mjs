import test from "node:test";
import assert from "node:assert/strict";
import { mergeTurns, recalledIn, turnsOf } from "../src/lib/talk.ts";
import { ConversationReads, extendBack, tabDrafts } from "../src/lib/resumeChat.ts";

const evidence = { provider: "local", model: "x", memories: [{ id: "source", content: "撤掉的依据" }] };
const line = (id, role, content, turn, receipt) => ({ id, role, turn, content, receipt, occurred_at: "2026-10-01T11:00:00Z" });
const pair = (name, msg, receipt = null) => [
  line(name + "-q", "user", "提问", name), line(name + "-a", "assistant", msg, name, receipt),
];
const previous = { ...turnsOf(pair("aa", "原文", evidence))[0],
  result: { memories: evidence.memories, compiled_context: { sections: [{ refs: ["source"] }] } },
  correction: { text: "过时信息" }, continuity: { source: "qq" } };

test("撤回了最后一轮，空快照不能把缓存当成更早的历史", () => {
  const draft = { key: "draft", saved: false, state: "done", at: previous.at, said: "留在这里" };
  const retry = { ...draft, key: "retry", saved: true, state: "failed" };
  assert.deepEqual(mergeTurns([], [previous, draft, retry], true), [draft, retry]);
});
test("同 ID 回答改字时，服务端同时收回的依据、标记和纠错入口均消失", () => {
  const [now] = mergeTurns(turnsOf(pair("aa", "订正")), [previous], true);
  assert.equal(now.reply, "订正");
  assert.deepEqual(recalledIn(now), []);
  assert.equal(now.result, undefined);
  assert.equal(now.correction, undefined);
  assert.equal(now.continuity, undefined);
});
test("回答没变但依据被删除，不回填原来发给模型的片段", () => {
  const [now] = mergeTurns(turnsOf(pair("aa", "原文")), [previous], true);
  assert.deepEqual(recalledIn(now), []);
  assert.equal(now.receipt, null);
  assert.equal(now.result, undefined);
});
test("刷新较短的新快照不会把过去页的撤回行插回到开头", () => {
  const earlier = { ...previous, key: "gone", at: "2025-01-01T00:00:00Z" };
  const fresh = turnsOf(pair("aa","原文"));
  assert.deepEqual(mergeTurns(fresh, [earlier], true).map(t => t.key), ["aa"]);
});
test("用户提问保留、回答已撤回时，不再播放或展示旧的附件", () => {
  const [now] = mergeTurns(turnsOf([pair("aa", "撤回")[0]]), [{ ...previous, drawn: [{ id: "image" }] }], true);
  assert.equal(now.said, "提问");
  assert.equal(now.answer, undefined);
  assert.equal(now.drawn, undefined);
  assert.deepEqual(recalledIn(now), []);
});

test("上一页要与最早一条重合，热更新、撤回或旧页延迟都不能拼出旧的一轮", () => {
  const latest = turnsOf(pair("aa", "已修正"));
  const page = { lines: [...pair("bb", "上轮"), pair("aa", "已修正")[0]], more: false };
  assert.deepEqual(extendBack(page, latest).map(t => t.reply), ["上轮", "已修正"]);
  assert.equal(extendBack(page, turnsOf(pair("cc", "新窗口已清理"))), undefined);
  assert.equal(extendBack(page, []), undefined);
});
test("翻页刚好切开一问一答，不能漏掉回复也不能重复", () => {
  const [q, a] = pair("bb", "答");
  const latest = turnsOf([a, ...pair("cc", "新")]);
  const page = { lines: [q, a], more: false };
  assert.deepEqual(extendBack(page, latest).map(t => [t.key, t.reply]), [["bb","答"],["cc","新"]]);
});
test("旧的读请求在两个窗口切换、关页、翻页后不能覆盖新内容", async () => {
  const read = new ConversationReads();
  const old = read.start();
  const newest = read.start();
  assert.equal(old(), false);
  assert.equal(newest(), true);
  read.cancel();
  assert.equal(newest(), false);
  const again = read.start();
  assert.equal(old(), false);
  assert.equal(again(), true);
});
test("前台恢复把快速重复事件合并为一次，切走取消未发的请求", async () => {
  const read = new ConversationReads();
  let calls = 0;
  const count = () => { calls++; };
  read.schedule(count); read.schedule(count); read.schedule(count);
  await new Promise(resolve => setTimeout(resolve, 260));
  assert.equal(calls, 1);
  read.schedule(count); read.cancel();
  await new Promise(resolve => setTimeout(resolve, 260));
  assert.equal(calls, 1);
});
test("刷新恢复当前窗口的私聊草稿，不把文字送到另一伙伴，锁定后清空", () => {
  const dict = new Map();
  const storage = { getItem: k => dict.get(k), setItem: (k,v) => dict.set(k,v), removeItem: k => dict.delete(k) };
  const drafts = tabDrafts(() => storage);
  drafts.save("a:dm","还没写完");
  drafts.save("b:dm","留在乙的页面");
  assert.equal(tabDrafts(() => storage).read("a:dm"), "还没写完");
  assert.equal(drafts.read("a:group"), "");
  assert.equal(drafts.read("b:dm"), "留在乙的页面");
  drafts.save("a:dm", "");
  assert.equal(drafts.read("a:dm"), "");
  drafts.clear();
  assert.equal(dict.size, 0);
  assert.equal(tabDrafts(() => { throw new Error("unavailable"); }).read("b:dm"), "");
});
