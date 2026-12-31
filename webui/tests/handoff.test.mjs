import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkWords, handoffOf, leadOf, leftWords, pickUp, placeOf, threadWords, wayWords } from "../src/lib/handoff.ts";
import { signsFor } from "../src/lib/manner.ts";
import { recalledIn, turnsOf } from "../src/lib/talk.ts";

// The very samples the server is tested with, so the two sides cannot drift apart unnoticed.
const sample = JSON.parse(readFileSync(new URL("../../tests/fixtures/anima15/continuity.json", import.meta.url), "utf8"));
const now = Date.parse("2026-12-20T10:30:00Z");
const link = { token_id: "demo-link", platform: "qq", state: "paired", mode: "both", room: false, deliver: false };

test("旧服务没有续聊字段时，不出现这个开关", () => {
  assert.equal(handoffOf({ ...link, ...sample.legacy_link }), undefined);
  assert.equal(handoffOf({ ...link, ...sample.disabled, platform: "wechat" }), undefined);
});

test("开关只说服务器说过的状态，不能开时写明原因", () => {
  const off = handoffOf({ ...link, ...sample.disabled, handoff_directions: [] });
  assert.deepEqual([off.can, off.on, off.revision, off.why], [true, false, 0, ""]);
  const on = handoffOf({ ...link, ...sample.enabled, can_handoff: true, handoff_directions: sample.directions.both });
  assert.deepEqual([on.on, on.revision, on.ways], [true, 1, ["web_to_qq", "qq_to_web"]]);
  const stuck = handoffOf({ ...link, can_handoff: false, handoff: true, handoff_revision: 3 });
  assert.equal(stuck.on, false);
  assert.match(stuck.why, /你本人的 QQ 号/);
  assert.match(handoffOf({ ...link, state: "pending", can_handoff: false, handoff: false, handoff_revision: 0 }).why, /先配对/);
});

test("只读或只写的连接，说明只讲得到的那个方向", () => {
  const { both, recall, capture } = sample.directions;
  assert.match(wayWords(both, "潮汐"), /就第二个，继续/);
  assert.match(wayWords(recall, "潮汐"), /带不回来/);
  assert.match(wayWords(capture, "潮汐"), /带不过去/);
  assert.equal(wayWords([], "潮汐"), "");
});

test("线索写明还剩多久，过期就不提", () => {
  const { expires_at } = sample.list[0];
  assert.equal(leftWords(expires_at, now), "还能接 1 小时 30 分钟");
  assert.equal(leftWords(expires_at, Date.parse("2026-12-20T11:59:30Z")), "还能接 1 分钟");
  assert.equal(leftWords(expires_at, Date.parse(expires_at)), "");
  assert.equal(leftWords("说不清的时间", now), "");
});

test("从 QQ 带回来的话题会写进输入框，本地的不用", () => {
  assert.equal(pickUp(sample.answer_detail), "接着 QQ 的摄影展构图，");
  assert.equal(pickUp(sample.detail), "");
  assert.equal(threadWords(sample.detail), "上次聊到摄影展选题");
  assert.equal(threadWords({ title: "选项" }), "上次列了几个选项，还没聊完");
  assert.deepEqual([placeOf("qq"), placeOf("webui")], ["QQ", "网页"]);
});

test("首页只起一个头：留言、没聊完的、上次的话、模型、第一句", () => {
  const last = { role: "user", content: "晚安", occurred_at: "2026-12-20T09:00:00Z" }, note = { id: "n" };
  assert.equal(leadOf({ note, threads: sample.list, last, model: true }, now).kind, "letter");
  assert.equal(leadOf({ threads: sample.list, last, model: true }, now).kind, "thread");
  assert.deepEqual(leadOf({ threads: sample.list, last, model: true }, Date.parse("2026-12-21T00:00:00Z")),
    { kind: "talk", text: "晚安", at: last.occurred_at, mine: true });
  assert.equal(leadOf({ threads: [], model: false }, now).kind, "model");
  assert.equal(leadOf({ threads: [], model: true }, now).kind, "first");
});

test("核对结果不替服务器多说", () => {
  assert.equal(checkWords(undefined), "");
  assert.equal(checkWords(sample.final_frame.evidence_check), "");
  assert.equal(checkWords(sample.supported), "TA 说的往事，和记录对得上。");
  assert.match(checkWords(sample.local_fallback), /保守的说法。$/);
  assert.match(checkWords(sample.failed_review), /没有成功/);
  assert.equal(checkWords({ ...sample.supported, checked_final: false }), "这次没有核对 TA 说的往事。");
});

test("依据以保存下来的为准，不用预看时找到的", () => {
  const receipt = { memories: [{ id: "m1", content: "周六去看摄影展", level: "daily" }] };
  const result = { memories: [{ id: "m2", content: "别的事" }], compiled_context: { sections: [{ id: "vivid_memories", refs: ["m2"] }] } };
  assert.deepEqual(recalledIn({ receipt, result }).map(m => m.id), ["m1"]);
  assert.deepEqual(recalledIn({ result }).map(m => m.id), ["m2"]);
  assert.deepEqual(recalledIn({}), []);
});

test("旧服务不认识的暗号设置不会送过去", () => {
  const [sign] = sample.manner_request.manner.signs;
  assert.deepEqual(signsFor([sign]), [sample.legacy_sign]);
  assert.deepEqual(signsFor([sign], ["exact", "direct", "contains"]), [sign]);
  assert.deepEqual(signsFor([{ ...sample.legacy_sign, match: "later" }], ["direct"]), [sample.legacy_sign]);
});

test("重新打开页面后，仍能看出哪句接着 QQ 说的", () => {
  const at = "2026-12-20T10:01:00Z", line = (id, role, content, more = {}) => ({ id, role, content, occurred_at: at, turn: "demo-web-0002", receipt: null, ...more });
  const [turn] = turnsOf([line("e1", "user", sample.resume_request.message), line("e2", "assistant", "行，就低机位。", { continuity: sample.final_frame.continuity })]);
  assert.equal(turn.continuity?.item_id, "demo-qq-item");
});
