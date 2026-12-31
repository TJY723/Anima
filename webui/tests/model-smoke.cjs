// Local acceptance only. Requires a user-selected authorized model and a separate private static build.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, tickets, soul, other, output, model } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : { channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });
  const page = await context.newPage(), errors = [], unexpected = [];
  const button = name => page.getByRole("button", { name, exact: true });
  const shot = name => page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
  const iframe = page.locator(".stage-actor iframe");
  const canvas = page.frameLocator(".stage-actor iframe").locator("canvas");
  const viewer = page.locator(".stage-actor[data-viewer=loaded]");
  const picker = page.locator('input[aria-label="Live2D 模型文件夹"]');
  const dialog = page.locator(".scene-picker");
  const show = async () => { await button("形象与场景").click(); await dialog.waitFor(); };
  const done = async () => { await button("完成").click(); await dialog.waitFor({ state: "detached" }); };
  page.on("pageerror", err => errors.push(err.message));
  page.setDefaultTimeout(8500);
  await context.route("**/*", route => {
    const r = route.request(), url = new URL(r.url());
    if (url.origin !== new URL(root).origin || ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) && url.pathname !== "/api/access/exchange") {
      unexpected.push([r.method(), url.origin, url.pathname]); return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    if (parent !== window && parent.testWithoutWebGL) {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...rest) {
        if (kind !== "webgl") return original.call(this, kind, ...rest);
        parent.webGLblocked = true;
        return null;
      };
    }
    Object.defineProperty(window, "speechSynthesis", { value: {
      speak(line) { this.active = line; line.onstart(); }, cancel() { this.active?.onend(); this.active = undefined; },
      getVoices: () => [{ lang: "zh-CN", name: "本地演练", voiceURI: "fixture", localService: true }],
    } });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {} });
    addEventListener("change", e => {
      if (e.target?.webkitdirectory && !window.original && e.target.files.length) window.original = [...e.target.files];
    }, true);
  });
  await page.route("**/speech", r => r.fulfill({ json: {
    engine: "device", device: "fixture", ready: true, auto: false, speed: 1, moods: false,
    voice: "", cloud: null, ear: null, revision: 1,
  } }));
  const core = "**/anima-stage/vendor/live2dcubismcore.min.js";
  async function translated(mode) {
    // Exercise exactly the same FileList handler with mixed Unicode and URL-encoded references.
    // Only these virtual File objects change names. Originals stay on disk untouched.
    await picker.evaluate(async (input, mode) => {
      const originals = window.original;
      const manifest = originals.find(f => f.name.endsWith(".model3.json"));
      const folder = manifest.webkitRelativePath.slice(0, -manifest.name.length);
      const data = JSON.parse(await manifest.text());
      const dt = new DataTransfer();
      const add = (name, content) => {
        const file = new File([content], name.split("/").at(-1));
        Object.defineProperty(file, "webkitRelativePath", { value: "本地 人物/导出/" + name });
        dt.items.add(file);
      };
      for (const f of originals) {
        if (f === manifest || !f.webkitRelativePath.startsWith(folder)) continue;
        let name = f.webkitRelativePath.slice(folder.length);
        const i = data.FileReferences.Textures.indexOf(name);
        if (i >= 0) {
          if (mode === "missing") continue;
          name = "立绘 贴图/图 片" + i + ".png";
          data.FileReferences.Textures[i] = name.split("/").map(encodeURIComponent).join("/");
        }
        if (mode === "invalid" && name.endsWith(".moc3")) add(name, "MOC3" + "0".repeat(200));
        else add(name, f);
      }
      if (mode === "remote") data.FileReferences.Moc = "https://example.invalid/missing.moc3";
      if (mode === "still") data.FileReferences.Motions = {};
      add("人物 名.model3.json", JSON.stringify(data));
      const list = [...dt.files];
      Object.defineProperty(input, "files", { value: list, configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      delete input.files;
    }, mode);
  }
  async function touch() {
    const box = await canvas.boundingBox();
    for (const y of [.16, .24, .32, .36, .42, .48, .58]) {
      await canvas.click({ position: { x: box.width * .5, y: box.height * y } });
      if (await canvas.getAttribute("data-hit")) return;
    }
    throw new Error("No visible mesh reacted to a touch");
  }
  try {
    const url = root + "anima-stage/index.html";
    const first = await page.request.get(url);
    assert.equal(first.status(), 200);
    const repeat = await page.request.get(url, { headers: { "If-None-Match": first.headers().etag } });
    assert.equal(repeat.status(), 304);
    for (const r of [first, repeat]) assert.equal(r.headers()["x-frame-options"], "SAMEORIGIN");
    const access = page.waitForResponse(r => r.url().endsWith("/api/access/exchange"));
    await page.goto(root + "#unlock=" + tickets.shift());
    assert.equal((await access).status(), 200);
    await page.locator(".frame-tabs").waitFor();
    await page.goto(root + "#/me/" + soul);
    await page.route(core, r => r.fulfill({ status: 404, body: "" }));
    await show();
    await picker.setInputFiles(model);
    await dialog.getByText("移除模型", { exact: true }).waitFor();
    await done();
    await page.locator(".stage-actor[data-viewer=missing]").waitFor();
    await page.locator(".stage-actor .flame-mark").waitFor();
    await shot("no-sdk");
    await page.unroute(core);
    await show();
    await translated("missing");
    await dialog.getByRole("alert").filter({ hasText: "贴图" }).waitFor();
    await translated("remote");
    await dialog.getByRole("alert").filter({ hasText: "路径" }).waitFor();
    await translated("invalid");
    await page.locator(".stage-actor[data-viewer=invalid]").waitFor();
    await translated("normal");
    await viewer.waitFor();
    await done();
    await touch();
    await page.waitForTimeout(500);
    assert.equal(await page.locator(".tip", { hasText: "Live2D 形象" }).count(), 0, "Viewer must not leave a label floating over the page");
    await shot("model-home");
    await page.goto(root + "#/workbench/" + soul + "/playground");
    await button("听 TA 说这句").last().click();
    await page.locator(".listen[data-phase=playing]").waitFor();
    await button("进入沉浸聊天").click();
    await viewer.waitFor();
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="active"]').waitFor();
    await button("暂停心境动效").click();
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="closed"]').waitFor();
    await button("播放心境动效").click();
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="active"]').waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="closed"]').waitFor();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="active"]').waitFor();
    await show();
    await translated("still");
    await done();
    await viewer.waitFor();
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="active"]').waitFor();
    await page.locator(".presence").getByText(/在说话$/).waitFor();
    await button("停止朗读").click();
    await page.frameLocator(".stage-actor iframe").locator('canvas[data-mouth="closed"]').waitFor();
    await page.locator(".stage-byline span").waitFor();
    assert.equal(await page.locator(".presence:visible").count(), 0, "The mood already appears beside the avatar");
    await touch();
    await shot("model-chat");
    await page.evaluate(() => window.postMessage({ scope: "anima-stage", type: "exit" }, location.origin));
    await button("退出沉浸聊天").waitFor();
    await canvas.focus();
    await page.keyboard.press("Escape");
    await button("进入沉浸聊天").waitFor();
    assert.ok(await button("进入沉浸聊天").evaluate(el => document.activeElement === el));
    await page.locator(".presence").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await button("进入沉浸聊天").click();
    await viewer.waitFor();
    await shot("model-390");
    await page.setViewportSize({ width: 844, height: 390 });
    await iframe.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 390, height: 844 });
    await viewer.waitFor();
    const lost = await canvas.evaluate(el => {
      const ext = el.getContext("webgl").getExtension("WEBGL_lose_context");
      ext?.loseContext(); return !!ext;
    });
    if (lost) await page.locator(".stage-actor[data-viewer=lost]").waitFor();
    await button("退出沉浸聊天").click();
    await page.goto(root + "#/me/" + other);
    await page.locator(".frame-title h1", { hasText: "微澜" }).waitFor();
    await page.locator(".stage-actor").waitFor();
    assert.equal(await iframe.count(), 0);
    await page.goto(root + "#/me/" + soul);
    await viewer.waitFor();
    await show();
    await button("移除模型").click();
    await iframe.waitFor({ state: "detached" });
    await page.evaluate(() => { window.testWithoutWebGL = true; });
    await translated("normal");
    await done();
    await page.locator(".stage-actor[data-viewer=unsupported] .flame-mark").waitFor();
    assert.equal(await page.evaluate(() => window.webGLblocked), true);
    await iframe.waitFor({ state: "detached" });
    await page.evaluate(() => { window.testWithoutWebGL = false; });
    await show();
    await translated("normal");
    await done();
    await viewer.waitFor();
    await page.evaluate(() => dispatchEvent(new Event("anima-lock")));
    await iframe.waitFor({ state: "detached" });
    await page.reload();
    await page.locator(".stage-actor .flame-mark").waitFor();
    assert.equal(await iframe.count(), 0);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log("Passed model, 200/304, missing SDK, Unicode paths, missing files, damaged/remote rejection, touch, reload, speech, Esc, isolation and lock", { contextLoss: lost });
  } catch (e) {
    await shot("model-failed");
    console.error("Browser errors", errors.slice(0, 5), "Unexpected requests", unexpected);
    console.error("Viewer", await page.evaluate(() => ({
      status: document.querySelector(".stage-actor")?.dataset.viewer, blocked: !!window.webGLblocked,
    })));
    throw e;
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
