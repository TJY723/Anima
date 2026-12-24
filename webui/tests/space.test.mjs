import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPrefs, otherTheme, readPrefs, savePrefs } from "../src/lib/prefs.ts";
import { cropPortrait, cropSquare, lookOf, toneOf } from "../src/lib/look.ts";
import { KINDS, startingPersona } from "../src/lib/newcomer.ts";
import { aboutGroups } from "../src/lib/about.ts";

const box = (start = {}) => {
  const kept = new Map(Object.entries(start));
  return () => ({ getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
};
const blocked = () => { throw new Error("storage is off"); };

test("an older theme choice still counts and unknown values fall back", () => {
  assert.deepEqual(readPrefs(box()), { theme: "light", space: "companion", text: "standard" });
  assert.equal(readPrefs(box({ "anima.theme": "dark" })).theme, "dark");
  assert.equal(readPrefs(box({ "anima.theme": "warm", "anima.theme.day": "warm" })).theme, "light");
  assert.deepEqual(readPrefs(box({ "anima.theme": "neon", "anima.space": "x", "anima.text": "9" })),
    { theme: "light", space: "companion", text: "standard" });
  assert.deepEqual(readPrefs(blocked), { theme: "light", space: "companion", text: "standard" });
  assert.doesNotThrow(() => savePrefs(blocked, { theme: "dark" }));
});

test("day and night take turns", () => {
  const store = box();
  savePrefs(store, { theme: otherTheme(readPrefs(store).theme) });
  assert.equal(readPrefs(store).theme, "dark");
  savePrefs(store, { theme: otherTheme(readPrefs(store).theme) });
  assert.equal(readPrefs(store).theme, "light");
});

test("the day leaves no trace of the night", () => {
  const on = new Set(["dark"]);
  const html = { dataset: {}, classList: { toggle: (k, v) => v ? on.add(k) : on.delete(k) } };
  applyPrefs({ theme: "light", text: "large" }, html);
  assert.deepEqual([...on], []);
  assert.equal(html.dataset.text, "large");
});

test("a companion without choices looks as it always did", () => {
  const own = toneOf("潮汐");
  assert.deepEqual(lookOf({ name: "潮汐" }), { tone: own, scene: own, avatar: null });
  assert.deepEqual(lookOf({ name: "潮汐", appearance: { tone: null, scene: null, avatar: null } }), { tone: own, scene: own, avatar: null });
});

test("a scene brings its colour until a colour is chosen", () => {
  assert.equal(lookOf({ name: "潮汐", appearance: { scene: "clay" } }).tone, "clay");
  assert.deepEqual(lookOf({ name: "潮汐", appearance: { scene: "clay", tone: "fern" } }), { tone: "fern", scene: "clay", avatar: null });
});

test("pictures are cut from the middle", () => {
  assert.deepEqual(cropSquare(400, 300), { x: 50, y: 0, side: 300 });
  assert.deepEqual(cropSquare(301, 900), { x: 0, y: 300, side: 301 });
});

test("a portrait keeps the head and never leaves the picture", () => {
  assert.deepEqual(cropPortrait(900, 1200), { x: 0, y: 0, width: 900, height: 1200 });
  assert.deepEqual(cropPortrait(1600, 900), { x: 463, y: 0, width: 675, height: 900 });
  assert.deepEqual(cropPortrait(600, 1800), { x: 0, y: 200, width: 600, height: 800 });
  assert.equal(cropPortrait(0, 0).width, 0);
});

test("four starting cards, and own words win over a template", () => {
  assert.equal(KINDS.length, 4);
  const temper = KINDS[0].tempers[0];
  const persona = startingPersona(temper, { personality: "有点毒舌", background: "  " });
  assert.equal(persona.personality, "有点毒舌");
  assert.equal(persona.speaking_style, temper.speaking_style);
  assert.ok(!("background" in persona) && !("label" in persona));
  assert.deepEqual(startingPersona(undefined, { description: "" }), {});
});

test("the card shows every entry once, pinned ones first", () => {
  const items = [{ id: 1, kind: "fact" }, { id: 2, kind: "fact", pinned: 1 }, { id: 3, kind: "preference" }, { id: 4, kind: "plan" }];
  const groups = aboutGroups(items);
  assert.deepEqual(groups.map(g => g.items.map(m => m.id)), [[2, 1], [3], [4]]);
  assert.deepEqual(aboutGroups([]), []);
});
