import { test } from "node:test";
import assert from "node:assert/strict";
import { dshGrant, dshReceipt, invitation, pendingInvite, phoneInvitation } from "../src/lib/dsh.ts";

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


test("onboarding counts live DSH workspaces separately and never proposes MCP for a DSH-only connection", async () => {
  const { dshSetup } = await import("../src/lib/dsh.ts");
  const first = { state: "paired", soul_id: "a", include_global: false, mode: "memory" };
  const other = { state: "paired", soul_id: "b", include_global: true, mode: "soul" };
  const inactive = [{ ...first, state: "pending" }, { ...other, state: "expired" }];
  const souls = [{ id: "a", share_global: true }, { id: "b", share_global: true }];
  assert.equal(dshSetup(inactive, souls).paired.length, 0);
  const dsh = dshSetup([first, other, ...inactive], souls, { soulId: "a" });
  assert.equal(dsh.paired.length, 2);
  assert.equal(dsh.paired[0].link, first);
  assert.equal(dsh.paired[0].notice, "");
  assert.match(dsh.paired[1].notice, /另一.*角色/);
  assert.equal(dsh.global, true);
  assert.equal(dshSetup([other], souls).paired[0].notice, "");
});

test("a new preference outside the DSH scope is called out without widening any permissions", async () => {
  const { dshSetup, dshScopeTip } = await import("../src/lib/dsh.ts");
  const role = { id: "a", share_global: true };
  const link = { state: "paired", soul_id: "a", include_global: false };
  const saved = { soulId: null };
  const result = dshSetup([link], [role], saved);
  assert.equal(result.global, false);
  assert.match(result.paired[0].notice, /关于我/);
  assert.equal(link.include_global, false);
  assert.match(dshScopeTip(saved, "a", false, true), /也能读取/);
  assert.equal(dshScopeTip(saved, "a", true, true), "");
  assert.match(dshScopeTip({ soulId: "b" }, "a", true, true), /另一.*角色/);
  const stale = dshSetup([{ ...link, include_global: true }], [{ ...role, share_global: false }], saved);
  assert.equal(stale.global, false);
  assert.match(stale.paired[0].notice, /权限/);
  assert.equal(dshSetup([{ ...link, include_global: true }], [role], saved).paired[0].notice, "");
});


test("an invitation, a request, a role hint and a returned note are different receipts", () => {
  const row = { state: "paired", last_recall_at: "now", last_recall_count: null };
  assert.equal(dshReceipt(row), "已请求记忆");
  row.last_recall_count = 0;
  assert.equal(dshReceipt(row), "本次未返回记忆");
  row.last_recall_count = 2;
  assert.equal(dshReceipt(row), "已返回 2 条记忆");
  row.last_capture_at = "later";
  assert.equal(dshReceipt(row), "已返回 2 条记忆 · 已写入");
});

test("DSH tab return retains only the original, still pending and unexpired code", () => {
  const grant = { id: "a", expires: 320 };
  const row = { token_id: "a", state: "pending" };
  assert.equal(pendingInvite(grant, [row], 319), grant);
  assert.equal(pendingInvite(grant, [row], 320), undefined);
  assert.equal(pendingInvite(undefined, [row], 1), undefined);
  for (const links of [[], [{...row, token_id:"b"}], [{...row, state:"expired"}], [{...row, state:"paired"}]]) {
    assert.equal(pendingInvite(grant, links, 1), undefined);
  }
});

test("a phone gets the certificate with its code, and no code at all while the door is closed", () => {
  const token = "adp_" + "s".repeat(32), certificate = "f".repeat(430);
  const door = { open: true, origin: "https://192.168.1.8:8740,https://100.70.1.2:8740", certificate };
  assert.equal(phoneInvitation(door, token), ["Anima2", door.origin, token, certificate].join("|"));
  for (const bad of [undefined, { ...door, open: false }, { ...door, origin: "" }, { ...door, certificate: "" }, { ...door, certificate: "f".repeat(43) },
    { ...door, origin: "http://192.168.1.8:8740" }, { ...door, origin: "https://example.org:8740" }])
    assert.equal(phoneInvitation(bad, token), null);
  assert.equal(phoneInvitation(door, "anm_" + "s".repeat(32)), null);
});
