import { test } from "node:test";
import assert from "node:assert/strict";
import { chineseVoices, clock, joined, pickVoice, silent, spokenParts, spokenWords, toWav, voiceName } from "../src/lib/speech.ts";

test("only what is really said is read out", () => {
  assert.equal(spokenWords("（把灯调暗）**回来啦**。*笑* 看[这里](https://a.b) 🌙"), "回来啦。 看这里");
  assert.equal(spokenWords("# 标题\n- 第一件\n```js\nlet a\n```\n后来 https://x.y/z"), "标题\n第一件\n后来");
  assert.equal(spokenWords("3 + 4 是 7，2026 年"), "3 + 4 是 7，2026 年");
  assert.deepEqual(spokenParts("（点头）🙂……"), []);
});

test("the first sentence goes ahead and nothing gets lost", () => {
  const text = "回来啦。" + "今天潮水很大，我把窗关上了。".repeat(30);
  const parts = spokenParts(text);
  assert.equal(parts[0], "回来啦。");
  assert.equal(parts.join(""), text);
  assert.ok(parts.every(p => p.length <= 160));
  const long = "一直走".repeat(400);
  assert.equal(spokenParts(long).join(""), long);
  assert.ok(spokenParts(long).every(p => p.length <= 320));
});

test("an online voice never speaks unless it was picked", () => {
  const v = (name, lang, localService) => ({ name, lang, localService, voiceURI: name });
  const online = v("Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", "zh-CN", false), local = v("Microsoft Huihui Desktop", "zh-CN", true);
  assert.equal(pickVoice([online], ""), undefined);
  assert.equal(pickVoice([online, v("Yating", "zh-TW", true), local], ""), local);
  assert.equal(pickVoice([online, local], online.voiceURI), online);
  assert.equal(pickVoice([local], "gone"), undefined);
  assert.equal(chineseVoices([v("Zira", "en-US", true)]).local.length, 0);
  assert.deepEqual([online, local].map(voiceName), ["Xiaoxiao", "Huihui"]);
});

test("a recording becomes plain sound", () => {
  const view = new DataView(toWav(new Float32Array([0, 1, -1, 2]), 16000));
  assert.equal(view.byteLength, 52);
  assert.equal(view.getUint32(24, true), 16000);
  assert.deepEqual([44, 46, 48, 50].map(at => view.getInt16(at, true)), [0, 32767, -32767, 32767]);
  assert.ok(silent(new Float32Array(10)) && !silent(new Float32Array([0, .2])));
  assert.deepEqual([joined("", "你好"), joined("今天", "好累"), joined("今天。", "好累")], ["你好", "今天，好累", "今天。好累"]);
  assert.equal(clock(65.4), "1:05");
});
