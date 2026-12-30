import assert from "node:assert/strict";
import test from "node:test";
import { cityWords, dayWords, degrees, nowWords } from "../src/lib/outside.ts";

const look = (extra = {}) => ({ name: "北京", now: { word: "晴", look: "clear", temp: -4 }, text: "晴，零下 6 度到 3 度", min: -6, max: 3, wet: false, away: false, clock: "00:56", ...extra });

test("the weather reads like a sentence, without a minus sign", () => {
  assert.equal(nowWords(look()), "晴，零下 4 度");
  assert.equal(dayWords(look()), "今天晴，零下 6 度到 3 度");
  assert.equal(dayWords(look({ away: true })), "那边 00:56，全天晴，零下 6 度到 3 度");
  assert.equal(nowWords(look({ now: { word: "", look: "", temp: 0 } })), "0 度");
  assert.equal(degrees(12), "12 度");
});

test("a city without a region is only its name", () => {
  assert.equal(cityWords({ name: "北京", region: "", lat: 0, lon: 0 }), "北京");
  assert.equal(cityWords({ name: "长沙", region: "湖南", lat: 0, lon: 0 }), "长沙，湖南");
});
