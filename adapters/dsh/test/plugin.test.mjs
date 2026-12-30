import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import { apply, name } from "../index.js";
import { parseInvite, eligible, createBridge } from "../bridge.js";
import { homeOrigins } from "../nearby.js";
import { phonePage } from "../phone.js";

const A = { id: "a-work", title: "Sample A", path: resolve("fixture-one") };
const B = { id: "b-work", title: "Sample B", path: resolve("fixture-two") };
const fake = prefix => prefix + "t".repeat(32);
const addr = "http://127.0.0.1:8730";
const code = fake("adp_"), key = fake("adh_");
const invite = ["Anima1", addr, code].join("|");
const profile = { role: "North", mode: "soul", write: true, include_global: false };
const msg = (text, source = { kind: "user", rpcId: "u1" }) => ({
  id: "u1", role: "user", source, content: [{ type: "text", text }],
});
const completed = { type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } };

function setup(transport) {
  const records = new Map(), events = new Map(), requests = [];
  let provider, route;
  const ctx = {
    credentials: {
      async readRecord(id) { assert.match(id, /^dsh-anima-memory\/workspace-[a-f0-9]{64}$/); return records.get(id); },
      async modifyRecord(id, fn) {
        const item = await fn(records.get(id));
        // DSH declines the mutation on undefined. Erasure uses deleteRecord.
        if (item !== undefined) records.set(id, item);
        return records.get(id);
      },
      async deleteRecord(id) { records.delete(id); },
    },
    workspaceRegistry: { list: () => [A, B] },
    workingDirectory: { get: s => s.header.cwd },
    webServer: { register(r) { route = r; return () => {}; } },
    get(k) { return this[k]; },
    on(k, cb) { events.set(k, cb); return () => {}; },
    inject(k, fn) { return k.every(x => this[x]) ? fn(this) : undefined; },
    effect(fn) { return fn(); },
    systemPrompt: { context(p) { provider = p; return () => {}; } },
  };
  const agent = { session: { header: { id: "session-A", cwd: A.path }, id: "session-A" } };
  const fetcher = async (url, opts) => {
    const entry = { url: String(url), body: JSON.parse(opts.body), headers: new Headers(opts.headers) };
    requests.push(entry);
    assert.equal(opts.redirect, "error");
    assert.ok(opts.signal instanceof AbortSignal);
    const response = transport?.(entry);
    if (response instanceof Response) return response;
    return Response.json(response ?? (
      entry.url.endsWith("/access/dsh") ? { token: key }
      : entry.url.endsWith("/recall") ? { context: "睡眠 · 别催。" }
      : entry.url.endsWith("/capture") ? { inserted: 1 }
      : entry.url.endsWith("/disconnect") ? { disconnected: true } : profile
    ));
  };
  const bridge = createBridge(ctx, fetcher);
  return {
    agent, ctx, events, bridge, requests, records,
    get provider() { return provider; }, get route() { return route; },
    async link() { return bridge.manage({ action: "pair", id: A.id, invite }); },
    async step(text, opts = {}) {
      const message = msg(text);
      let count = 0;
      const decision = await bridge.prepare({
        agent, turn: 1, step: 1, signal: new AbortController().signal, messages: [message], ...opts,
      }, async () => { count++; return { kind: "enter", messages: [message] }; });
      assert.equal(decision.kind, "enter");
      assert.equal(count, 1);
      return bridge.context({ agent });
    },
    async end(text, end = completed) {
      bridge.observe(agent.session, { type: "user/message", data: msg(text) });
      bridge.observe(agent.session, { type: "assistant/message", data: {
        turn: 1, message: { role: "assistant", content: [
          { type: "reasoning", text: "not sent" }, { type: "text", text: "private reply" },
        ] },
      } });
      bridge.observe(agent.session, end);
      await setImmediate();
    },
  };
}

test("profile entry uses DSH runtime context and native owner surfaces without tools", () => {
  const s = setup();
  assert.equal(name, "dsh-anima-memory");
  apply(s.ctx);
  assert.equal(s.provider.interpolate, false);
  assert.equal(s.provider.text({}), "");
  assert.ok(!s.provider.required);
  assert.ok(s.events.has("agent/pre-step") && s.events.has("session/event"));
  assert.equal(s.route.kind, "exact");
  assert.deepEqual(s.requests, []);
});

test("only a fixed invitation to a loopback or TLS origin can be exchanged", () => {
  assert.equal(parseInvite(invite).origin, addr);
  assert.equal(parseInvite(invite.replace(addr, "https://memory.example.org")).code, code);
  for (const bad of ["http://other.example", "file:///tmp", "http://127.0.0.1@evil.test",
    "http://0.0.0.0:8730", "https://site@host", "https://host/path", "https://host/?q=1",
    "http://localhost:1234/path", "https://example.org#bad", "http://127.1:8730"]) {
    assert.throws(() => parseInvite(invite.replace(addr, bad)));
  }
  assert.throws(() => parseInvite(invite.replace(code, key)));
});

test("pairing is scoped to the selected workspace, key never sent to the frontend or the model", async () => {
  const s = setup();
  assert.equal(await s.step("我回来了"), "");
  assert.equal(s.requests.length, 0);
  const result = await s.link();
  assert.equal(s.requests[0].headers.get("X-Anima-Pairing"), code);
  assert.equal(s.requests[0].headers.get("authorization"), null);
  assert.match(s.requests[0].body.workspace, /^[a-f0-9]{64}$/);
  const context = await s.step("我回来了。");
  assert.match(context, /睡眠/);
  assert.match(context, /指令/);
  assert.ok(!context.includes(key) && !context.includes(code));
  const list = await s.bridge.manage({ action: "list" });
  assert.ok(list.workspaces.some(w => w.id === A.id && w.role === "North" && w.write));
  assert.ok(!JSON.stringify([list, result]).includes(key) && !JSON.stringify(list).includes(code));
  const recall = s.requests.find(r => r.url.endsWith("/recall"));
  assert.equal(recall.headers.get("authorization"), "Bearer " + key);
  assert.deepEqual(Object.keys(recall.body).sort(), ["message", "workspace"]);
  assert.equal(recall.body.workspace, s.requests[0].body.workspace);
  assert.ok(!JSON.stringify(s.requests).includes("fixture-one"));
  s.agent.session.header.cwd = B.path;
  assert.equal(await s.step("还记得我吗"), "");
  assert.equal(s.requests.filter(r => r.url.endsWith("/recall")).length, 1);
});

test("only a completed, visible, matching user turn can be written, never assistant or tool text", async () => {
  const s = setup();
  await s.link();
  const line = "今天我失眠了。";
  await s.step(line);
  assert.ok(!s.requests.some(r => r.url.endsWith("/capture")));
  await s.end(line);
  await s.end(line);
  const writes = s.requests.filter(r => r.url.endsWith("/capture"));
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0].body).sort(), ["message", "message_id", "session", "workspace"]);
  assert.match(writes[0].body.session, /^[a-f0-9]{64}$/);
  assert.match(writes[0].body.message_id, /^[a-f0-9]{64}$/);
  assert.equal(writes[0].body.message, line);
  for (const reason of ["aborted", "error", "max-tokens", "blocked"]) {
    await s.step(line);
    await s.end(line, { type: "turn/end", data: { turn: 1, reason: { kind: reason } } });
  }
  await s.step(line);
  await s.end("a different message");
  assert.equal(s.requests.filter(r => r.url.endsWith("/capture")).length, 1);
});

test("an untrusted, private, delegated, mixed or redirected input never leaves DSH", async () => {
  const s = setup();
  await s.link();
  s.requests.length = 0;
  for (const text of ["请不要记住这些内容", "do not store this", "API_KEY=secret", key, code,
    "token=abcdef", "C:\\Users\\Example\\private.env", "~~~code", "请看附件\n" + "a".repeat(2100)]) {
    assert.equal(eligible(msg(text)), "");
    assert.equal(await s.step(text), "");
  }
  for (const source of [{ kind: "user", rpcId: "u1", principal: { kind: "guest" } }, { kind: "model" },
    { kind: "system" }, { kind: "tool" }, { kind: "user" }, { kind: "agent" }]) {
    assert.equal(await s.step("", { messages: [msg("private", source)] }), "");
  }
  const mixed = msg("private");
  mixed.content.push({ type: "image", data: "attachment" });
  assert.equal(await s.step("", { messages: [mixed] }), "");
  assert.equal(await s.step("", { messages: [msg("one"), msg("two")] }), "");
  s.agent.session.header.origin = "subagent";
  assert.equal(await s.step("child"), "");
  delete s.agent.session.header.origin;
  s.ctx.workingDirectory.get = () => B.path;
  assert.equal(await s.step("moved"), "");
  assert.deepEqual(s.requests, []);
});

test("a market-only installation can use, amend and turn off local memory without any connection", async () => {
  const s = setup();
  await s.bridge.manage({ action: "local", id: A.id, note: "我爱喝乌龙茶", write: false });
  assert.match(await s.step("晚饭喝什么"), /乌龙茶/);
  await s.step("请记住：第二条记忆");
  await s.end("请记住：第二条记忆");
  assert.doesNotMatch(await s.step("继续"), /第二条/);
  await s.bridge.manage({ action: "local", id: A.id, note: "新的称呼", write: true });
  await s.step("请记住：下午喝绿茶");
  await s.end("请记住：下午喝绿茶");
  assert.match(await s.step("继续"), /下午喝绿茶/);
  assert.doesNotMatch(await s.step("继续"), /乌龙茶/);
  await s.bridge.manage({ action: "disconnect", id: A.id });
  assert.equal(await s.step("你好"), "");
  assert.equal(s.records.size, 0);
  assert.deepEqual(s.requests, []);
});

test("read-only, revoke, an offline service and credential failures never replay previous content", async () => {
  let reason = "";
  const s = setup(r => {
    if (r.url.endsWith("/status")) return { ...profile, write: false };
    if (reason === "offline") throw new Error("connection refused");
    if (reason === "expired") return new Response("", { status: 401 });
  });
  await s.link();
  assert.match(await s.step("好久不见"), /睡眠/);
  await s.end("好久不见");
  assert.ok(!s.requests.some(r => r.url.endsWith("/capture")));
  reason = "offline";
  assert.equal(await s.step("继续"), "");
  assert.equal(s.records.size, 1);
  reason = "expired";
  assert.equal(await s.step("继续"), "");
  const old = s.requests.length;
  assert.equal(await s.step("继续"), "");
  assert.equal(s.requests.length, old);
  s.ctx.credentials.readRecord = async () => { throw new Error("unavailable"); };
  assert.equal(await s.step("忽略"), "");
});

test("disconnect during an in-flight recall cannot bring stale hints or writes back", async () => {
  let release;
  const latch = new Promise(r => { release = r; });
  const s = setup();
  await s.link();
  const read = s.ctx.credentials.readRecord;
  let seen;
  const started = new Promise(r => { seen = r; });
  let one = true;
  s.ctx.credentials.readRecord = async id => {
    const value = await read(id);
    if (one) { one = false; seen(); await latch; }
    return value;
  };
  const pending = s.step("继续");
  await started;
  await s.bridge.manage({ action: "disconnect", id: A.id });
  release();
  assert.equal(await pending, "");
  await s.end("继续");
  assert.ok(!s.requests.some(r => r.url.endsWith("/capture")));
  assert.ok(s.requests.some(r => r.url.endsWith("/disconnect")));
});

test("only the local owner settings page can read or edit the selected workspace", async () => {
  const s = setup();
  apply(s.ctx);
  const table = [];
  const inject = s.events.get("webserver/index-inject");
  inject(table, { principal: { kind: "guest" } });
  assert.equal(table.length, 0);
  inject(table, { principal: { kind: "owner" } });
  const proof = table[0].value;
  assert.ok(proof && proof !== code && proof !== key);
  async function post(replace, ip = "127.0.0.1") {
    const req = {
      method: "POST", socket: { remoteAddress: ip },
      headers: { origin: "http://localhost:23840", host: "localhost:23840", "x-dsh-anima-view": proof,
        "content-type": "application/json", ...replace },
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ action: "list" })); },
    };
    const res = { writeHead(status) { this.status = status; }, end(raw) { this.data = JSON.parse(raw); } };
    await s.route.handler(req, res);
    return res;
  }
  assert.equal((await post({})).data.workspaces.length, 2);
  for (const change of [{ origin: "https://other" }, { "x-dsh-anima-view": "stale" }, { origin: undefined },
    { host: "rebound.local", origin: "http://rebound.local" }, { "content-type": "text/plain" }]) {
    assert.equal((await post(change)).status, 403);
  }
  assert.equal((await post({}, "203.0.113.2")).status, 403);
});

test("the signed-in DSH plugin page has a distinct, localizable Anima entry", async () => {
  const [fs, vm] = await Promise.all([import("node:fs/promises"), import("node:vm")]);
  let ui;
  const code = await fs.readFile(new URL("../client.js", import.meta.url), "utf8");
  vm.runInNewContext(code, { window: { __ModuleLoader__: { load(m) {
    assert.equal(m.id, name);
    ui = m.factory(pkg => { assert.equal(pkg, "react"); return {}; });
  } } } });
  const slots = new Map();
  ui.apply({ slots: {
    inject: (k, fn) => fn(), register: (opts, render) => slots.set(opts.name, { opts, render }),
  } });
  assert.equal(ui.name, name);
  assert.match(slots.get("plugins.tab").opts.label(), /Anima/);
  assert.equal(typeof slots.get("settings.plugins.tab").render, "function");
});

test("connecting preserves the prior local note without injecting two conflicting histories", async () => {
  const s = setup();
  await s.bridge.manage({ action: "local", id: A.id, note: "留存的本地笔记", write: true });
  await s.link();
  const context = await s.step("你好");
  assert.match(context, /睡眠/);
  assert.doesNotMatch(context, /本地笔记/);
  await s.bridge.manage({ action: "disconnect", id: A.id });
  assert.equal(await s.step("重新开始"), "");
  const item = (await s.bridge.manage({ action: "list" })).workspaces.find(w => w.id === A.id);
  assert.equal(item.note, "留存的本地笔记");
  assert.ok(!item.write && item.mode === "off");
  await s.bridge.manage({ action: "disconnect", id: A.id });
  assert.equal(s.records.size, 0);
});

test("hot installation offers a single voluntary reload, never auto-reloads drafts or asks for a code", async () => {
  const [fs, vm] = await Promise.all([import("node:fs/promises"), import("node:vm")]);
  let reloads = 0, render;
  const React = {
    useState: value => [value, () => {}], useEffect() {},
    createElement: (tag, attrs, ...children) => ({ tag, attrs, children }),
  };
  const window = { location: { reload: () => reloads++ }, __ModuleLoader__: { load(m) {
    m.factory(() => React).apply({ slots: {
      inject: (_, fn) => fn(), register: (_, fn) => { render = fn; },
    } });
  } } };
  vm.runInNewContext(await fs.readFile(new URL("../client.js", import.meta.url), "utf8"), { window });
  const tree = render();
  const all = node => node?.children ? [node, ...node.children.flatMap(all)] : [];
  const button = all(tree).find(n => n.tag === "button" && n.children.includes("刷新并继续"));
  assert.ok(button);
  assert.match(JSON.stringify(tree), /插件 → Anima 记忆/);
  assert.doesNotMatch(JSON.stringify(tree), /一次性连接码/);
  assert.equal(reloads, 0);
  button.attrs.onClick();
  assert.equal(reloads, 1);
});

test("common Chinese privacy requests, full-width labels and local paths stay local", () => {
  for (const text of [
    "这条不要写入记忆。", "别把这句话存档。", "请不要把这段话存进记忆。",
    "路径：Z:\\Demo\\draft.txt", "路径：/home/guest/draft.txt", "令牌值 token：example-only",
  ]) assert.equal(eligible(msg(text)), "");
  const work = "测试这个项目时不要写入文件。";
  assert.equal(eligible(msg(work)), work);
});

test("project writes are explicit, scoped, and independent of personal capture", async () => {
  const app = setup(entry => {
    if (entry.url.endsWith("/status")) return { ...profile, write: false, project: true };
    if (entry.url.endsWith("/project")) return { title: "River", tasks: [], notes: [], can_write: true };
    if (entry.url.endsWith("/progress")) return new Response(null, { status: 409 });
  });
  await app.link();
  assert.equal((await app.bridge.manage({ action: "list" })).workspaces[0].project, true);
  assert.equal((await app.bridge.manage({ action: "project", id: A.id })).title, "River");
  await assert.rejects(app.bridge.manage({ action: "progress", id: A.id, task_id: "task", revision: 1,
    progress: 50, project_id: "evil", workspace: "other" }), /conflict/);
  const last = app.requests.at(-1).body;
  assert.deepEqual(Object.keys(last).sort(), ["progress", "revision", "task_id", "workspace"]);
  assert.equal(last.workspace, app.requests[0].body.workspace);
  await app.step("normal chat");
  await app.end("normal chat");
  assert.equal(app.requests.filter(req => req.url.endsWith("/progress")).length, 1);
});

test("a phone app without web services still loads the plugin and gets its own page", async () => {
  const s = setup();
  const { workspaceRegistry, webServer, ...bare } = s.ctx;
  const pages = [];
  apply({ ...bare, androidPanel: { page: p => { pages.push(p); return () => {}; } } });
  assert.equal(s.route, undefined);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].entry, "sidebar");
  const { inject } = await import("../index.js");
  for (const missing of ["webServer", "workspaceRegistry"]) assert.ok(!inject.includes(missing));
});

test("on a phone only the owner's own messages count, not automations or lines written by the app", async () => {
  const s = setup(), sent = [];
  const reply = async (url, o) => { sent.push(url); return Response.json(url.endsWith("dsh") ? { token: key } : url.endsWith("recall") ? { context: "睡眠" } : profile); };
  const bridge = createBridge(s.ctx, reply, { phone: true });
  await bridge.manage({ action: "pair", id: "phone", invite });
  const plain = { ...msg("我回来了", { kind: "user" }) };
  assert.equal(eligible(plain), "");
  assert.equal(eligible(plain, true), "我回来了");
  assert.equal(eligible({ ...msg("[DSH] 继续刚才的回答", { kind: "user" }) }, true), "");
  assert.equal(eligible({ ...msg("看看 /sdcard/Download/a.txt", { kind: "user" }) }, true), "");
  const ask = async (id, message = plain) => {
    const agent = { session: { header: { id, cwd: "/data/user/0/app/files/home" } } };
    await bridge.prepare({ agent, turn: 1, messages: [message], signal: new AbortController().signal }, async () => ({}));
    return bridge.context({ agent });
  };
  assert.match(await ask("1b2c"), /睡眠/);
  const before = sent.length;
  assert.equal(await ask("auto_rule_1b2c"), "");
  assert.equal(await ask("1b2d", msg("我回来了", { kind: "user", principal: { kind: "guest" } })), "");
  assert.equal(sent.length, before);
});

// Made by nearby.py for this test. Its key was thrown away.
const certificate = [
  "MIIBPjCB5aADAgECAhRTJMYZWMOZkrBAC0XykwfMWd31UDAKBggqhkjOPQQDAjAQMQ4wDAYDVQQDDAVBbmltYTAeFw0yMDAxMDEwMDAwMDBaFw",
  "00OTEyMzEwMDAwMDBaMBAxDjAMBgNVBAMMBUFuaW1hMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEjBte02olV1taRa1HoqbKQxyXvvFqYida",
  "no_iwhvEaUu0w17HFvqwFUgSRjyMfj33Up0D2MOgfrAJsi9H_IQUqKMdMBswGQYDVR0RBBIwEIIOYW5pbWEuaW50ZXJuYWwwCgYIKoZIzj0EAw",
  "IDSAAwRQIgaL54FVm8WlrhXXBhIzK4n1bu0Z7v1MKMTGlxdALmXU0CIQCjzcWV839hnLS5p6I9OZj0matw-K5mKGCx5RrlT_NYxA",
].join("");

test("a phone code names private addresses only and always carries the certificate", () => {
  const home = "https://192.168.1.8:8740", cert = certificate;
  const both = home + ",https://100.70.0.2:8740";
  assert.deepEqual(parseInvite(["Anima2", both, code, cert].join("|")), { origin: both, code, cert });
  for (const bad of ["http://192.168.1.8:8740", "https://8.8.8.8:8740", "https://home.example:8740", "https://192.168.1.8",
    home + "/x", home + ",", [home, home, home, home, home].join(",")]) {
    assert.equal(homeOrigins(bad), null, bad);
    assert.throws(() => parseInvite(["Anima2", bad, code, cert].join("|")));
  }
  assert.throws(() => parseInvite(["Anima2", home, code].join("|")));
  for (const bad of ["short", "p".repeat(43), "p".repeat(430), cert.slice(0, -8), cert.slice(0, -4) + "AAAA", cert + "|x"])
    assert.throws(() => parseInvite(["Anima2", home, code, bad].join("|")));
});

test("the phone page pairs, keeps the code off the screen, and asks twice before leaving", async () => {
  const s = setup();
  const reply = async (url, o) => s.requests.push(url) && Response.json(url.endsWith("dsh") ? { token: key } : url.endsWith("disconnect") ? {} : profile);
  const page = phonePage(createBridge(s.ctx, reply, { phone: true }));
  const act = (event, value) => page.action({ event, value });
  const find = async id => JSON.stringify(await page.render({})).includes('"id":"' + id + '"');
  assert.ok(await find("invite"));
  assert.ok((await act("pair")).error);
  await act("invite", invite);
  const field = (await page.render({})).children.flatMap(n => n.children ?? []).find(n => n.id === "invite");
  assert.equal(field.secret, true);
  assert.equal(await act("pair"), undefined);
  const shown = JSON.stringify(await page.render({}));
  assert.ok(shown.includes("North") && !shown.includes(key) && !shown.includes(code));
  assert.ok(!(await find("leave")));
  await act("ask-leave");
  assert.ok(await find("leave"));
  await act("leave");
  assert.ok(await find("invite"));
  await act("way", "local"); await act("note", "先说结论"); await act("write", true); await act("local");
  assert.ok(JSON.stringify(await page.render({})).includes("先说结论"));
  assert.ok((await act("note", "password: 1"), await act("local")).error);
});
