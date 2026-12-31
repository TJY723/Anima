import { test } from "node:test";
import assert from "node:assert/strict";
import * as life from "../src/lib/life.ts";

const options = {
  day: true, journal: false, care: true, share: false, care_paused: false, weekly: 5, quiet_from: 23, quiet_to: 7,
  topics: ["dates", "worries"], asks: [{ id: "x", text: "练琴了吗", days: [1], hour: 16 }], revision: 0,
};
const model = { key: "current", model: "tiny", provider_name: "local" };

test("sharing opt-out and version zero survive a round trip without server-only fields", () => {
  const state = { ...options, model, notice: "notice", stale: false, tries: 6, standing: { text: "hidden" } };
  assert.deepEqual(life.rulesOf(state), options);
  assert.deepEqual(life.lifeWrite(state, { share: true }), { ...options, share: true, model: model.key });
  assert.equal(state.share, false);
});

test("pausing or switching off cannot silently approve a new model", () => {
  const stale = { ...options, stale: true, model };
  assert.equal(life.lifeWrite(stale, { care_paused: true }).model, "");
  assert.equal(life.lifeWrite(stale, { day: false }).model, "");
  assert.equal(life.lifeWrite(stale, {}, true).model, model.key);
  assert.equal(life.lifeWrite({ ...stale, model: null }, { care: false }).model, "");
});

test("sharing depends on both switches and uses the same quota", () => {
  const share = { ...options, share: true };
  assert.equal(life.sharing(options), false);
  assert.equal(life.sharing(share), true);
  for (const change of [{ day: false }, { care: false }, { care_paused: true }]) {
    assert.equal(life.sharing({ ...share, ...change }), false);
    assert.doesNotMatch(life.sentWords({ ...share, ...change }), /分享兴趣/);
  }
  assert.match(life.sentWords(share), /分享兴趣.*想象/);
  assert.equal(life.costWords(share), life.costWords(options));
  assert.doesNotMatch(life.costWords({ ...share, care_paused: true }), /主动关心/);
});

test("asking about the current activity only offers a draft and preserves unsent text", () => {
  const prompt = life.askNow("修一只怀表");
  assert.match(prompt, /^你现在.*修一只怀表/);
  assert.equal(life.offerPrompt("", prompt), prompt);
  assert.equal(life.offerPrompt(" 已有的草稿\n", prompt), " 已有的草稿\n");
});

test("a delayed response cannot display an expired note", () => {
  const note = { visible_seconds: 20 };
  assert.equal(life.noteTime(note, 1_000, 2_000), 19_000);
  assert.equal(life.noteTime(note, 1_000, 21_001), 0);
  assert.equal(life.noteTime({ visible_seconds: NaN }, 0, 1), 0);
  assert.equal(life.noteTime({}, 0, 0), 60_000);
});
