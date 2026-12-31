const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, mode, tickets, output } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : fs.existsSync(chromium.executablePath()) ? {} : { channel: "chrome" });
  const theme = mode === "preview" ? "dark" : "light";
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, reducedMotion: "reduce" });
    await context.addInitScript(t => localStorage.setItem("anima.theme", t), theme);
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    const origin = new URL(root).origin;
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => {
      const url = new URL(req.url());
      if (url.protocol.startsWith("http") && url.origin !== origin) errors.push("Unexpected external request");
    });
    async function pair(code, expected) {
      const login = page.waitForResponse("**/api/access/login");
      await page.getByLabel("配对码或管理令牌", { exact: true }).fill(code);
      await page.getByRole("button", { name: "打开记忆空间", exact: true }).click();
      assert.equal((await login).status(), expected);
    }
    const first = tickets.shift();
    if (mode === "server") {
      await page.goto(root + "?sample=not-an-address#/general");
      await pair(first, 200);
    } else {
      await page.goto(root + "?sample=not-an-address#unlock=" + first + "&view=general");
    }
    const panel = page.locator(".service-connection");
    const status = panel.getByRole("status");
    const button = panel.getByRole("button", { name: "检查连接", exact: true });
    await panel.waitFor();
    if (mode === "local") {
      await page.locator(".frame-tabs").getByRole("link", { name: "AI 模型", exact: true }).click();
      await page.waitForURL(url => url.hash === "#/settings");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      // Make the existing gap between exit animations reproducible even on a slow runner.
      const style = await page.addStyleTag({ content: [
        '[data-slot="dialog-overlay"][data-state="closed"] { animation-duration: 30ms !important }',
        '[data-slot="dialog-content"][data-state="closed"] { animation-duration: 3s !important }',
      ].join("\n") });
      const search = async () => {
        await page.keyboard.press("Control+k");
        await page.getByRole("combobox").fill("自启动");
        const option = page.getByRole("option", { name: "系统设置" });
        await option.waitFor();
        return option;
      };
      const shade = page.locator('[data-slot="dialog-overlay"]');
      await search();
      await page.keyboard.press("Escape");
      await shade.waitFor({ state: "detached" });
      const result = await search();
      await shade.waitFor();
      await style.evaluate(el => el.remove());
      await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="dialog-overlay"],[data-slot="dialog-content"]')]
        .every(el => el.getAnimations().every(a => a.playState !== "running")));
      await page.screenshot({ path: path.join(output, "reopened-search.png") });
      assert.ok(await result.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), "A reopened search must stay above its own overlay");
      await result.click();
      await shade.waitFor({ state: "detached" });
      await page.waitForURL(url => url.hash === "#/general");
      await panel.waitFor();
      console.log("PASS interrupted dialog exit and reopened search hit target");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await search();
      for (const el of [shade, page.getByRole("dialog")])
        assert.equal(await el.evaluate(node => getComputedStyle(node).animationName), "none");
      await shade.click({ position: { x: 12, y: 12 } });
      await shade.waitFor({ state: "detached" });
      console.log("PASS reduced motion and outside dismissal");
    }
    assert.equal(await panel.locator(".service-address code").innerText(), origin);
    assert.equal(await panel.locator(".service-address b").innerText(), { preview: "独立试用库", server: "服务器库", local: "本机库" }[mode]);
    assert.equal(await panel.locator("input").count(), 0);
    const checkPath = "**/api/access/check";
    const readPath = "**/api/overview";
    const keys = () => page.evaluate(() => [Object.keys(localStorage).sort(), Object.keys(sessionStorage).sort()]);
    const before = await keys();
    async function success() {
      const auth = page.waitForResponse(checkPath);
      const read = page.waitForResponse(readPath);
      await button.click();
      assert.equal((await auth).status(), 200);
      assert.equal((await read).status(), 200);
      await status.filter({ hasText: "当前身份和记忆库与页面载入时一致" }).waitFor();
    }
    await success();
    assert.deepEqual(await keys(), before);
    await panel.locator("summary").focus();
    await page.keyboard.press("Enter");
    await panel.getByText(/不会自动合并/).waitFor();
    assert.equal(await panel.locator("details a").getAttribute("href"), "#/settings/data");
    assert.equal(await panel.locator("details code").innerText(), "docker compose exec anima pair");
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 960 });
      await page.evaluate(() => document.fonts.ready);
      await panel.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      const stats = await panel.evaluate(el => ({
        overflow: el.scrollWidth - el.clientWidth,
        body: document.documentElement.scrollWidth - innerWidth,
        controls: [...el.querySelectorAll("button, summary")].map(item => item.offsetHeight),
      }));
      console.log(mode, theme, width, stats);
      assert.equal(stats.overflow, 0);
      assert.equal(stats.body, 0);
      assert.ok(stats.controls.every(h => h >= 44));
      await page.screenshot({ path: path.join(output, mode + "-" + theme + "-" + width + ".png") });
    }
    // Exercise browser-level network failures. After reconnecting, only a fresh check can report success.
    await context.setOffline(true);
    await status.filter({ hasText: "无法连接" }).waitFor();
    await button.click();
    await status.filter({ hasText: "无法连接" }).waitFor();
    await context.setOffline(false);
    await success();
    let redirected = false;
    await page.route("**/forbidden", route => { redirected = true; return route.abort(); });
    await page.route(checkPath, route => route.fulfill({ status: 302, headers: { Location: "/forbidden" } }), { times: 1 });
    await button.click();
    await status.filter({ hasText: "无法连接" }).waitFor();
    assert.equal(redirected, false);
    await page.route(readPath, async route => {
      const response = await route.fetch({ maxRedirects: 0 });
      await route.fulfill({ response, json: { ...await response.json(), owner_id: "other-sample" } });
    }, { times: 1 });
    await button.click();
    await status.filter({ hasText: "请先停止编辑" }).waitFor();
    await success();
    // Omit the owner header for one request so the test server itself returns HTTP 401.
    await page.route(checkPath, route => route.continue({ headers: { ...route.request().headers(), "x-anima-owner-token": undefined } }), { times: 1 });
    const denied = page.waitForResponse(checkPath);
    await button.click();
    assert.equal((await denied).status(), 401);
    await page.getByText("记忆空间已锁定", { exact: true }).waitFor();
    assert.equal(await panel.count(), 0);
    if (mode === "server") {
      await pair(first, 401);
      await page.getByText(/配对码无效或已过期/).waitFor();
      await pair(tickets.shift(), 200);
    } else {
      await page.goto(root + "?reopen=1#unlock=" + tickets.shift() + "&view=general");
    }
    await button.waitFor();
    await success();
    assert.deepEqual(errors, []);
    console.log("PASS", mode, theme, "connection, offline, redirect, mismatch, expiration and reauthorization");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
