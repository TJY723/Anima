import test from "node:test";
import assert from "node:assert/strict";
import { connectBody, needsKey, ofPreset, readyToTry, NO_MODEL } from "../src/lib/models.ts";
import { cardWords, mayBeCard } from "../src/lib/card.ts";
import { DAY, due, newsWords } from "../src/lib/updates.ts";

const cloud = { id: "a", name: "云端", kind: "openai_compatible", base_url: "https://a.invalid/v1", suggested_model: "m", key_url: "https://a.invalid", note: "" };

test("a service is tried only when it has what it needs", () => {
  assert.equal(readyToTry(NO_MODEL), false);
  const draft = ofPreset(cloud);
  assert.equal(readyToTry(draft), false);
  assert.equal(readyToTry({ ...draft, api_key: "  " }), false);
  assert.equal(readyToTry({ ...draft, api_key: "k" }), true);
  assert.equal(readyToTry(ofPreset({ ...cloud, kind: "ollama", base_url: "http://127.0.0.1:11434" })), true);
  assert.equal(needsKey({ ...draft, base_url: "https://127.0.0.1.evil.invalid" }), true);
});

test("changing the service never carries a key along", () => {
  assert.equal(ofPreset(cloud).api_key, "");
  const body = connectBody({ ...ofPreset(cloud), api_key: " k ", model: " m " }, true);
  assert.deepEqual(body, { name: "云端", kind: "openai_compatible", base_url: "https://a.invalid/v1", api_key: "k", model: "m", use: true });
});

test("a card says what comes and what stays", () => {
  const card = { name: "潮汐", about: "", greeting: "", creator: "", lore: 0, lore_left_out: 0, examples: false, prompt: false, scripts: false, picture: false };
  assert.deepEqual(cardWords(card), { comes: ["设定和性格"], stays: [] });
  const full = cardWords({ ...card, greeting: "在", picture: true, scripts: true, lore_left_out: 3 });
  assert.ok(full.comes.includes("开场白") && full.comes.includes("头像和立绘"));
  assert.equal(full.stays.length, 2);
  assert.ok(mayBeCard("A.PNG") && mayBeCard("a.json") && !mayBeCard("a.jsonl"));
});

test("news is looked up once a day, and only on request", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const s = { current: "1.3.0", watch: false, latest: null, newer: false, url: "", checked_at: null };
  assert.equal(due(s, now), false);
  assert.equal(due({ ...s, watch: true }, now), true);
  assert.equal(due({ ...s, watch: true, checked_at: new Date(now - DAY / 2).toISOString() }, now), false);
  assert.equal(due({ ...s, watch: true, checked_at: new Date(now - DAY).toISOString() }, now), true);
  assert.equal(newsWords({ ...s, newer: true, latest: "1.4.0" }), "有新版本 1.4.0");
});
