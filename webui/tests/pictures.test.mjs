import assert from "node:assert/strict";
import test from "node:test";
import { fitInside, imagesIn, ownWords } from "../src/lib/pictures.ts";
import { mergeTurns, pastOf, turnsOf } from "../src/lib/talk.ts";

const shot = { id: "pic_1", alt: "一只橘猫" };

test("the words behind a picture stay out of sight, but not the owner's own brackets", () => {
  assert.equal(ownWords("你看\n［图片：一只橘猫］\n［图片］", [shot]), "你看");
  assert.equal(ownWords("［图片：一只橘猫］", [shot]), "");
  assert.equal(ownWords("［图片：这是我自己写的］", []), "［图片：这是我自己写的］");
  assert.equal(ownWords(undefined, [shot]), "");
});

test("a picture keeps its place in the conversation", () => {
  const line = (id, role, content, pictures) => ({ id, role, content, pictures, turn: "t1", receipt: null, occurred_at: "2026-12-24T10:00:0" + id + "Z" });
  const turns = turnsOf([line("1", "user", "你看\n［图片：一只橘猫］", [shot]), line("2", "assistant", "真好", [{ id: "pic_2", alt: "窗边的雨" }])]);
  assert.deepEqual(turns[0].shots, [shot]);
  assert.deepEqual(pastOf(turns, true).map(l => l.content), ["你看\n［图片：一只橘猫］", "真好\n［你画的图：窗边的雨］"]);
  assert.equal(mergeTurns(turns, [{ ...turns[0], drawing: "busy" }])[0].drawing, "busy");
});

test("large pictures shrink, small ones stay", () => {
  assert.deepEqual(fitInside(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitInside(300, 200, 1600), { width: 300, height: 200 });
  assert.deepEqual(imagesIn([{ type: "text/plain" }, { type: "image/png" }]), [{ type: "image/png" }]);
});
