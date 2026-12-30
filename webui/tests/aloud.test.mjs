import assert from "node:assert/strict";
import test from "node:test";
import { hurdle, OFTEN, reader } from "../src/lib/aloud.ts";

const page = (more = {}) => ({ often: "asked", source: "own", revision: 0, bot: false, trouble: "", said_at: null, where: "ready",
  own: { can: true, engine: "device", name: "Yaoyao", note: "" }, ...more });

test("nothing stands in the way of an ordinary setup", () => {
  assert.equal(hurdle(page()), "");
  assert.equal(hurdle(page({ where: "new" })), "");
  assert.match(reader(page()), /Yaoyao.*不花钱/);
  assert.equal(OFTEN.length, 4);
});

test("the most basic hurdle is named first", () => {
  const mute = { can: false, engine: "off", name: "", note: "TA 的声音选的是「不出声」" };
  assert.match(hurdle(page({ where: "none", own: mute })), /还没有连到 QQ/);
  assert.match(hurdle(page({ where: "old" })), /旧的/);
  assert.match(hurdle(page({ where: "capture" })), /只记录/);
  assert.match(hurdle(page({ where: "host" })), /文本转语音/);
  assert.match(hurdle(page({ own: mute })), /不出声.*发不了/);
  assert.equal(hurdle(page({ own: mute, often: "off" })), "");
});

test("a voice of the bot needs one over there, not here", () => {
  const mute = { can: false, engine: "device", name: "", note: "没有" };
  assert.equal(hurdle(page({ source: "bot", bot: true, own: mute })), "");
  assert.match(hurdle(page({ source: "bot" })), /服务提供商/);
  assert.match(reader(page({ source: "bot" })), /AstrBot/);
  assert.match(reader(page({ own: { can: true, engine: "cloud", name: "某服务（某模型）", note: "" } })), /发给某服务（某模型）.*费用/);
});
