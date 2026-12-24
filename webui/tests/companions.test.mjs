import { test } from "node:test";
import assert from "node:assert/strict";
import { isCompanion, travellerOf, whoGoes } from "../src/lib/companions.ts";
import { stateWords } from "../src/lib/connections.ts";

test("an app that borrows the memory is a place, not a companion", () => {
  assert.ok(isCompanion({ soul_type: "character", platform: "sillytavern" }));
  assert.ok(isCompanion({ soul_type: "assistant", platform: "manual" }));
  for (const platform of ["codex", "claude-code", "antigravity", "mcp"]) assert.ok(!isCompanion({ soul_type: "assistant", platform }));
});

test("connecting an app takes the companion you are with", () => {
  const chars = [{ id: "first" }, { id: "second" }];
  assert.equal(travellerOf({ id: "second", soul_type: "character" }, chars), "second");
  assert.equal(travellerOf({ id: "notes", soul_type: "assistant" }, chars), "first");
  assert.equal(travellerOf(undefined, []), "");
  const codex = { id: "codex", soul: null };
  assert.equal(whoGoes(codex, {}, "second"), "second");
  assert.equal(whoGoes({ ...codex, soul: { id: "first", name: "x" } }, {}, "second"), "first");
  // Memory without a companion stays possible, but only when it is asked for.
  assert.equal(whoGoes(codex, { codex: "" }, "second"), "");
  // Many people can talk through one bot, so it never speaks as a companion here.
  assert.equal(whoGoes({ id: "astrbot", soul: null }, {}, "second"), "");
});

test("a connection without a companion does not claim that one lives there", () => {
  assert.equal(stateWords({ state: "live", soul: { id: "a", name: "潮汐" } }), "潮汐住在这里");
  assert.ok(!stateWords({ state: "live", soul: null }).includes("TA"));
});
