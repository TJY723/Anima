// Runs with scripts/verify_stage_ui.py. The service and memory edits are real, the voice is synthetic.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, tickets, soul, other, output } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : { channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage(), errors = [];
  const uploads = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => {
    if (r.method() === "POST" && r.url().endsWith("/pictures")) uploads.push(r.method());
  });
  page.setDefaultTimeout(5500);
  await page.addInitScript(() => {
    const stub = {
      speak(line) { this.active = line; line.onstart(); },
      cancel() { this.active?.onend(); this.active = undefined; },
      getVoices: () => [{ lang: "zh-CN", name: "本地演练", voiceURI: "fixture", localService: true }],
    };
    Object.defineProperty(window, "speechSynthesis", { value: stub });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {} });
  });
  await page.route("**/speech", r => r.fulfill({ json: {
    engine: "device", device: "fixture", ready: true, auto: false, speed: 1, moods: false,
    voice: "", cloud: null, ear: null, revision: 1,
  } }));
  const button = name => page.getByRole("button", { name, exact: true });
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
  };
  async function dimensions() {
    const result = await page.evaluate(() => {
      const main = document.querySelector("main"), rect = el => el.getBoundingClientRect();
      const visible = s => [...document.querySelectorAll(s)].filter(e => e.clientWidth > 0 && e.clientHeight > 0);
      const outside = visible(".stage-tools > button,.chat-field,.chat-terms button,.scene-open,.soul-still,.resume button")
        .filter(e => rect(e).left < -1 || rect(e).right > innerWidth + 1).map(e => e.className);
      const tabs = visible(".frame-bar:has(.stage-tools) .frame-tabs")[0];
      if (tabs && tabs.scrollWidth > tabs.clientWidth + 1) outside.push("tabs");
      const name = visible(".stage-figure strong")[0], mood = name?.nextElementSibling;
      if (mood && rect(mood).left - rect(name).right < 6 && rect(mood).top < rect(name).bottom + 1) outside.push("name");
      return { main: main.scrollWidth - main.clientWidth, outside };
    });
    assert.ok(result.main <= 1 && !result.outside.length, JSON.stringify({ ...page.viewportSize(), ...result }));
  }
  async function matrix() {
    const field = page.locator(".chat-field textarea");
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 1280, height: 900 });
      if (await page.locator("html.dark").count() !== Number(theme === "dark")) await button("切换主题").click();
      await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
      for (const width of [320, 390, 768, 1280, 1440]) {
        const height = width <= 390 ? 844 : 900;
        await page.setViewportSize({ width, height });
        await page.goto(root + "#/me/" + soul);
        await button("继续聊").waitFor();
        await dimensions();
        await shot("home-" + theme + "-" + width);
        await button("继续聊").click();
        await field.waitFor();
        await page.locator(".chat-log .told").waitFor();
        await dimensions();
        await button("进入沉浸聊天").click();
        await button("退出沉浸聊天").waitFor();
        await dimensions();
        await shot("chat-" + theme + "-" + width);
        if (width === 320 || width === 390) {
          await field.focus();
          await field.fill("输入法组词" + "还没有发送".repeat(42));
          await field.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true });
          assert.ok((await field.inputValue()).startsWith("输入法组词"));
          await page.setViewportSize({ width, height: 380 });
          await dimensions();
          const box = await field.boundingBox();
          assert.ok(box.y >= 0 && box.y + box.height <= 380);
          await shot("keyboard-" + theme + "-" + width);
          await field.fill("还没写完的一句");
          await page.setViewportSize({ width: 740, height: 335 });
          await dimensions();
          await page.setViewportSize({ width, height });
        }
        await button("退出沉浸聊天").click();
        assert.equal(await field.inputValue(), "还没写完的一句");
      }
    }
    assert.deepEqual(uploads, []);
    console.log("Passed five widths in both themes, long draft, simulated IME and keyboard, landscape, no uploads");
  }
  async function checkHome() {
    const home = id => page.goto(root + "#/me/" + id);
    const scenes = button("形象与场景"), pause = button("暂停心境动效");
    const backdrop = page.locator(".soul-now > .scenery");
    await home(soul);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 780 });
      await pause.click();
      await button("播放心境动效").click();
      const a = await pause.boundingBox(), b = await scenes.boundingBox();
      assert.ok(a.width >= 44 && a.height >= 44 && b.width >= 44 && b.height >= 44);
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      await scenes.click();
      await button("素色").click();
      const upload = page.locator('input[aria-label="本地背景文件"]');
      const png = await page.evaluate(() => {
        const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
        ctx.fillStyle = "#427196"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL().split(",")[1];
      });
      await upload.setInputFiles({ name: "一片 蓝.png", buffer: Buffer.from(png, "base64"), mimeType: "image/png" });
      await button("移除背景").waitFor();
      await button("完成").click();
      const local = backdrop.locator("img");
      await local.waitFor();
      assert.equal(await backdrop.getAttribute("data-scene"), "local");
      assert.ok(await local.evaluate(img => img.naturalWidth > 0 && Number(getComputedStyle(img.parentElement).opacity) > .1));
      await scenes.click();
      await button("移除背景").click();
      await button("完成").click();
      assert.equal(await backdrop.getAttribute("data-scene"), "plain");
      await scenes.click();
      await button("晚霞").click();
      await button("完成").click();
      await page.locator(".scene-picker").waitFor({ state: "detached" });
      await shot("home-" + width);
    }
    await home(other);
    await page.locator(".frame-title h1", { hasText: "微澜" }).waitFor();
    await backdrop.waitFor();
    assert.notEqual(await backdrop.getAttribute("data-scene"), "sunset");
    await home(soul);
    await page.locator(".frame-title h1", { hasText: "青禾" }).waitFor();
    await backdrop.waitFor();
    assert.equal(await backdrop.getAttribute("data-scene"), "sunset");
    await button("继续聊").click();
    await button("进入沉浸聊天").click();
    assert.equal(await page.locator(".stage-figure .scenery").getAttribute("data-scene"), "sunset");
    await button("退出沉浸聊天").click();
    console.log("Passed 320/390 home controls, local photo, removal, partner separation and stage continuity");
  }
  try {
    const access = page.waitForResponse(r => r.url().endsWith("/api/access/exchange"));
    await page.goto(root + "#unlock=" + tickets.shift());
    assert.equal((await access).status(), 200);
    await page.locator(".frame-tabs").waitFor();
    await page.goto(root + "#/workbench/" + soul + "/playground");
    const field = page.locator(".chat-field textarea");
    await field.fill("还没写完的一句");
    await button("听 TA 说这句").last().click();
    await page.locator(".listen[data-phase=playing]").waitFor();
    const enter = button("进入沉浸聊天");
    await enter.focus();
    await page.keyboard.press("Enter");
    const stop = button("停止朗读");
    await stop.click();
    assert.equal(await page.evaluate(() => !!speechSynthesis.active), false);
    await stop.waitFor({ state: "hidden" });
    const more = button("更多");
    await more.focus();
    await page.keyboard.press("Enter");
    const inspect = page.getByRole("menuitem", { name: "依据和纠错" });
    await inspect.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "这句话的依据" });
    await dialog.getByText("改正", { exact: true }).click();
    await dialog.locator(".fix textarea").fill("书桌上放着一枚紫色的贝壳。");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("button", { name: "撤销", exact: true }).click();
    await dialog.getByText("已经改回去了。", { exact: true }).waitFor();
    await shot("receipt");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("退出沉浸聊天").waitFor();
    await page.keyboard.press("Escape");
    await enter.waitFor();
    assert.equal(await enter.evaluate(el => el === document.activeElement), true);
    assert.equal(await field.inputValue(), "还没写完的一句");
    assert.deepEqual(errors, []);
    console.log("Passed private chat playback, keyboard menu, evidence, edit, undo, exit and draft");
    await checkHome();
    await matrix();
    assert.deepEqual(errors, []);
  } catch (err) {
    await shot("failed");
    if (errors.length) console.error(errors);
    throw err;
  } finally { await browser.close(); }
}

run().catch(e => { console.error(e); process.exitCode = 1; });
