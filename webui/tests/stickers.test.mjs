import assert from "node:assert/strict";
import test from "node:test";
import { KINDS, silent, sizeFor, unread, usable } from "../src/lib/stickers.ts";
import { mergeTurns, turnsOf } from "../src/lib/talk.ts";

const one = (told_by, says) => ({ told_by, says });

test("a name off a file is only a guess, the owner's words are not", () => {
  const box = [one("", ""), one("name", "开心"), one("model", "笑到打滚"), one("owner", "累了")];
  assert.equal(unread(box).length, 2);
  assert.equal(silent(box).length, 1);
});

test("pictures shrink to a sticker and never grow", () => {
  assert.deepEqual(sizeFor(1920, 1080), { width: 480, height: 270 });
  assert.deepEqual(sizeFor(120, 90), { width: 120, height: 90 });
  assert.deepEqual(sizeFor(4000, 2), { width: 480, height: 1 });
});

test("only pictures a chat can show are taken", () => {
  assert.deepEqual(usable([{ type: "image/svg+xml" }, { type: "image/gif" }, { type: "video/mp4" }, { type: "image/png" }]).map(f => f.type), ["image/gif", "image/png"]);
  assert.deepEqual(usable(null), []);
});

test("every kind has one name", () => assert.equal(new Set(KINDS.map(([, name]) => name)).size, KINDS.length));

test("a sticker stays behind its answer when the page is read again", () => {
  const line = (id, role, content, sticker) => ({ id, role, content, sticker, turn: "t1", receipt: null, occurred_at: "2026-12-28T10:00:0" + id + "Z" });
  const [turn] = turnsOf([line("1", "user", "我考过了"), line("2", "assistant", "太好了", { id: "stk_1", says: "撒花" })]);
  assert.deepEqual(turn.sticker, { id: "stk_1", says: "撒花" });
  assert.deepEqual(mergeTurns([turn], [{ ...turn, sticker: undefined }])[0].sticker, { id: "stk_1", says: "撒花" });
});
