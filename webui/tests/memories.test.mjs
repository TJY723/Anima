import test from "node:test";
import assert from "node:assert/strict";
import { NO_FILTER, addCues, cueIdeas, cueText, cuesOf, exported, filtersOn, isAlways, linesOf, placesFor, planSwap, readNotes, sift, spaceName } from "../src/lib/memories.ts";

const row = (id, content, more = {}) => ({ id, content, revision: 1, namespace_id: "a", realm: "reality", kind: "fact", epistemic: "user_stated", temporal: "timeless",
  importance: .5, activation: 1, pinned: 0, locked: 0, occurred_at: null, created_at: "2026-05-0" + id + "T10:00:00+00:00", current_version: 1, cues: "", ...more });

test("words that bring a memory back are kept apart from the one that is always there", () => {
  const m = { cues: cueText(["橘猫", "墨点"], true) };
  assert.deepEqual(cuesOf(m), ["橘猫", "墨点"]);
  assert.equal(isAlways(m), true);
  assert.equal(isAlways({ cues: "2*3" }), false);
  assert.deepEqual(cuesOf({}), []);
  assert.deepEqual(addCues(["猫"], "狗、猫，鸟 "), { next: ["猫", "狗", "鸟"], note: "" });
  assert.match(addCues([], "长".repeat(25)).note, /24/);
  assert.equal(addCues([], Array.from({ length: 20 }, (_, i) => "词" + i).join("、")).next.length, 11);
});

test("a sentence gives a few words to tie a memory to", () => {
  assert.deepEqual(cueIdeas("今天去宠物店了吗"), ["宠物店"]);
  assert.deepEqual(cueIdeas("我想你"), []);
});

test("search looks at text and cue words, and every word must be there", () => {
  const list = [row(1, "墨点走丢过", { cues: "橘猫" }), row(2, "喜欢橘猫和雨天"), row(3, "怕打雷", { epistemic: "ai_inferred" })];
  const ids = f => sift(list, { ...NO_FILTER, ...f }).map(m => m.id);
  assert.deepEqual(ids({ q: "橘猫" }), [2, 1]);
  assert.deepEqual(ids({ q: "橘猫 雨" }), [2]);
  assert.deepEqual(ids({ state: "cued" }), [1]);
  assert.deepEqual(ids({ state: "guess" }), [3]);
  assert.equal(filtersOn({ ...NO_FILTER, q: "x" }), 0);
  assert.equal(filtersOn({ ...NO_FILTER, state: "cued", sort: "date" }), 2);
});

test("a replacement is planned in full, and never leaves an empty memory", () => {
  const list = [row(1, "旧城的旧书店"), row(2, "旧"), row(3, "新")];
  assert.deepEqual(planSwap(list, "旧", "").map(s => [s.memory.id, s.next]), [[1, "城的书店"]]);
  assert.deepEqual(planSwap(list, "旧", "老").map(s => s.next), ["老城的老书店", "老"]);
  assert.deepEqual(planSwap(list, "", "x"), []);
});

test("facts and a companion's own story are offered different places", () => {
  const spaces = [["a", "character"], ["g", "global"], ["s", "character_self"], ["p", "project"], ["x", "session"]].map(([id, kind]) => ({ id, kind, title: id }));
  assert.deepEqual(placesFor([row(1, "x")], spaces).map(n => n.id), ["g", "p"]);
  assert.deepEqual(placesFor([row(1, "x", { realm: "character_self", namespace_id: "s" })], spaces).map(n => n.id), ["a", "p"]);
});

test("lines become memories of their own", () => {
  assert.deepEqual(linesOf("- 爱喝茶\n2. 怕冷\n\n怕冷"), ["爱喝茶", "怕冷"]);
});

test("what is taken along can be read by people and by programs", () => {
  const list = [row(1, "爱喝茶\n尤其是红茶", { cues: "茶\n*" }), row(2, "怕冷", { namespace_id: "b" })];
  const text = exported(list, "md", m => m.namespace_id === "a" ? "关于我" : "青藤", () => "事实");
  assert.match(text, /# 关于我\n\n- 爱喝茶\n {2}尤其是红茶/);
  assert.match(text, /说到 茶、每次都带着/);
  const [first] = JSON.parse(exported(list, "json", () => "关于我", k => k));
  assert.deepEqual([first.cues, first.always, first.content], [["茶"], true, "爱喝茶\n尤其是红茶"]);
});

test("a list, a Markdown file and our own export can all be taken in", () => {
  const texts = t => readNotes(t).map(w => w.content);
  assert.deepEqual(texts("# 标题\n\n- 爱喝茶\n* [x] 怕冷\n3. **猫**叫墨点\n爱喝茶\n---\n"), ["爱喝茶", "怕冷", "猫叫墨点"]);
  assert.deepEqual(texts("---\ntitle: x\n---\n第一句\r\n第二句"), ["第一句", "第二句"]);
  assert.deepEqual(texts("[不是数据"), ["[不是数据"]);
  const back = readNotes(exported([row(1, "爱喝茶", { cues: "茶\n*", occurred_at: "2026-01-02" })], "json", () => "x", k => k));
  assert.deepEqual(back, [{ content: "爱喝茶", kind: "fact", occurred_at: "2026-01-02", importance: .5, cues: "茶\n*" }]);
  assert.deepEqual(texts('[{"text":"一"},{"x":1},"二"]'), ["一", "二"]);
});

test("places have names people would use", () => {
  assert.equal(spaceName("global", "公用记忆"), "关于我");
  assert.equal(spaceName("character", "青藤 · 专属记忆"), "和青藤之间");
  assert.equal(spaceName("character_self", "青藤 · 自我记忆"), "青藤自己的设定");
  assert.equal(spaceName("project", "河岸录音"), "河岸录音");
});
