import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { CallInput } from "../src/lib/call.ts";

function input(hear = async () => "听清了", seconds = 30) {
  const clips = [], sent = [], stops = [], phases = [], notes = [];
  let cuts = 0;
  const mic = new CallInput({
    seconds,
    hear: async clip => { clips.push(clip); return hear(clip); },
    send: text => sent.push(text),
    interrupt: () => ++cuts,
    phase: phase => phases.push(phase),
    issue: message => notes.push(message),
    fail: message => stops.push(message),
  });
  function feed(ms, level = 0, playing = false) {
    const frame = Float32Array.from({ length: 320 }, (_, i) => Math.sin(i * Math.PI / 16) * level);
    let activity = false;
    for (let i = 0; i < ms; i += 20) activity = mic.frame(frame, playing) || activity;
    return activity;
  }
  return { mic, feed, sent, clips, stops, phases, notes, cuts: () => cuts };
}

test("silence, a DC offset, background noise and a single click never open a turn", () => {
  const { mic, feed, clips, cuts } = input();
  assert.equal(feed(2000), false);
  assert.equal(feed(1000, .009), false);
  for (let i = 0; i < 50; i++) mic.frame(new Float32Array(320).fill(.04), false);
  feed(20, .8);
  feed(1200);
  assert.equal(cuts(), 0);
  assert.equal(clips.length, 0);
});

test("only an 800 ms pause ends a phrase, keeping its beginning and both short sentences", async () => {
  const { feed, clips, cuts, sent, phases } = input();
  feed(4000);
  assert.equal(feed(200, .12), true);
  feed(780);
  feed(200, .19);
  feed(780);
  assert.equal(cuts(), 1);
  assert.equal(clips.length, 0);
  feed(20);
  assert.equal(clips.length, 1);
  const reference = level => Float32Array.from({ length: 3200 }, (_, i) => Math.sin(i * Math.PI / 16) * level);
  const nonzero = samples => [...samples].filter(v => Math.abs(v) > .001);
  assert.deepEqual(nonzero(clips[0]), [...nonzero(reference(.12)), ...nonzero(reference(.19))]);
  await tick();
  assert.deepEqual(sent, ["听清了"]);
  assert.deepEqual(phases, ["speaking", "transcribing", "listening"]);
});

test("a weak output and 300 ms of delayed echo are ignored but a nearby voice barges in", async () => {
  const { feed, clips, cuts, sent } = input();
  assert.equal(feed(900, .05, true), false);
  assert.equal(feed(300, .05), false);
  feed(1000);
  assert.equal(cuts(), 0);
  assert.equal(clips.length, 0);
  feed(300, .05, true);
  feed(100, .24, true);
  assert.equal(cuts(), 0);
  feed(20, .24, true);
  assert.equal(cuts(), 1);
  feed(100, .17);
  feed(800);
  await tick();
  assert.deepEqual(sent, ["听清了"]);
  assert.ok(clips[0].length <= 16000 * .4, "the weak playback was not sent as pre-roll");
});

test("new input continues while transcription is pending, preserving order in a single turn", async () => {
  const one = Promise.withResolvers(), two = Promise.withResolvers();
  const { feed, clips, sent } = input(() => [one, two][clips.length - 1].promise);
  feed(200, .18); feed(800);
  feed(160, .25);
  one.resolve("前一句");
  await tick();
  assert.deepEqual(sent, [], "do not start speaking over the next sentence");
  feed(800);
  assert.equal(clips.length, 2);
  two.resolve("再补充一句");
  await tick();
  assert.deepEqual(sent, ["前一句，再补充一句"]);
  feed(2000);
  assert.equal(sent.length, 1);
});

test("a service duration limit cuts audio without losing or repeating samples", async () => {
  const { feed, clips, sent, cuts } = input(async () => "话", 1);
  feed(2300, .24); feed(800);
  await tick();
  assert.equal(cuts(), 1);
  assert.equal(clips.length, 3);
  assert.ok(clips.every(clip => clip.length <= 16000));
  assert.equal(clips.reduce((n, c) => n + c.filter(v => Math.abs(v) > .001).length, 0), 115 * 300);
  assert.deepEqual(sent, ["话，话，话"]);
});

test("hangup discards late words and any clips not yet uploaded", async () => {
  const pending = Promise.withResolvers();
  const { mic, feed, clips, sent, stops } = input(() => pending.promise);
  for (let i = 0; i < 2; ++i) { feed(280, .12); feed(800); }
  mic.stop();
  pending.resolve("迟到了");
  await tick();
  feed(140, .12); feed(1000);
  assert.equal(clips.length, 1);
  assert.deepEqual(sent, []);
  assert.deepEqual(stops, []);
});

test("silence from the recognizer is not sent, and service failure stops further uploads", async () => {
  const { feed, clips, sent, stops, notes } = input(async () => {
    if (clips.length === 1) return "  ";
    throw new Error("听写服务暂时不可用");
  });
  for (let i = 0; i < 3; ++i) { feed(260, .15); feed(900); await tick(); }
  assert.equal(clips.length, 2);
  assert.equal(notes.length, 1);
  assert.equal(stops.length, 1);
  assert.match(stops[0], /听写服务暂时不可用/);
  assert.deepEqual(sent, []);
});

test("overload stops capture instead of buffering personal audio indefinitely", async () => {
  const pending = Promise.withResolvers();
  const { feed, sent, clips, stops } = input(() => pending.promise);
  for (let i = 0; i < 7; ++i) { feed(260, .18); feed(800); }
  assert.equal(stops.length, 1);
  pending.resolve("已经挂断");
  await tick();
  assert.deepEqual(sent, []);
  assert.equal(clips.length, 1);
});

test("a missing continuation never sends the beginning of an incomplete thought", async () => {
  const pending = Promise.withResolvers();
  const { feed, clips, sent, stops } = input(() => clips.length === 1 ? pending.promise : Promise.resolve(""));
  for (let i = 0; i < 2; ++i) { feed(200, .19); feed(800); }
  pending.resolve("前一句话");
  await tick();
  assert.deepEqual(sent, []);
  assert.equal(stops.length, 1);
});

test("a 300 ms delayed playback tail after an interruption does not extend the phrase", async () => {
  const { feed, clips, sent } = input();
  feed(160, .25, true);
  feed(300, .05);
  feed(500);
  await tick();
  assert.deepEqual(sent, ["听清了"]);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].slice(160 * 16).some(v => Math.abs(v) > .001), false);
});
