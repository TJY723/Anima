import { test } from "node:test";
import assert from "node:assert/strict";
import { launchLink } from "../src/access.ts";
import { startupChoice } from "../src/lib/general.ts";

test("the tray can only request home or General, never an external destination", () => {
  const ticket = "z".repeat(43);
  const link = "#unlock=" + ticket;
  assert.deepEqual(launchLink(link), { ticket, route: "" });
  assert.deepEqual(launchLink(link + "&view=general"), { ticket, route: "#/general" });
  for (const extra of ["&view=https://example.com", "&view=general&view=other", "?token=x", "%00", "&view=settings"])
    assert.equal(launchLink(link + extra), null);
  assert.equal(launchLink("#unlock=short&view=general"), null);
});

test("login is opt-in and defaults to quiet on enable", () => {
  assert.deepEqual(startupChoice("off"), { enabled: false, quiet: true, needsRepair: false });
  assert.deepEqual(startupChoice("quiet"), { enabled: true, quiet: true, needsRepair: false });
  assert.deepEqual(startupChoice("window"), { enabled: true, quiet: false, needsRepair: false });
  assert.deepEqual(startupChoice("old_quiet"), { enabled: true, quiet: true, needsRepair: true });
  assert.deepEqual(startupChoice("old_window"), { enabled: true, quiet: false, needsRepair: true });
  for (const mode of ["foreign", "unavailable", "unsupported", "unexpected", null])
    assert.equal(startupChoice(mode), null);
});
