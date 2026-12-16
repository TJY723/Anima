import { test } from "node:test";
import assert from "node:assert/strict";
import { dshGrant, dshReceipt, invitation } from "../src/lib/dsh.ts";

test("DSH starts read-only with independent consent for new messages and global memory", () => {
  const s = { id: "role", share_global: true };
  assert.deepEqual(dshGrant(s), { soul_id: "role", mode: "memory", write: false,
    include_global: false, label: "我的工作区" });
  const extra = { mode: "soul", write: true, includeGlobal: true, label: " 学习 " };
  assert.equal(dshGrant(s, extra).label, "学习");
  assert.ok(dshGrant(s, extra).include_global);
  assert.ok(!dshGrant({ ...s, share_global: false }, extra).include_global);
});

test("the pairing field only accepts a single-use DSH code and the current trustworthy origin", () => {
  const token = "adp_" + "s".repeat(32);
  for (const origin of ["http://127.0.0.1:8730", "https://anima.example.org", "http://[::1]:8080"]) {
    assert.equal(invitation(origin, token), ["Anima1", origin, token].join("|"));
  }
  for (const bad of ["http://other", "http://anima:8730", "file://", "https://a/b", "https://x@host", "http://127.1:8730"])
    assert.equal(invitation(bad, token), null);
  for (const prefix of ["anm_", "adh_", "abp_"]) assert.equal(invitation("https://host", prefix + "s".repeat(32)), null);
});

test("pairing alone is not evidence of a successful recall or write", () => {
  const row = { state: "pending", can_write: true };
  assert.equal(dshReceipt(row), "等待配对");
  row.state = "paired";
  assert.equal(dshReceipt(row), "已配对，等待新对话");
  row.last_recall_at = "now";
  assert.equal(dshReceipt(row), "已请求记忆");
  row.last_capture_at = "now";
  assert.equal(dshReceipt(row), "已请求记忆并写入");
  row.state = "expired";
  assert.equal(dshReceipt(row), "连接码已过期");
});

test("a second workspace never inherits the completed stage of a previous invitation", async () => {
  const { dshStep } = await import("../src/lib/dsh.ts");
  const active = [{ token_id: "old", state: "paired" }];
  assert.equal(dshStep([], "", false, false), 0);
  assert.equal(dshStep(active, "", false, false), 3);
  assert.equal(dshStep(active, "", true, false), 1);
  assert.equal(dshStep(active, "other", false, true), 2);
  assert.equal(dshStep([...active, { token_id: "other", state: "expired" }], "other", false, false), 0);
  assert.equal(dshStep(active, "other", false, false), 0);
  assert.equal(dshStep([...active, { token_id: "other", state: "paired" }], "other", false, false), 3);
});
