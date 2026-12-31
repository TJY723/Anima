import assert from "node:assert/strict";
import test from "node:test";
import { stageChoices, isSpeaking, viewerMessage, safeBackdrop } from "../src/lib/stage.ts";

function store() {
  const saved = new Map();
  return { saved, getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) };
}
test("a local photo overrides plain for this window only, removing it restores plain", () => {
  const storage = store(), stage = stageChoices(() => storage);
  stage.update("a", { scene: "plain" });
  stage.update("a", { photo: "blob:private-photo" });
  assert.equal(stage.get("a").photo, "blob:private-photo");
  assert.equal(stage.get("b").photo, undefined);
  assert.equal(stage.get("a").scene, "plain");
  assert.deepEqual([...storage.saved.values()], ["plain"]);
  const other = stageChoices(() => storage);
  assert.equal(other.get("a").photo, undefined);
  assert.equal(other.get("a").scene, "plain");
  stage.update("a", { photo: undefined });
  assert.equal(stage.get("a").scene, "plain");
  assert.equal(stage.get("a").photo, undefined);
});

test("replacing scenes revokes URLs, invalidates late pictures, and clears resources at lock", () => {
  const gone = [], stage = stageChoices(() => store(), url => gone.push(url));
  stage.update("b", { photo: "blob:one" });
  const old = stage.pending("b");
  stage.update("b", { scene: "rain" });
  assert.equal(old(), false);
  assert.equal(stage.get("b").photo, undefined);
  stage.update("b", { photo: "blob:two" });
  const before = stage.pending("b");
  stage.clear();
  assert.equal(before(), false);
  assert.deepEqual(gone, ["blob:one", "blob:two"]);
  assert.equal(stage.get("b").photo, undefined);
});

test("restricted storage still allows scene changes without affecting the other companion", () => {
  const stage = stageChoices(() => { throw new Error("denied"); });
  stage.update("first", { scene: "sunset" });
  assert.equal(stage.get("first").scene, "sunset");
  assert.notEqual(stage.get("other").scene, "sunset");
});

test("an in-progress voice drives only its own companion", () => {
  const playing = { key: "line", soul: "a", phase: "playing" };
  assert.equal(isSpeaking(playing, "a"), true);
  assert.equal(isSpeaking({ ...playing, phase: "loading" }, "a"), false);
  assert.equal(isSpeaking(playing, "b"), false);
  assert.equal(isSpeaking(null, "a"), false);
});

test("only the same-origin active child may deliver stage events", () => {
  const source = {}, origin = "https://example.invalid";
  const ok = { source, origin, data: { scope: "anima-stage", type: "exit" } };
  assert.equal(viewerMessage(ok, source, origin), "exit");
  for (const change of [{ origin: "null" }, { source: {} }, { data: null }, { data: { type: "exit" } },
                         { data: { scope: "anima-stage", type: "script" } }]) {
    assert.equal(viewerMessage({ ...ok, ...change }, source, origin), undefined);
  }
  assert.equal(viewerMessage({ ...ok, source: null }, null, origin), undefined);
});
test("background must be a limited raster image", () => {
  assert.equal(safeBackdrop({ size: 50, type: "image/webp" }), true);
  assert.equal(safeBackdrop({ size: 0, type: "image/png" }), false);
  assert.equal(safeBackdrop({ size: 100, type: "image/svg+xml" }), false);
  assert.equal(safeBackdrop({ size: 45 * 1024 * 1024, type: "image/jpeg" }), false);
});
