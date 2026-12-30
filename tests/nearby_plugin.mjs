// Runs the shipped plugin the way a phone app does: no web server, no workspace list.
import { createBridge } from "../adapters/dsh/bridge.js";

const records = new Map();
const ctx = { credentials: {
  async readRecord(id) { return records.get(id); },
  async modifyRecord(id, fn) { const v = await fn(records.get(id)); if (v !== undefined) records.set(id, v); },
  async deleteRecord(id) { records.delete(id); },
}, get: () => undefined };
const bridge = createBridge(ctx, () => { throw new Error("must not use fetch"); }, { phone: true });
const out = {};
try {
  out.paired = await bridge.manage({ action: "pair", id: "phone", invite: process.argv[2] });
  const session = { header: { id: "6e6f", cwd: "/data/data/app/files/home" } };
  const text = "请记住：讨论方案时先说结论";
  const message = { id: "m1", role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
  await bridge.prepare({ agent: { session }, turn: 1, messages: [message], signal: new AbortController().signal }, async () => ({}));
  out.context = bridge.context({ agent: { session } });
  bridge.observe(session, { type: "user/message", data: message });
  bridge.observe(session, { type: "assistant/message", data: { turn: 1, message: { content: [{ type: "text", text: "好" }] } } });
  bridge.observe(session, { type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } });
  await new Promise(r => setTimeout(r, 1500));
  await bridge.manage({ action: "check", id: "phone" });
  await bridge.manage({ action: "disconnect", id: "phone" });
  const [w] = (await bridge.manage({ action: "list" })).workspaces;
  out.after = { mode: w.mode };
} catch (e) { console.log(JSON.stringify({ error: e.message })); process.exit(0); }
console.log(JSON.stringify(out));
bridge.dispose();
