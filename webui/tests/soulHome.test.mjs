import { test } from "node:test";
import assert from "node:assert/strict";
import { moodLabel, profileParts, latestBook, bondPercent } from "../src/lib/soulHome.ts";

test("心境用日常词，保留复合、低落及自定心情，不把摩擦解释为愤怒", () => {
  assert.equal(moodLabel("愉悦"), "开心");
  for (const mood of ["低落", "委屈", "动容", "感慨", "心疼", "有点烦"]) assert.equal(moodLabel(mood), mood);
  assert.equal(moodLabel(""), "尚未判断");
  assert.equal(bondPercent(.816), 82);
  assert.equal(bondPercent(0), 0);
  assert.equal(bondPercent(NaN), null);
  assert.equal(bondPercent(1.4), null);
});

test("按实际模块展示，极简模式和关闭的模块不会暴露旧设定", () => {
  const hidden = profileParts({affect:false, memory:true});
  assert.deepEqual(hidden, {identity:false, voice:false, will:false, affect:false, simple:true});
  assert.equal(profileParts({will:true}).will, false);
  assert.equal(profileParts({values_self:true, will:true}).will, true);
  assert.equal(profileParts({affect:true}).simple, false);
  assert.equal(profileParts({persona_facets:true}).voice, true);
});

test("首页长篇入口只取成篇主题，忽略单条线索，日期不详时保留目录顺序", () => {
  const clue = {id:"0", count:1, end:"2026-09-01"};
  const a = {id:"1", count:2, end:""};
  const b = {id:"2", count:3, end:"2026-05-01"};
  const c = {id:"3", count:4, end:"2026-07-01"};
  assert.equal(latestBook([clue]), undefined);
  assert.equal(latestBook([clue,a,b,c]), c);
  assert.equal(latestBook([a, {...a,id:"4"}]), a);
  assert.equal(latestBook([b, c, {...b,end:"2026-06-30T23:00:00-06:00"}]).id, "2");
});
