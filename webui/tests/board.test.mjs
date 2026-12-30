import { test } from "node:test";
import assert from "node:assert/strict";
import { appRoute, appShort, appWords, modelWords, needsYou, searchWords, splitBoard } from "../src/lib/board.ts";
import { arcPoints } from "../src/lib/feelings.ts";
import { flameOf, moodHue } from "../src/lib/aura.ts";
import { presentState } from "../src/lib/present.ts";
import { askWhen } from "../src/lib/life.ts";
import { advised, mannerLine, ready } from "../src/lib/manner.ts";

const app = (id, state, more = {}) => ({ id, name: id, state, soul: null, read_at: null, wrote_at: null, last_at: null, note: "", ...more });
const model = (state, more = {}) => ({ state, provider: "", model: "", at: null, error: "", ...more });
const when = () => "14:02 ";

test("an app says only what was seen", () => {
  assert.equal(appWords(app("qq", "on", { last_at: "t", wrote_at: "t" }), when), "14:02 记下过话");
  assert.equal(appWords(app("qq", "on", { last_at: "t", read_at: "t" }), when), "14:02 用过");
  assert.equal(appWords(app("qq", "new"), when), "接好了，还没用过");
  assert.equal(appWords(app("qq", "fix", { note: "连接断开了" }), when), "连接断开了");
  const { shown, more, off } = splitBoard([app("a", "fix"), app("b", "on"), app("c", "on"), app("d", "off")], 2);
  assert.deepEqual([shown.length, more, off.length], [2, 1, 1]);
});

test("the home page says the same in fewer words, and leads to the row it speaks of", () => {
  assert.equal(appShort(app("qq", "on", { last_at: "t", wrote_at: "t" }), when), "14:02");
  assert.equal(appShort(app("qq", "fix", { note: "连接码过期了，重新生成一个就好" }), when), "要重新接");
  assert.equal(appShort(app("qq", "new"), when), "还没用过");
  assert.deepEqual([appRoute("wechat"), appRoute("token:我的 脚本")], ["#/vessels/wechat", "#/vessels/" + encodeURIComponent("token:我的 脚本")]);
});

test("advice for a model keeps what was written for it, and half a secret sign is not kept", () => {
  const now = { plain: ["dash"], words: ["赋能"], note: "别总说嗯" };
  const next = advised(now, { plain: ["service"], note: "少用比喻" });
  assert.deepEqual([next.plain, next.words, next.note], [["service"], ["赋能"], "别总说嗯\n少用比喻"]);
  assert.equal(advised(next, { plain: ["service"], note: "少用比喻" }).note, next.note);
  assert.deepEqual(ready([{ you: "月亮", ta: "抬头" }, { you: "", ta: " " }]), [{ you: "月亮", ta: "抬头" }]);
  assert.equal(ready([{ you: "月亮", ta: "" }]), null);
});

test("without an embedding model search still works and says how", () => {
  assert.match(searchWords({ ...model("missing"), done: 0, total: 4 }, when), /按字面找/);
  assert.equal(searchWords({ ...model("ok", { at: "t" }), done: 2, total: 4 }, when), "建好 2 / 4");
  assert.equal(modelWords(model("error", { error: "密钥不对" }), when), "密钥不对");
  assert.equal(needsYou({ paused: false, apps: [app("a", "fix"), app("b", "off")], models: { talk: model("missing"), search: model("missing") } }), 2);
});

const base = { enabled: true, locked: false, inferred: false, current: "", strength: .6, mood: "哭笑不得", reason: "闹钟又被按掉了", disposition: "calm",
  threads: [], timeline: [], last_at: "2026-12-25T01:00:00Z", topic: "", pending: null };
const felt = { id: "e", mood: "哭笑不得", why: "闹钟又被按掉了", tint: "bright", at: base.last_at };

test("a mood in its own words brings its own reason, colour and strength", () => {
  const f = { ...base, felt, trajectory: [{ mood: "得意", at: "2026-12-24T01:00:00Z", why: "你夸我了", tint: "warm" }] };
  assert.equal(presentState(f).lead, "闹钟又被按掉了");
  assert.equal(presentState(f).intensity, "感受清晰");
  assert.deepEqual([flameOf(f).hue, flameOf(f).aura.level], [36, .6]);
  assert.deepEqual(arcPoints(f).map(p => [p.mood, p.tint]), [["得意", "warm"], ["哭笑不得", "bright"]]);
  assert.equal(moodHue("愉悦", 216, "low"), 34, "a known word keeps its colour");
  assert.equal(presentState(base).intensity, "", "nothing felt, nothing claimed");
});

test("own words are read back as they were written", () => {
  assert.equal(askWhen({ days: [], hour: 20 }), "每天 20 点后");
  assert.equal(askWhen({ days: [0, 1, 2, 3, 4], hour: 9 }), "工作日 9 点后");
  assert.equal(askWhen({ days: [2, 5], hour: 9 }), "每周三、六 9 点后");
  assert.equal(mannerLine({ length: "short", length_own: "先一句结论", self_name: "", phrases: [], avoid: [] }), "先一句结论");
});
