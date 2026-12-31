import test from "node:test";
import assert from "node:assert/strict";
import * as handoff from "../src/lib/handoff.ts";

const now = Date.parse("2026-12-20T10:30:00Z");
const thread = { item_id: "qq-topic", source: "qq", title: "摄影展构图", revision: 2,
  created_at: "2026-12-20T10:00:00Z", expires_at: "2026-12-20T12:00:00Z" };
const detail = { ...thread, options: [], selected: null };
const from = { item_id: thread.item_id, used: true, source: thread.source, expires_at: thread.expires_at };

test("接续前能看清传送的方向、可见内容和时限", () => {
  for (const ways of [["web_to_qq"], ["qq_to_web"], ["qq_to_web", "web_to_qq"]]) {
    const hint = handoff.wayWords(ways, "暮色");
    assert.match(hint, /话题名/);
    assert.match(hint, /选项/);
    assert.match(hint, /原话/);
    assert.match(hint, /附件/);
    assert.match(hint, /2 小时/);
    assert.match(hint, /确认接续到/);
  }
});

test("普通话题只显示名称，单项讨论不显示为已确认", () => {
  const topic = handoff.sharedWords(detail);
  assert.match(topic, /只.*话题名/);
  assert.doesNotMatch(topic, /这一项|这几项|选定/);
  const one = { ...detail, options: [{ position: 2, label: "雨后橱窗" }] };
  assert.match(handoff.sharedWords(one), /只.*讨论|没有确认/);
  assert.doesNotMatch(handoff.sharedWords({ ...one, selected: 2 }), /没有确认|只.*讨论/);
  assert.match(handoff.sharedWords({ ...one, options: [...one.options, { position: 3, label: "海边" }] }), /这几项/);
});

test("换端、失效或时间不匹配的结果无法作为当前回答的依据", () => {
  assert.equal(handoff.isReceiptFor(from, detail, now), true);
  for (const change of [{ item_id: "other" }, { source: "webui" }, { expires_at: "2026-12-20T12:01:00Z" }])
    assert.equal(handoff.isReceiptFor(from, { ...detail, ...change }, now), false);
  assert.equal(handoff.isReceiptFor(from, detail, Date.parse(from.expires_at)), false);
  assert.equal(handoff.isReceiptFor({ ...from, expires_at: "?" }, { ...detail, expires_at: "?" }, now), false);
});

test("首页候选过期即移除，保持原有顺序且不改写接口返回值", () => {
  const second = { ...thread, item_id: "earlier", source: "webui" };
  const list = [{ ...thread, expires_at: "2026-12-20T10:30:00Z" }, thread, second, { ...thread, expires_at: "invalid" }];
  assert.deepEqual(handoff.liveThreads(list, now), [thread, second]);
  assert.equal(list.length, 4);
});

test("自动预填必须仍对应当前获准的话题、来源与期限", () => {
  const draft = { text: handoff.pickUp(thread), item_id: thread.item_id, expires_at: thread.expires_at };
  assert.equal(handoff.liveHandoffDraft(draft, [thread], now), true);
  for (const change of [{ item_id: "other" }, { source: "webui" }, { title: "不同的话题" }, { expires_at: "2026-12-20T11:59:00Z" }])
    assert.equal(handoff.liveHandoffDraft(draft, [{ ...thread, ...change }], now), false);
  assert.equal(handoff.liveHandoffDraft(draft, [], now), false);
  assert.equal(handoff.liveHandoffDraft(draft, [thread], Date.parse(draft.expires_at)), false);
});
