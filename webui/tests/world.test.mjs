import test from "node:test";
import assert from "node:assert/strict";
import { PLANET, residents, sceneTitle, stand } from "../src/lib/world.ts";

test("everyone stands on the planet and inside the stage", () => {
  for (let count = 1; count <= 8; count++) {
    const spots = Array.from({ length: count }, (_, i) => stand(i, count));
    for (const { x, y } of spots) {
      assert.ok(x >= 9 && x <= 91 && y >= PLANET.top && y < 80);
      const on = ((x - PLANET.cx) / PLANET.rx) ** 2 + ((y - PLANET.top - PLANET.ry) / PLANET.ry) ** 2;
      assert.ok(Math.abs(on - 1) < 1e-9);
    }
    assert.ok(spots.every((s, i) => !i || s.x - spots[i - 1].x > 9));
  }
});

test("residents come first and nobody looks absent before the first choice", () => {
  const people = ["a", "b", "c"].map(id => ({ id, name: id, memories: 0, views: [] }));
  const world = members => ({ people, settings: { members } });
  assert.deepEqual(residents(world(["c", "b"])).map(p => [p.id, p.home]), [["b", true], ["c", true], ["a", false]]);
  assert.ok(residents(world([])).every(p => p.home));
});

test("an untitled conversation still has a readable name", () => {
  assert.equal(sceneTitle({ title: "灯塔", topic: "海", preview: "x" }), "灯塔");
  assert.equal(sceneTitle({ title: "", topic: "", preview: "今天的风很轻" }), "今天的风很轻");
  assert.equal(sceneTitle({ title: "", topic: "", preview: null }), "一次闲聊");
});
