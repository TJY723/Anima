// Runs with scripts/verify_stage_ui.py. The service and memory edits are real, the voice is synthetic.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, tickets, soul, output } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : { channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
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
  const shot = name => page.screenshot({ path: path.join(output, name + ".png") });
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
  } catch (err) {
    await shot("failed");
    if (errors.length) console.error(errors);
    throw err;
  } finally { await browser.close(); }
}

run().catch(e => { console.error(e); process.exitCode = 1; });
