import test from "node:test";
import assert from "node:assert/strict";
import { among, leftOut, mended, mergeTurns, moodRead, newKey, pastOf, pauseBefore, problemOf, groundWords, recalledIn, retrySource, savedLines, turnsOf, unknownIn } from "../src/lib/talk.ts";

const line = (id, role, content, minute, turn = null, receipt = null) =>
  ({ id, role, content, occurred_at: new Date(2026, 11, 23, 20, minute).toISOString(), turn, receipt });

test("保存过的话按一问一答收拢，没有回复的一句也保留", () => {
  const turns = turnsOf([
    line("e0", "assistant", "上一页留下的回答", 0),
    line("e1", "user", "旧版本的话", 1), line("e2", "assistant", "旧版本的回答", 1),
    line("e3", "user", "没有等到回答", 5, "aaaaaaaa"),
    line("e4", "user", "再说一句", 6, "bbbbbbbb"), line("e5", "assistant", "听到了", 6, "bbbbbbbb", { memories: [] }),
  ]);
  assert.deepEqual(turns.map(t => [t.said, t.reply]), [
    [undefined, "上一页留下的回答"], ["旧版本的话", "旧版本的回答"], ["没有等到回答", undefined], ["再说一句", "听到了"]]);
  assert.equal(savedLines(turns), 6);
  assert.ok(turns[3].receipt);
});

test("要保存的一轮不会带上没保存的话", () => {
  const turns = [
    { key: "1", at: "1", said: "可以记", reply: "好", state: "done", saved: true },
    { key: "2", at: "2", said: "别记这句", reply: "嗯", state: "done", saved: false },
    { key: "3", at: "3", said: "没发出去", state: "failed", saved: true },
    { key: "4", at: "4", said: "只是看看", state: "look", saved: false },
  ];
  assert.deepEqual(pastOf(turns, true).map(l => l.content), ["可以记", "好"]);
  assert.deepEqual(pastOf(turns, false).map(l => l.content), ["可以记", "好", "别记这句", "嗯"]);
  assert.equal(pastOf(Array.from({ length: 30 }, () => turns[0]), true).length, 24);
});

test("重新读取时，只有这个窗口知道的内容不会丢", () => {
  const fresh = turnsOf([line("e1", "user", "甲", 1, "aaaaaaaa"), line("e2", "assistant", "乙", 1, "aaaaaaaa"), line("e3", "user", "丙", 9, "cccccccc")]);
  const at = m => new Date(2026, 11, 23, 20, m).toISOString();
  const here = [
    { key: "aaaaaaaa", at: at(1), said: "甲", reply: "乙", state: "done", saved: true, result: { reply: "乙" } },
    { key: "unsaved1", at: at(5), said: "悄悄话", state: "done", saved: false },
    { key: "cccccccc", at: at(9), said: "丙", state: "waiting", saved: true },
    { key: "goneaway", at: at(8), said: "别处收回了", state: "done", saved: true },
    { key: "earlier1", at: at(0), said: "更早的一页", state: "done", saved: true },
  ];
  const merged = mergeTurns(fresh, here);
  assert.deepEqual(merged.map(t => t.said), ["更早的一页", "甲", "悄悄话", "丙"]);
  assert.equal(merged[1].result.reply, "乙");
  assert.equal(merged[3].state, "waiting");
});

test("另一个窗口重答后，旧的依据和核对结果不会贴到新回答上", () => {
  const fresh = turnsOf([line("q", "user", "甲", 1, "aaaaaaaa"), line("new", "assistant", "乙", 2, "aaaaaaaa")]);
  const old = { ...fresh[0], answer: "old", result: { reply: "旧回答" }, receipt: { memories: [{ id: "旧依据" }] } };
  const [merged] = mergeTurns(fresh, [old]);
  assert.equal(merged.answer, "new");
  assert.equal(merged.result, undefined);
  assert.equal(merged.receipt, null);
});

test("只有新版服务确认过的文字回执支持临时排除，改正和撤销不改写原回答", () => {
  const receipt = { memories: [{ id: "m", content: "周三" }], can_retry_without: true };
  const turn = { saved: true, state: "done", answer: "a", receipt, reply: "周三见" };
  assert.deepEqual(retrySource(turn, "m"), { answer_id: "a", memory_id: "m" });
  assert.equal(retrySource(turn, "other"), undefined);
  for (const change of [{ saved: false }, { state: "waiting" }, { answer: undefined }, { shots: [{}] },
    { receipt: { memories: receipt.memories } }]) assert.equal(retrySource({ ...turn, ...change }, "m"), undefined);
  const edited = mended({ id: "m", content: "周五" })(turn);
  assert.equal(recalledIn(edited)[0].content, "周五");
  assert.equal(recalledIn(mended({ id: "m", content: "周三" })(edited))[0].content, "周三");
  assert.equal(edited.reply, turn.reply);
  assert.equal(receipt.memories[0].content, "周三");
});

test("隔了一阵才重新写时间", () => {
  const now = new Date(2026, 11, 23, 22, 0);
  const turn = (...d) => ({ at: new Date(...d).toISOString() });
  assert.equal(pauseBefore(turn(2026, 11, 23, 21, 5), undefined, now), "21:05");
  assert.equal(pauseBefore(turn(2026, 11, 23, 21, 5), turn(2026, 11, 23, 21, 0), now), "");
  assert.equal(pauseBefore(turn(2026, 11, 23, 0, 5), turn(2026, 11, 22, 23, 58), now), "00:05");
  assert.equal(pauseBefore(turn(2026, 11, 22, 9, 5), undefined, now), "昨天 09:05");
  assert.equal(pauseBefore(turn(2025, 0, 2, 9, 5), undefined, now), "2025年1月2日 09:05");
});

const result = (over = {}) => ({
  audience: "dm", generated_by: "llm", history: [], knowledge: [],
  memories: [{ id: "mem_a", content: "周六去看海边的摄影展\n下午两点", level: "milestone" }, { id: "mem_b", content: "喜欢薄荷糖" }],
  decision: { blocked_private_count: 0 }, meta: { notes: [], dormant_skipped: 0 },
  compiled_context: { sections: [{ id: "vivid_memories", refs: ["mem_a"] }] }, ...over,
});

test("回执只算真正带上的回忆，并说明略过了什么", () => {
  const r = result();
  assert.deepEqual(recalledIn({ result: r }), [{ id: "mem_a", content: "周六去看海边的摄影展\n下午两点", level: "milestone" }]);
  assert.equal(groundWords(recalledIn({ result: r }).length), "依据 1");
  assert.deepEqual(leftOut(r), ["1 条有些关联，这次没有放进去"]);
  const group = leftOut(result({ audience: "group", decision: { blocked_private_count: 3 }, memories: [] }));
  assert.deepEqual(group, ["3 条私密的回忆，在群聊里不能提", "你们私聊的原话，在群聊里一律不带"]);
  assert.deepEqual(recalledIn({ receipt: { memories: [{ id: "m" }] } }), [{ id: "m" }]);
});

test("记不得的回答，重新打开以后仍然写明记不得", () => {
  assert.equal(unknownIn({ result: result({ asked: "none" }) }), true);
  assert.equal(unknownIn({ receipt: { memories: [{ id: "m" }], asked: "none" } }), true);
  assert.equal(unknownIn({ receipt: { memories: [{ id: "m" }], asked: null } }), false);
  assert.equal(unknownIn({}), false);
});

test("没有回复时说出真正的原因", () => {
  const notes = ["还没有配置结果排序模型，使用默认排序", "没有取得模型回复（今日外部模型用量已达上限（9 / 9 tokens）），以下只展示记忆检查结果。"];
  assert.equal(problemOf(result({ meta: { notes } })), "今日外部模型用量已达上限（9 / 9 tokens）");
  assert.equal(problemOf(result({ meta: { notes: [] } })), "模型这次没有返回文字");
  assert.equal(problemOf(result({ meta: { notes: ["没有取得模型回复（模型接口返回 HTTP 503，模型服务暂时无法使用，请稍后重试），以下只展示记忆检查结果。"] } })),
    "模型服务暂时无法使用，请稍后重试");
  assert.equal(problemOf(result({ meta: { notes: ["没有取得模型回复（模型接口返回 HTTP 418），以下只展示记忆检查结果。"] } })), "模型这次没有返回文字");
});

test("外文名字两边留空，中文名字不留", () => {
  assert.equal("由" + among("DeepSeek") + "回复", "由 DeepSeek 回复");
  assert.equal("由" + among("本机模型") + "回复", "由本机模型回复");
});

test("每一轮的编号符合服务端的要求且不重复", () => {
  const keys = new Set(Array.from({ length: 200 }, newKey));
  assert.equal(keys.size, 200);
  for (const key of keys) assert.match(key, /^[0-9A-Za-z_-]{8,64}$/);
});

test("the mood read from the whole exchange takes the place of the first guess", () => {
  const turn = { key: "a", at: "", state: "done", saved: true, was: { mood: "嘴硬", felt: "m1" }, mood: { from: "嘴硬", to: "warm" } };
  assert.deepEqual(moodRead(turn, { id: "m2", mood: "踏实" }).mood, { from: "嘴硬", to: "踏实" });
  assert.equal(moodRead(turn, { id: "m2", mood: "嘴硬" }).mood, undefined);
  assert.equal(moodRead(turn, { id: "m1", mood: "踏实" }), turn);
  assert.equal(moodRead(turn, null), turn);
});
