const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, soul, other, tickets, output } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : fs.existsSync(chromium.executablePath()) ? {} : { channel: "chrome" });
  let page, step = "";
  const errors = [];
  async function start(theme) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await context.addInitScript(t => { localStorage.setItem("anima.theme", t); }, theme);
    const tab = await context.newPage();
    tab.setDefaultTimeout(7000);
    tab.on("pageerror", err => errors.push(err.message));
    tab.on("response", r => {
      if (step === "conflict" && r.status() === 409 && r.url().endsWith("/relationships/" + soul)) return;
      if (r.status() >= 400) errors.push(new URL(r.url()).pathname + " " + r.status());
    });
    const exchange = tab.waitForResponse(r => r.url().endsWith("/api/access/exchange"));
    await tab.goto(root + "#unlock=" + tickets.shift());
    assert.equal((await exchange).status(), 200);
    await tab.locator(".growth").waitFor();
    await tab.goto(root + "#/me/" + soul);
    await tab.locator(".growth > summary").filter({ hasText: "更愿意表达" }).waitFor();
    return tab;
  }
  async function expand() {
    const summary = page.locator(".growth > summary");
    await summary.waitFor();
    if (!await page.locator(".growth[open]").count()) {
      await summary.focus();
      await page.keyboard.press("Enter");
    }
    await page.locator(".growth[open]").waitFor();
  }
  async function evidence() {
    await expand();
    const summary = page.locator(".growth-sources > summary");
    await summary.waitFor();
    if (!await page.locator(".growth-sources[open]").count()) await summary.click();
    assert.equal(await page.locator(".growth-sources li").count(), 3);
  }
  const action = name => page.getByRole("button", { name, exact: true });
  async function save(button) {
    const response = page.waitForResponse(r => r.url().endsWith("/relationships/" + soul) && r.request().method() === "PATCH");
    await button.click();
    const result = await response;
    assert.equal(result.status(), 200);
    const update = await result.json();
    console.log("relationship", update.revision, update.growth.length, update.paused, update.muted);
    return update;
  }
  try {
    for (const theme of ["light", "dark"]) {
      step = "load " + theme;
      page = await start(theme);
      console.log((await page.locator(".growth").ariaSnapshot()).slice(0, 1200));
      await evidence();
      for (const width of [320, 390, 768, 1280, 1440]) {
        step = "layout " + theme + " " + width;
        await page.setViewportSize({ width, height: width < 768 ? 820 : 940 });
        await page.evaluate(() => document.fonts.ready);
        const panel = page.locator(".growth");
        await panel.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
        const stats = await panel.evaluate(el => ({
          dark: document.documentElement.classList.contains("dark"),
          overflow: el.scrollWidth - el.clientWidth,
          body: document.documentElement.scrollWidth - window.innerWidth,
          controls: [...el.querySelectorAll("button, a, summary")].filter(b => b.offsetHeight).map(b => {
            const box = b.getBoundingClientRect();
            return [Math.round(box.height), Math.round(box.left), Math.round(box.right)];
          }),
        }));
        console.log(step, JSON.stringify(stats));
        await page.screenshot({ path: path.join(output, theme + "-" + width + ".png") });
        assert.equal(stats.dark, theme === "dark");
        assert.equal(stats.overflow, 0);
        assert.equal(stats.body, 0);
        assert.ok(stats.controls.every(([h,l,r]) => h >= 44 && l >= 0 && r <= width));
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    step = "source";
    const link = page.locator(".growth-sources li a").first();
    await link.click();
    await page.getByText("谢谢你一直陪我画这本图册。", { exact: true }).first().waitFor();
    assert.ok(page.url().includes("#/timeline/"));
    await page.goBack();
    await evidence();
    step = "mute";
    const bondRoute = "**/api/souls/" + soul + "/bond";
    let finishRead;
    const waiting = new Promise(resolve => { finishRead = resolve; });
    await page.route(bondRoute, async route => { await waiting; await route.continue(); });
    const refresh = page.waitForRequest(bondRoute);
    try {
      assert.equal((await save(action("停用「更愿意表达」"))).growth[0].muted, true);
      await refresh;
      const restore = action("重新采用「更愿意表达」");
      await restore.waitFor();
      assert.ok(await restore.isDisabled(), "The inverse action must stay disabled during the refresh");
    } finally {
      finishRead();
      await page.unrouteAll({ behavior: "wait" });
    }
    await page.locator(".growth-trait header button:enabled").waitFor();
    await page.reload();
    await expand();
    assert.equal((await save(action("重新采用「更愿意表达」"))).growth[0].muted, false);
    step = "pause";
    assert.equal((await save(page.locator(".growth").getByText("暂停学习", { exact: true }))).paused, true);
    await page.locator(".growth-trait").waitFor({ state: "detached" });
    assert.equal((await save(page.locator(".growth").getByText("继续学习", { exact: true }))).paused, false);
    await evidence();
    step = "ignore and undo";
    await page.locator(".growth-sources li button").first().click();
    await page.getByRole("dialog").waitFor();
    console.log(await page.getByRole("dialog").ariaSnapshot());
    await page.getByRole("dialog").evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished));
    });
    await page.screenshot({ path: path.join(output, "correction-390.png") });
    const sizes = await page.getByRole("dialog").locator("button").evaluateAll(items =>
      items.map(b => [Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)]));
    assert.ok(sizes.every(([w, h]) => w >= 44 && h >= 44), "Correction targets are too small: " + JSON.stringify(sizes));
    assert.equal((await save(action("忽略这次感受"))).growth.length, 0);
    assert.equal((await save(action("撤销纠正"))).growth.length, 1);
    await evidence();
    step = "correct and undo";
    await page.locator(".growth-sources li button").first().click();
    await page.getByRole("combobox", { name: "这句话更像什么" }).click();
    await page.getByRole("option", { name: "分享好消息", exact: true }).click();
    assert.equal((await save(action("保存纠正"))).growth.length, 0);
    assert.equal((await save(action("撤销纠正"))).growth.length, 1);
    step = "switch";
    await page.goto(root + "#/me/" + other);
    await page.locator(".growth > summary").filter({ hasText: "还在慢慢了解" }).waitFor();
    assert.equal(await page.locator(".growth-trait").count(), 0);
    await page.goto(root + "#/me/" + soul);
    await evidence();
    // Hold the first write in transit while a second, independently authenticated window saves.
    // Both requests still go to the real API and the stale one must not be retried.
    step = "conflict";
    const older = page;
    const newer = await start("light");
    await expand();
    let release;
    const sent = older.waitForRequest(r => r.url().endsWith("/relationships/" + soul) && r.method() === "PATCH");
    const resume = new Promise(resolve => { release = resolve; });
    let attempts = 0;
    await older.route("**/api/people/*/relationships/" + soul, async route => {
      if (route.request().method() === "PATCH") {
        attempts++;
        await resume;
      }
      await route.continue();
    });
    const rejected = older.waitForResponse(r => r.url().endsWith("/relationships/" + soul) && r.request().method() === "PATCH");
    await older.locator(".growth").getByText("暂停学习", { exact: true }).click();
    await sent;
    page = newer;
    await expand();
    try {
      assert.equal((await save(action("停用「更愿意表达」"))).growth[0].muted, true);
    } finally {
      release();
    }
    assert.equal((await rejected).status(), 409);
    await older.locator(".growth").getByText(/其他窗口修改/).waitFor();
    await older.getByRole("button", { name: "重新采用「更愿意表达」", exact: true }).waitFor();
    assert.equal(attempts, 1);
    assert.equal((await save(action("重新采用「更愿意表达」"))).growth[0].muted, false);
    step = "lock";
    // Complete the page reload caused by the previous edit before invalidating its session.
    await action("停用「更愿意表达」").waitFor();
    await page.waitForLoadState("networkidle");
    await action("锁定当前窗口").click();
    await page.getByText("记忆空间已锁定", { exact: true }).waitFor();
    assert.equal(await page.locator(".growth").count(), 0);
    step = "done";
    assert.deepEqual(errors, []);
    console.log("PASS growth UI with loopback API");
  } catch (err) {
    console.error("Failure at", step, err, errors);
    if (page && !page.isClosed()) {
      console.error((await page.locator("body").ariaSnapshot()).slice(0, 2400));
      await page.screenshot({ path: path.join(output, "failure.png") });
    }
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
