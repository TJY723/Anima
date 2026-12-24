import { test } from "node:test";
import assert from "node:assert/strict";
import { circleGroups, keptWords, knownFor } from "../src/lib/circle.ts";
import { deliveryWords, stateWords } from "../src/lib/connections.ts";

const who = (name, weight, more = {}) => ({ id: name, name, weight, chosen: false, intro: "", days: 0, last_at: null, notes: 0, latest: "", ...more });

test("people stand under how close they are, without empty headings", () => {
  const people = [who("小林", "dear", { intro: "大学同学" }), who("阿乔", "nod", { latest: "养了一只猫" })];
  assert.deepEqual(circleGroups(people).map(g => [g.label, g.people.length]), [["重要的人", 1], ["点头之交", 1]]);
  assert.deepEqual(circleGroups(people, "猫").map(g => g.people[0].name), ["阿乔"]);
  assert.deepEqual(circleGroups(people, "没有"), []);
});

test("how long somebody is known counts calendar days", () => {
  const now = new Date(2026, 11, 24, 0, 30);
  assert.equal(knownFor({ days: 0, last_at: null }, now), "还没有私下说过话");
  assert.equal(knownFor({ days: 3, last_at: new Date(2026, 11, 23, 23, 50).toISOString() }, now), "聊过 3 天，昨天还说过话");
  assert.equal(keptWords(0), "这次没有值得记的");
});

test("a card never claims more than what was seen", () => {
  const card = { key: "qq", state: "quiet", soul: { id: "a", name: "潮汐" }, count: 1, last_read_at: null, last_write_at: null, delivery: null };
  assert.equal(stateWords(card), "已配对，还没有动静");
  assert.equal(stateWords({ ...card, state: "live" }), "潮汐住在这里");
  assert.match(deliveryWords({ token_id: "t", soul: "潮汐", on: true, hint: "busy" }), /先不送/);
  assert.match(deliveryWords({ token_id: "t", soul: "潮汐", on: true, hint: "home" }), /还差一步/);
});
