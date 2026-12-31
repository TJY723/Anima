import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConnection, serviceKind } from "../src/lib/serviceConnection.ts";

const local = {
  owner_id: "demo-owner", global_namespace_id: "ns_123456789ABC", data_dir: "local-sample",
  preview_mode: false, remote_mode: false,
};
const check = (signal = new AbortController().signal) => checkConnection(local, signal);

test("the server identifies the library even when accessed through a loopback tunnel", () => {
  assert.equal(serviceKind(local), "本机库");
  assert.equal(serviceKind({ ...local, remote_mode: true }), "服务器库");
  assert.equal(serviceKind({ ...local, preview_mode: true }), "独立试用库");
});

test("an access check uses only the active origin and verifies the loaded owner and library", async t => {
  const requests = [];
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(url);
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal, controller.signal);
    assert.equal(options.body, undefined);
    return Response.json(url === "/api/access/check" ? { authorized: true } : local);
  });
  assert.equal(await check(controller.signal), "ok");
  assert.deepEqual(requests, ["/api/access/check", "/api/overview"]);
});

test("an independent copy is never treated as the previous location, even with matching IDs", async t => {
  let other;
  t.mock.method(globalThis, "fetch", async url => Response.json(url === "/api/access/check" ? { authorized: true } : other));
  for (const field of Object.keys(local)) {
    other = { ...local, [field]: typeof local[field] === "boolean" ? !local[field] : "different" };
    assert.equal(await check(), "changed", field);
  }
  other = {};
  assert.equal(await check(), "invalid");
});

test("a public health response cannot stand in for an authorized identity", async t => {
  let reply;
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "/api/access/check");
    return reply;
  });
  for (const invalid of [{ status: "ok" }, { authorized: "true" }, { authorized: false }, null]) {
    reply = Response.json(invalid);
    assert.equal(await check(), "invalid");
  }
  reply = new Response("gateway unavailable", { status: 502 });
  assert.equal(await check(), "offline");
  reply = new Response("expired", { status: 401 });
  assert.equal(await check(), "expired");
  reply = new Response("forbidden", { status: 403 });
  assert.equal(await check(), "denied");
});

test("network failure, expiration during the second read, and cancellation never return success", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("offline"); });
  assert.equal(await check(), "offline");
  mock.mock.mockImplementation(async url => url === "/api/access/check"
    ? Response.json({ authorized: true }) : new Response(null, { status: 401 }));
  assert.equal(await check(), "expired");
  const abort = new AbortController();
  mock.mock.mockImplementation(async () => {
    abort.abort();
    return Response.json({ authorized: true });
  });
  assert.equal(await check(abort.signal), "cancelled");
});
