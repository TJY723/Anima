import assert from "node:assert/strict";
import test from "node:test";
import { goOn, idsOf, joinLines, lastSaid, tableName } from "../src/lib/together.ts";

const line = (seq, turn, soul_id, text = "x") => ({ id: "l" + seq, seq, turn, soul_id, text, at: "", memories: [] });
const people = [{ id: "a", name: "潮汐" }, { id: "b", name: "薄雾" }];

test("a table is called after its guests until it has a name", () => {
  assert.equal(tableName({ name: "", members: people }), "潮汐、薄雾");
  assert.equal(tableName({ name: "海边", members: people }), "海边");
});

test("lines stand once and in order, however they arrived", () => {
  const got = joinLines([line(3, "t2", null), line(1, "t1", null)], [line(2, "t1", "a"), line(3, "t2", null, "new")]);
  assert.deepEqual(got.map(l => l.seq), [1, 2, 3]);
  assert.equal(got[2].text, "new");
});

test("only the newest words can be taken back into the field", () => {
  const lines = [line(1, "t1", null), line(2, "t1", "a"), line(3, "t2", "b")];
  assert.equal(lastSaid(lines), undefined, "they went on by themselves since");
  assert.equal(lastSaid(lines.slice(0, 2)).id, "l1");
  assert.deepEqual(idsOf(lines, "t1"), ["l1", "l2"]);
});

test("an empty field says what it will do", () => {
  assert.equal(goOn(false, []), "你们先聊");
  assert.equal(goOn(true, []), "你们接着聊");
  assert.equal(goOn(true, people), "让潮汐和薄雾说");
});
