/** Owner-only settings served by the existing DSH web service. No new listener. */
import { randomBytes } from "node:crypto";
import { createBridge, name } from "./bridge.js";
import { phonePage } from "./phone.js";

export { name };
// Only what every DSH has. Phone apps offer no web server and refuse a plugin that asks for one here.
export const inject = ["credentials", "systemPrompt"];
const errors = new Set(["invite", "workspace", "note", "busy", "connected", "revoked", "denied", "invalid", "conflict", "address", "stranger"]);

function trusted(req, proof) {
  const { host, origin } = req.headers;
  const ip = req.socket.remoteAddress;
  return req.method === "POST" && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip) &&
    /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host) &&
    origin === (req.socket.encrypted ? "https://" : "http://") + host &&
    // Gateways that show this page on a paired phone pass on "x-dsh-" headers only.
    (req.headers["x-dsh-anima-view"] ?? req.headers["x-anima-view"]) === proof && /^application\/json(?:;|$)/i.test(req.headers["content-type"] || "");
}

function listen(ctx, bridge) {
  ctx.effect(() => bridge.dispose);
  ctx.systemPrompt.context({
    name: name + ":workspace", order: 205, interpolate: false, text: bridge.context,
  });
  ctx.on("agent/pre-step", bridge.prepare);
  ctx.on("session/event", bridge.observe);
}

function web(ctx) {
  const bridge = createBridge(ctx);
  const proof = randomBytes(24).toString("base64url");
  listen(ctx, bridge);
  ctx.on("webserver/index-inject", (table, peer) => {
    if (peer?.principal?.kind === "owner") table.push({ kind: "global", name: "__ANIMA_DSH_VIEW__", value: proof });
  });
  ctx.effect(() => ctx.webServer.register({
    kind: "exact", path: "/anima-memory/manage",
    async handler(req, res) {
      const reply = (status, result) => {
        res.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'",
        });
        res.end(JSON.stringify(result));
      };
      if (!trusted(req, proof)) return reply(403, { error: "owner" });
      try {
        let size = 0;
        const parts = [];
        for await (const part of req) {
          if ((size += part.byteLength) > 12_288) return reply(413, { error: "invalid" });
          parts.push(part);
        }
        const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
        return reply(200, await bridge.manage(body));
      } catch (error) {
        return reply(400, { error: errors.has(error?.message) ? error.message : "offline" });
      }
    },
  }));
}

function phone(ctx) {
  const bridge = createBridge(ctx, undefined, { phone: true });
  listen(ctx, bridge);
  ctx.androidPanel.page(phonePage(bridge));
}

export function apply(ctx) {
  ctx.inject([...inject, "workspaceRegistry", "webServer"], web);
  ctx.inject([...inject, "androidPanel"], phone);
}
