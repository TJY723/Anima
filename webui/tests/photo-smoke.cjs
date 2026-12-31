/* Driven by scripts/verify_photos_ui.py with a private local library and disposable unlock tickets. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, soul, other, tickets, output } = JSON.parse(fs.readFileSync(0, "utf8"));

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], reads = [];
  const wall = page.locator(".photo-wall");
  const tab = page.getByRole("tab", { name: "时光与照片" });
  const tile = wall.locator(".photo-tile");
  const large = page.locator(".photo-viewer");
  const month = wall.getByLabel("照片月份");
  const album = "/api/souls/" + soul + "/pictures/album";
  const scale = value => large.getByText(value + "%", { exact: true }).waitFor();
  const checkEmpty = () => page.waitForFunction(() => window.pictures.size === 0);
  const complete = () => page.waitForFunction(() => {
    const image = document.querySelector(".photo-wall img");
    return image && image.complete && image.naturalWidth > 0;
  });
  const older = () => button("较早的月份").click();
  const newer = () => button("较近的月份").click();
  let blocked, failure, gate;
  await context.addInitScript(() => {
    const issued = new Set();
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    window.pictures = issued;
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob.type.startsWith("image/")) issued.add(url);
      return url;
    };
    URL.revokeObjectURL = url => { issued.delete(url); revoke(url); };
  });
  await page.route("**/pictures/*", async route => {
    const url = new URL(route.request().url());
    if (failure && failure(url)) {
      failure = null;
      return route.fulfill({ status: 503, json: { message: "模拟网络中断" } });
    }
    if (blocked && blocked(url)) {
      blocked = null;
      const response = await route.fetch();
      gate.arrived.resolve();
      await gate.release.promise;
      await route.fulfill({ response });
      gate.finished.resolve();
      return;
    }
    await route.continue();
  });
  function hold(match) {
    blocked = match;
    gate = { arrived: Promise.withResolvers(), release: Promise.withResolvers(), finished: Promise.withResolvers() };
    return gate;
  }
  async function pendingRequest(promise) {
    let timer;
    try {
      await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Expected an intercepted photo request")), 10000);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function release(pending) {
    pending.release.resolve();
    await pendingRequest(pending.finished.promise);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  async function switchTo(id) {
    await page.goto(root + "#/shared/" + id);
    await tab.waitFor();
    if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  }
  const shot = async name => page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
  const button = name => page.getByRole("button", { name, exact: true });
  let stage = "open archive";
  try {
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname.includes("/pictures/")) reads.push(url.pathname);
      if (url.protocol === "http:" || url.protocol === "https:") assert.equal(url.origin, new URL(root).origin);
    });
    const exchange = page.waitForResponse(r => r.url().endsWith("/api/access/exchange"));
    await page.goto(root + "#unlock=" + tickets.shift());
    assert.equal((await exchange).status(), 200);
    await page.locator("main").waitFor();
    await page.goto(root + "#/shared/" + soul);
    await tab.waitFor();
    assert.deepEqual(reads, []);
    const first = page.waitForResponse(r => new URL(r.url()).pathname === album);
    await tab.click();
    await complete();
    const response = await first;
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /no-store/);
    const april = await response.json();
    assert.deepEqual(april.months, ["2026-04", "2024-02"]);
    assert.ok(!JSON.stringify(april).includes("仅限其他来源"));
    assert.equal(await tile.count(), 24);
    assert.equal(await month.inputValue(), "2026-04");
    await page.locator(".month-dates").getByText(/第一次一起画画.*2 周年/).waitFor();
    assert.equal(await wall.getByText("你的照片").count(), 12);
    assert.equal(await wall.getByText("青禾的画作").count(), 12);
    assert.ok(reads.length < 25, "below-fold images should wait until they are needed");
    stage = "responsive layouts";
    for (const theme of ["light", "dark"]) {
      if (await page.locator("html.dark").count() !== Number(theme === "dark")) await button("切换主题").click();
      await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
      for (const width of [320, 390, 768, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => [...document.querySelectorAll("main,.time,.photo-wall,.photo-grid")]
          .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
        assert.deepEqual(overflow, [], width + " " + theme);
        assert.deepEqual(await page.locator(".time-views button, .photo-month button, .photo-month select").evaluateAll(nodes =>
          nodes.filter(el => el.offsetWidth < 44 || el.offsetHeight < 44).map(el => el.textContent || el.getAttribute("aria-label"))), []);
        if (width === 320) {
          const order = await page.evaluate(() => {
            const day = document.querySelector(".own-day"), photo = document.querySelector(".photo-wall");
            return !day || day.getBoundingClientRect().top > photo.getBoundingClientRect().top;
          });
          assert.ok(order, "the photos should precede the invitation to set up a day");
        }
        if (width === 390 || width === 1280) await shot(theme + "-" + width);
      }
    }
    stage = "keyboard and focus restoration";
    await page.setViewportSize({ width: 390, height: 844 });
    const opener = tile.nth(7);
    await opener.focus();
    const top = await opener.evaluate(el => el.getBoundingClientRect().top);
    await page.keyboard.press("Enter");
    await large.locator("img").waitFor();
    await page.keyboard.press("+");
    await scale(150);
    await page.keyboard.press("0");
    await scale(100);
    await page.keyboard.press("ArrowRight");
    await large.getByText(/9 \/ 24/).waitFor();
    await page.keyboard.press("ArrowLeft");
    await large.getByText(/8 \/ 24/).waitFor();
    await page.keyboard.press("Tab");
    assert.ok(await large.evaluate(el => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await large.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.classList.contains("photo-tile"));
    assert.ok(await opener.evaluate(el => el === document.activeElement));
    assert.ok(Math.abs(await opener.evaluate(el => el.getBoundingClientRect().top) - top) <= 1);
    stage = "phone touch swipe, pinch, pan and close";
    await tile.first().tap();
    await large.locator("img").waitFor();
    const canvas = large.locator(".photo-canvas");
    const box = await canvas.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", {
      type, touchPoints: points.map(([x, y], id) => ({ x: x + box.x, y: y + box.y, id: id + 1 })),
    });
    await touch("touchStart", [[260, 160]]);
    await touch("touchMove", [[100, 160]]);
    await touch("touchEnd", []);
    await large.getByText(/2 \/ 24/).waitFor();
    await large.locator("img").waitFor();
    await touch("touchStart", [[145, 180], [205, 180]]);
    await touch("touchMove", [[115, 180], [235, 180]]);
    await touch("touchEnd", []);
    await page.waitForFunction(() => Number(document.querySelector(".photo-scale").innerText.replace("%", "")) > 140);
    await touch("touchStart", [[120, 160]]);
    await touch("touchMove", [[200, 180]]);
    await touch("touchEnd", []);
    await large.getByText(/2 \/ 24/).waitFor();
    await shot("zoom-390");
    await button("还原大小").tap();
    await scale(100);
    await page.setViewportSize({ width: 730, height: 320 });
    await button("放大").tap();
    await scale(150);
    assert.ok(await large.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
    await button("关闭大图").tap();
    await page.setViewportSize({ width: 390, height: 844 });
    await large.waitFor({ state: "detached" });
    stage = "network failure must not leave old photos on the page";
    failure = url => url.pathname === album;
    await button("刷新照片墙").click();
    await button("重新读取照片").waitFor();
    await checkEmpty();
    assert.equal(await tile.count(), 0);
    await button("重新读取照片").click();
    await complete();
    stage = "page failure, retry and earlier month";
    failure = url => url.pathname === album && Number(url.searchParams.get("before")) > 0;
    await button("下一页").click();
    await button("重新读取照片").click();
    await complete();
    assert.equal(await tile.count(), 2);
    await button("上一页").click();
    await complete();
    assert.equal(await tile.count(), 24);
    await older();
    await complete();
    assert.equal(await month.inputValue(), "2024-02");
    assert.equal(await tile.count(), 2);
    stage = "monthly timeline and original words";
    await button("重要节点").click();
    await checkEmpty();
    await button("查看依据").first().click();
    await page.locator(".raw").getByText("把第 0 张色卡放在窗边。").waitFor();
    await page.getByLabel("筛选时光月份").fill("2026-04");
    await button("日记").click();
    await page.getByText("窗边的色卡", { exact: true }).waitFor();
    await button("照片墙").click();
    await complete();
    assert.equal(await month.inputValue(), "2026-04");
    stage = "picture failure and retry";
    failure = url => url.pathname !== album && url.searchParams.get("album") === "true";
    await older();
    const retryTile = wall.getByRole("button", { name: /^重试图片/ });
    await retryTile.click();
    await retryTile.waitFor({ state: "detached" });
    await complete();
    stage = "stale metadata after switching companion";
    const delayed = hold(url => url.pathname === album);
    await newer();
    await pendingRequest(delayed.arrived.promise);
    await switchTo(other);
    await wall.getByText(/这里还没有照片/).waitFor();
    await checkEmpty();
    await release(delayed);
    assert.equal(await tile.count(), 0);
    await checkEmpty();
    stage = "stale bytes after switching companion";
    const bytes = hold(url => url.pathname !== album && url.searchParams.get("album") === "true");
    await switchTo(soul);
    await pendingRequest(bytes.arrived.promise);
    await switchTo(other);
    await wall.getByText(/这里还没有照片/).waitFor();
    await release(bytes);
    await checkEmpty();
    assert.equal(await tile.count(), 0);
    stage = "gallery revalidates after a drawing is deleted in the chat";
    await switchTo(soul);
    await complete();
    const chat = await context.newPage();
    chat.setDefaultTimeout(8000);
    chat.on("pageerror", e => errors.push(e.message));
    const login = chat.waitForResponse(r => r.url().endsWith("/api/access/exchange"));
    await chat.goto(root + "#unlock=" + tickets.shift());
    assert.equal((await login).status(), 200);
    await chat.locator("main").waitFor();
    await chat.goto(root + "#/workbench/" + soul + "/playground");
    const recent = chat.getByRole("button", { name: "看大图，几何习作 13", exact: true });
    const latest = tile.filter({ hasText: "青禾的画作" }).first();
    const saved = await recent.locator("img").getAttribute("src");
    await latest.click();
    await large.locator("img").waitFor();
    const loaded = await large.locator("img").getAttribute("src");
    await recent.click();
    await chat.getByRole("button", { name: "删掉", exact: true }).click();
    await chat.getByRole("button", { name: "确定删掉", exact: true }).click();
    await recent.waitFor({ state: "detached" });
    await large.waitFor({ state: "detached" });
    await complete();
    assert.equal(await wall.getByRole("button", { name: /几何习作 13$/ }).count(), 0);
    assert.equal(await page.evaluate(src => window.pictures.has(src), loaded), false);
    assert.equal(await chat.evaluate(src => window.pictures.has(src), saved), false, "chat must release a deleted drawing");
    stage = "withdrawal clears both views but preserves unsent attachments";
    const mine = chat.getByRole("button", { name: "看大图，色卡 13", exact: true });
    const sent = await mine.locator("img").getAttribute("src");
    const selected = wall.getByRole("button", { name: /色卡 13$/ });
    const holdPhoto = hold(url => url.pathname.endsWith("/" + april.items[1].id) && url.searchParams.get("album") === "true");
    await selected.click();
    await pendingRequest(holdPhoto.arrived.promise);
    await chat.getByRole("button", { name: "改一改再说", exact: true }).last().click();
    await chat.locator(".tray img").waitFor();
    await mine.waitFor({ state: "detached" });
    await selected.waitFor({ state: "detached" });
    await release(holdPhoto);
    await complete();
    assert.equal(await large.count(), 0);
    assert.equal(await selected.count(), 0);
    assert.equal(await chat.evaluate(src => window.pictures.has(src), sent), false);
    assert.ok(await chat.locator(".tray img").evaluate(el => el.naturalWidth > 0 && window.pictures.has(el.src)));
    await chat.goto(root + "#/shared/" + other);
    await chat.waitForFunction(() => window.pictures.size === 1);
    await chat.goto(root + "#/workbench/" + soul + "/playground");
    await chat.locator(".tray img").waitFor();
    assert.ok(await chat.locator(".tray img").evaluate(el => el.naturalWidth > 0 && window.pictures.has(el.src)));
    await chat.close();
    stage = "lock discards cached and late picture bytes";
    await page.setViewportSize({ width: 1280, height: 900 });
    const late = hold(url => url.pathname !== album && url.searchParams.get("album") === "true");
    await older();
    await pendingRequest(late.arrived.promise);
    await button("锁定当前窗口").click();
    await page.getByText("记忆空间已锁定", { exact: true }).waitFor();
    await release(late);
    await checkEmpty();
    assert.equal(await tile.count(), 0);
    assert.deepEqual(errors, []);
    console.log("Passed private gallery, 5 widths x 2 themes, touch, keyboard, focus, retry, dates, cross-tab removal, drafts, late responses and lock.");
  } catch (error) {
    console.error("Failed at", stage, errors);
    const chat = context.pages()[1];
    if (chat) await chat.screenshot({ path: path.join(output, "chat-failure.png") });
    await shot("failure");
    throw error;
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
