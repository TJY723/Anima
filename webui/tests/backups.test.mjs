import assert from "node:assert/strict";
import test from "node:test";
import { copyWords, keepOf, lastWords, sizeWords, troubleWords } from "../src/lib/backups.ts";

const page = (extra = {}) => ({ on: true, keep: 7, weeks: 4, folder: "", home: "", items: [], total: 0, last: null, error: "", broken: false, aside: "", busy: false, elsewhere: true, drives: [], ...extra });
const copy = (extra = {}) => ({ name: "a.zip", at: "2026-12-30T09:00:00+08:00", size: 1_900_000, memories: 61, mine: true, aside: false, ...extra });
const when = () => "昨天";

test("a copy says how much is in it and where it had to go", () => {
  assert.equal(copyWords(copy()), "61 条记忆 · 1.8 MB");
  assert.equal(copyWords(copy({ aside: true })), "61 条记忆 · 1.8 MB · 在这台电脑上");
  assert.equal(copyWords(copy({ memories: null, mine: false })), "重装前或别的电脑存的 · 1.8 MB");
  assert.deepEqual([10, 5000, 3 * 1024 ** 3].map(sizeWords), ["1 KB", "5 KB", "3.0 GB"]);
});

test("the sentence under the switch never promises a copy that is not there", () => {
  assert.match(lastWords(page(), when), /还没有存过/);
  assert.equal(lastWords(page({ last: "x" }), when), "上次存好是昨天，已经检查过能打开。");
  assert.equal(lastWords(page({ on: false }), when), "已关掉。");
  assert.match(lastWords(page({ on: false, items: [copy()] }), when), /还在下面/);
});

test("trouble says what to do", () => {
  assert.equal(troubleWords({ kind: "failed", text: "磁盘空间不够", last: null }, when), "自动备份没存成：磁盘空间不够");
  assert.match(troubleWords({ kind: "broken", text: "", last: "x" }, when), /换回昨天的自动备份/);
  assert.match(troubleWords({ kind: "broken", text: "", last: null }, when), /还没有能换回的备份/);
});

test("only a number of days the server takes can be saved", () => {
  assert.deepEqual(["1", " 21 ", "60", "0", "61", "", "7.5", "三"].map(keepOf), [1, 21, 60, undefined, undefined, undefined, undefined, undefined]);
});
