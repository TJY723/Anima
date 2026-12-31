import { test } from "node:test";
import assert from "node:assert/strict";
import { clip, sample, pose, hitAt } from "../public/anima-stage/motion.js";

const action = Segments => clip({ Meta: { Duration: 2 }, Curves: [{ Target: "Parameter", Id: "Tilt", Segments }] });

test("motion sampling supports straight, cubic and stepped values and clamps time", () => {
  const line = action([0, 0, 0, 1, 4, 2, 1.5, 5, 3, 2, 0]);
  const track = line.tracks[0];
  assert.equal(sample(track, .25), 1);
  assert.equal(sample(track, 1.25), 4);
  assert.equal(sample(track, 1.75), 0);
  assert.equal(sample(track, 10), 0);
  const cubic = action([0, 0, 1, .4, .1, 1.6, .9, 2, 1]);
  assert.ok(Math.abs(sample(cubic.tracks[0], 1) - .5) < .002);
});

test("malformed, unbounded and unsupported optional motions are never executed", () => {
  for (const input of [[0, 0, 0], [0, 0, 1, 1], [0, 0, 0, -1, 1], [0, 0, 8, 1, 1], [0, NaN, 0, 1, 1]]) {
    assert.equal(action(input), undefined);
  }
  assert.equal(clip({ Meta: { Duration: 1000000 }, Curves: [] }), undefined);
  assert.equal(clip({}), undefined);
});

test("hit areas use mesh triangles, not every point of an overlapping rectangle", () => {
  const s = { ids: ["faceMesh"], vertexPositions: [[0, 0, 1, 0, 1, 1]], indices: [[0, 1, 2]], opacities: [1] };
  assert.equal(hitAt(s, [{ id: "faceMesh", name: "Head" }], .75, .1), "head");
  assert.equal(hitAt(s, [{ id: "faceMesh", name: "Head" }], .05, .75), undefined);
  s.opacities[0] = 0;
  assert.equal(hitAt(s, [{ id: "faceMesh", name: "Head" }], .75, .1), undefined);
});

test("lip sync closes synchronously, pause and reduced motion restore a stable pose", () => {
  const p = { ids: ["Lip", "ParamAngleX", "ParamEyeBallX", "ParamMouthForm", "ParamAngleZ"],
    values: new Float32Array(5), minimumValues: [0, -30, -1, -1, -30], maximumValues: [1, 30, 1, 1, 30],
    defaultValues: new Float32Array(5) };
  const paint = pose(p, { lips: ["Lip"], eyes: [] }, {});
  const view = { playing: true, x: .7, y: 0, tint: "bright", tap: { at: .9, key: "head" } };
  paint(1, view);
  assert.ok(p.values[0] > 0 && p.values[0] <= 1);
  assert.ok(p.values[2] > 0 && p.values[3] > 0 && p.values[4] !== 0);
  paint(1.01, { ...view, playing: false });
  assert.equal(p.values[0], 0);
  paint(1.1, { ...view, still: true });
  const paused = p.values.slice();
  paint(4, { ...view, still: true });
  assert.deepEqual(p.values, paused);
  assert.equal(paused[0], 0);
});
