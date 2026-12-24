import test from "node:test";
import assert from "node:assert/strict";
import { addWords, mannerLine, same, spokenLine, toggled } from "../src/lib/manner.ts";

test("several phrases are added at once, without doubles, conflicts or overflow", () => {
  assert.deepEqual(addWords(["行吧"], "慢慢来、行吧，我猜的\n  ", 12), { next: ["行吧", "慢慢来", "我猜的"], note: "" });
  assert.equal(addWords([], "OK", 12, ["ok"]).next.length, 0);
  assert.match(addWords([], "OK", 12, ["ok"]).note, /另一栏/);
  assert.match(addWords(["一"], "二", 1).note, /最多 1 句/);
  assert.match(addWords([], "长".repeat(25), 12).note, /24/);
});

test("a change is noticed and undone again", () => {
  const manner = { length: "auto", heat: "auto", self_name: "", emoji: "auto", actions: "auto", marks: [], phrases: [], phrase_rate: "some",
    avoid: [], plain: [], mend: "local", examples: [], in_group: "", prompt: "" };
  const a = { manner, address: "", style: "", tone: "auto", initiative: "auto" };
  const b = { ...a, manner: { ...manner, marks: toggled(manner.marks, "tilde") } };
  assert.equal(same(a, b), false);
  assert.equal(same(a, { ...b, manner: { ...b.manner, marks: toggled(b.manner.marks, "tilde") } }), true);
});

test("lines say only what is set", () => {
  assert.equal(mannerLine({ length: "auto", self_name: "", phrases: [], avoid: [] }), "");
  assert.equal(mannerLine({ length: "short", self_name: "小潮", phrases: ["慢慢来"], avoid: [] }), "话不多，一两句，自称「小潮」，常说「慢慢来」");
  assert.equal(spokenLine({ tidied: false, rewritten: false, left: [] }), "没有发现模型腔");
  assert.equal(spokenLine({ tidied: true, rewritten: true, left: ["破折号"] }), "说之前改过一次。还有：破折号");
});
