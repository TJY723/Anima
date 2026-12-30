import { test } from "node:test";
import assert from "node:assert/strict";
import { botAccounts, botBase, botReceipt, botGroups } from "../src/lib/astrbot.ts";

test("配对只接受明确的回环地址、专用 Docker 服务或 HTTPS 根地址", () => {
  const good = ["https://anima.example.org", "http://127.0.0.1:8730", "http://[::1]:8730",
    "http://localhost:18730", "http://anima:8730"];
  for (const base of good) assert.equal(botBase("  " + base + "/ "), base);
  for (const bad of ["http://anima", "http://anima:8731", "http://localHost.org", "http://192.168.1.1",
    "http://127.1", "http://0x7f000001", "http://anima:8730//", "http://localhost:0",
    "https://one/two", "https://relay@my.host", "https://my.host?foo", "https://foo#bar",
    "https://my.host:", "https://foo\\bar", "https://foo\nbar", "https://%31.test", "https://"]) {
    assert.equal(botBase(bad), null, bad);
  }
});

test("本人优先，同名联系人和相同的跨平台编号不会合并", () => {
  const people = [
    { id: "friend", name: "小星", is_owner: false, accounts: [{ platform: "qq", id: "f", external_id: "03" }] },
    { id: "owner", name: "小星", is_owner: true, accounts: [
      { platform: "qq", id: "a", external_id: "003" }, { platform: "wechat", id: "b", external_id: "03" }] },
  ];
  assert.deepEqual(botAccounts(people, "qq").map(x => x.id), ["a", "f"]);
  assert.deepEqual(botAccounts(people, "wechat").map(x => x.id), ["b"]);
});

test("已配对不能冒充已读取，解绑和过期优先", () => {
  const row = { state: "pending", account_ids: ["a"], mode: "both" };
  assert.equal(botReceipt(row), "等待配对");
  row.state = "paired";
  assert.equal(botReceipt(row), "已配对，等待插件连接");
  row.last_used_at = "now";
  assert.equal(botReceipt(row), "已连接，等待私聊");
  row.last_recall_at = "now";
  assert.equal(botReceipt(row), "已读取，等待记录");
  row.last_capture_at = "now";
  assert.equal(botReceipt(row), "已读取并记录");
  row.account_ids = [];
  assert.equal(botReceipt(row), "账号已解绑");
  row.state = "expired";
  assert.equal(botReceipt(row), "配对已过期");
});

test("group numbers accept common separators and reject anything else", () => {
  assert.deepEqual(botGroups(" 555001，555002 555001\n555003 "), ["555001", "555002", "555003"]);
  assert.deepEqual(botGroups(""), []);
  for (const bad of ["读书群", "12", "555001a", Array.from({ length: 33 }, (_, i) => 10000 + i).join(" ")]) assert.equal(botGroups(bad), null);
});

test("the flame inside AstrBot is the one Anima draws", async () => {
  const { build } = await import("esbuild");
  const { readFile } = await import("node:fs/promises");
  const root = new URL("../", import.meta.url);
  const { outputFiles: [made] } = await build({ entryPoints: [new URL("src/lib/room.ts", root).pathname.replace(/^\/(\w:)/, "$1")],
    bundle: true, format: "esm", charset: "utf8", write: false, absWorkingDir: new URL(".", root).pathname.replace(/^\/(\w:)/, "$1") });
  const kept = await readFile(new URL("../adapters/astrbot/astrbot_plugin_anima/views/home/flame.js", root), "utf8");
  assert.equal(kept.replaceAll("\r\n", "\n"), made.text, "运行 npm run room 重新生成");
});

test("the page inside AstrBot never turns words into markup and keeps nothing", async () => {
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(new URL("../../adapters/astrbot/astrbot_plugin_anima/views/home/app.js", import.meta.url), "utf8");
  assert.deepEqual(page.match(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/g), ["innerHTML"]);  // The flame's own drawing.
  assert.doesNotMatch(page, /localStorage|sessionStorage|document\.cookie|\bfetch\(|https?:\/\/(?!…)/);
});
