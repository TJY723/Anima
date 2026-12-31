/* Run from webui with PLAYWRIGHT_MODULE and BROWSER_BIN as needed. No running service, QQ or network. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const output = process.env.LIFE_SCREENSHOTS;
const origin = "http://anima.localhost";
const room = path.resolve("../adapters/astrbot/astrbot_plugin_anima/views/home");
const base = {
  day: true, journal: false, care: true, share: false, care_paused: false, weekly: 3, quiet_from: 22, quiet_to: 8,
  topics: ["dates", "plans"], asks: [], revision: 0, model: { key: "m1", provider_name: "本机", model: "测试模型" },
  stale: false, notice: "", tries: 6,
};
const hours = [
  { at: "08:00", doing: "整理修表工具", when: "past", energy: "平稳" },
  { at: "11:00", doing: "试装怀表的游丝", when: "now", energy: "充沛" },
  { at: "14:00", doing: "给薄荷换盆", when: "next", energy: "平稳" },
  { at: "21:30", doing: "把剩余的零件收好", when: "next", energy: "有点累" },
];
const home = {
  name: "雨燕", met_at: "2026-12-01", counts: { memories: 0, waiting: 0, diary: 0 }, dates: [],
  mood: { enabled: false, disposition: "balanced", mood: "平静" }, outside: { weather: null, today: [] }, life: { day: true, journal: false, care: true },
  today: { hours, now: hours[1], topic: "怀表还缺一颗螺丝" },
  note: { id: "n1", text: "试了三次，怀表终于走起来了。", reason: "想象日常里自己惦记着「怀表还缺一颗螺丝」",
    topic: "interest", written_at: "2026-12-30T04:00:00Z", visible_seconds: 300 },
};

async function bundle() {
  const { build } = await import("vite");
  const entry = path.resolve("src/life-test-entry.tsx").replaceAll("\\", "/");
  const built = await build({
    logLevel: "error",
    plugins: [{
      name: "synthetic-owner",
      enforce: "pre",
      resolveId(id) {
        if (id === entry) return id;
        if (id === "../store") return "\0owner";
      },
      load(id) {
        if (id === "\0owner") return "export function useApp() { return window.owner; }";
        if (id === entry) return [
          'import {createRoot} from "react-dom/client";',
          'import {useState} from "react";',
          'import "./index.css"; import "./controls.css"; import "./shell/shell.css"; import "./shell/parts.css"; import "./companion/home.css";',
          'import {LifeSettings} from "./companion/Life";',
          'import {OwnTime, FirstWord} from "./companion/OwnTime";',
          'import {useHome} from "./companion/useHome"; import {useRoom} from "./companion/chat/room";',
          'window.owner={ overview:{}, souls:[], reload:async()=>{}, go:path=>{window.opened=path} };',
          'function Page(){const [id,pick]=useState("a"), soul={id,name:id==="a"?"雨燕":"远山"};',
          'const at=useHome(id); const {room,change}=useRoom(id+":dm"); window.controls={pick,change,room,at};',
          'return <main style={{maxWidth:960,padding:16,margin:"auto"}} className="split"><div>',
          '{at.home?.note && <FirstWord key={at.home.note.id} soul={soul} note={at.home.note} refresh={at.refresh} arrive={()=>{}}/>}',
          '<OwnTime soul={soul} at={at}/></div><aside><LifeSettings soul={soul}/></aside></main>}',
          'createRoot(document.getElementById("root")).render(<Page/>);',
        ].join("\n");
      },
    }],
    build: { write: false, emptyOutDir: false, rollupOptions: { input: entry } },
  });
  const files = new Map();
  for (const item of built.output) files.set("/" + item.fileName, item.code ?? item.source);
  const style = built.output.find(f => f.fileName.endsWith(".css"));
  const js = built.output.find(f => f.isEntry);
  files.set("/", '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="stylesheet" href="/' + style.fileName + '"><div id="root"></div><script type="module" src="/' + js.fileName + '"></script>');
  for (const name of ["index.html", "app.js", "flame.js", "style.css"]) files.set("/room/" + name, await fs.readFile(path.join(room, name)));
  return files;
}

async function capture(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0));
  if (output) await page.screenshot({ path: path.join(output, name + ".png"), fullPage: true, animations: "disabled" });
}
async function sizes(page, name) {
  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const dark of [true, false]) {
      await page.evaluate(dark => {
        document.documentElement.classList.toggle("dark", dark);
        document.documentElement.dataset.theme = dark ? "dark" : "light";
      }, dark);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(overflow, 0, name + " overflows at " + width);
      if ((width === 390 && dark) || (width === 1280 && !dark)) await capture(page, name + "-" + width);
    }
  }
}

async function run() {
  const files = await bundle();
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN, headless: true });
  const errors = [], requests = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    let pending, life = { ...base }, failOnce = false, writes = 0;
    await page.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url()), id = url.pathname;
      if (url.origin === origin && files.has(id)) {
        const contentType = id.endsWith(".css") ? "text/css" : id.endsWith(".js") ? "text/javascript" : "text/html";
        return route.fulfill({ contentType: contentType + "; charset=utf-8", body: files.get(id) });
      }
      if (url.origin !== origin || !id.startsWith("/api/souls/")) { requests.push(id); return route.abort(); }
      if (id.endsWith("/life")) {
        if (req.method() === "PUT") {
          ++writes;
          if (failOnce) { failOnce = false; return route.fulfill({ status: 409, json: { message: "设置已更改" } }); }
          const { model, revision, ...next } = req.postDataJSON();
          assert.equal(model, life.model.key);
          assert.equal(revision, life.revision);
          life = { ...life, ...next, revision: revision + 1 };
        }
        return route.fulfill({ json: id.includes("/a/") ? life : { ...base, day: false, care: false } });
      }
      if (id.endsWith("/outside")) return route.fulfill({ json: { mode: "same", weather: [] } });
      if (id.endsWith("/speech")) return route.fulfill({ json: { ready: false } });
      if (id.endsWith("/home")) {
        if (pending && id.includes("/a/")) await pending.promise;
        return route.fulfill({ json: id.includes("/a/") ? home : { ...home, note: null, today: null } });
      }
      requests.push(id); return route.abort();
    });

    await page.goto(origin);
    const share = page.getByRole("switch", { name: "主动分享兴趣" });
    await share.waitFor();
    assert.equal(await share.isChecked(), false);
    await share.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="主动分享兴趣"]').getAttribute("aria-checked") === "true");
    await page.getByRole("button", { name: "暂停主动消息" }).click();
    await page.getByRole("button", { name: "恢复主动消息" }).waitFor();
    assert.equal(life.care_paused, true);
    await page.getByRole("button", { name: "恢复主动消息" }).click();
    await page.getByRole("button", { name: "7 次" }).click();
    await page.getByLabel("从几点开始不打扰").selectOption("23");
    await page.getByRole("button", { name: /加一件/ }).click();
    await page.getByLabel("想让 TA 问起的事").fill("周三练琴了吗");
    await page.getByRole("button", { name: "周三" }).click();
    failOnce = true;
    await page.getByRole("button", { name: "加上", exact: true }).click();
    await page.getByText("设置已更改").waitFor();
    assert.equal(await page.getByLabel("想让 TA 问起的事").inputValue(), "周三练琴了吗");
    assert.equal(writes, 6, "failure must not replay the write");
    await page.getByRole("button", { name: "加上", exact: true }).click();
    await page.getByText("周三练琴了吗", { exact: false }).first().waitFor();
    assert.deepEqual(life.asks[0].days, [2]);
    assert.equal(life.weekly, 7); assert.equal(life.quiet_from, 23);
    await sizes(page, "web");
    await page.getByRole("button", { name: "聊聊这件事" }).click();
    await page.waitForFunction(() => window.controls.room.draft.includes("试装怀表的游丝"));
    assert.equal(await page.evaluate(() => window.opened), "workbench/a/playground");
    await page.evaluate(() => window.controls.change({ draft: "保留我的草稿" }));
    await page.getByRole("button", { name: "问问 TA" }).click();
    assert.equal(await page.evaluate(() => window.controls.room.draft), "保留我的草稿");
    pending = Promise.withResolvers();
    const outstanding = page.waitForRequest(r => r.url().includes("/a/home"));
    await page.evaluate(() => { void window.controls.at.refresh(); });
    await outstanding;
    await page.evaluate(() => window.controls.pick("b"));
    await page.getByText("远山今天的安排还没写好。").waitFor();
    pending.resolve();
    await page.evaluate(() => window.controls.at.refresh());
    assert.equal(await page.locator(".first-word").count(), 0);
    assert.equal(await page.getByRole("switch", { name: "主动分享兴趣" }).isChecked(), false);

    await page.addInitScript(({ base, home }) => {
      const data = { a: { ...base }, b: { ...base, model: null, day: false, care: false } };
      window.calls = [];
      window.AstrBotPluginView = {
        ready: async () => {},
        apiGet: async () => ({ links: ["a", "b"].map(id => ({ id, room: true, name: id === "a" ? "雨燕" : "远山", bot: "test", connected: true, platform: "qq" })) }),
        apiPost: async (route, body) => {
          if (route !== "room") throw new Error("Outbound API blocked");
          const { link, data: posted, do: action } = body;
          window.calls.push(body);
          if (action === "look") return home;
          if (action === "outside") return null;
          if (action === "save_life") {
            const { revision, model, ...patch } = posted;
            if (model !== "m1" || revision !== data[link].revision) throw new Error("revision or model mismatch");
            if (window.delay) await window.delay.promise;
            data[link] = { ...data[link], ...patch, revision: revision + 1 };
          }
          if (!["save_life", "life"].includes(action)) throw new Error("Unexpected operation");
          return { life: data[link], standing: { text: "先不打扰", week: 0, weekly: data[link].weekly, notes: [] }, deliver: { on: false, can: true } };
        },
      };
    }, { base, home });
    await page.goto(origin + "/room/index.html");
    await page.getByText("此刻 · 试装怀表的游丝", { exact: false }).waitFor();
    await page.getByRole("tab", { name: "主动" }).click();
    const interest = page.getByRole("checkbox", { name: /主动分享兴趣/ });
    await interest.check();
    await page.getByRole("button", { name: "暂停主动消息" }).click();
    await page.getByRole("button", { name: "恢复主动消息" }).click();
    await page.getByLabel("想问的事").fill("练琴了吗");
    await page.getByRole("button", { name: "周二" }).click();
    await page.getByRole("button", { name: "加上", exact: true }).click();
    await page.getByRole("button", { name: "去掉" }).waitFor();
    const last = await page.evaluate(() => window.calls.filter(c => c.do === "save_life").at(-1));
    assert.deepEqual(last.data.asks[0].days, [1]);
    assert.equal(last.data.share, true); assert.equal(last.data.care_paused, false);
    await sizes(page, "astrbot");
    await page.evaluate(() => { window.delay = Promise.withResolvers(); });
    await interest.uncheck();
    await page.getByLabel("换一位伙伴").selectOption("b");
    await page.getByText("先在 Anima 里连上一个对话模型。").waitFor();
    await page.evaluate(() => window.delay.resolve());
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await interest.isDisabled(), true);
    assert.equal(await page.getByText("练琴了吗").count(), 0);
    assert.deepEqual(errors, []); assert.deepEqual(requests, []);
    console.log("Life and AstrBot passed: 5 widths x 2 themes, pause, revision conflict, draft, delayed account switch, no outbound writes.");
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
