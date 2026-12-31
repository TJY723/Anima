const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { root, soul, other, tickets, question, second, original, answer, memory, count, output } = JSON.parse(fs.readFileSync(0, "utf8"));
const changed = "书柜里的画册封面画了一只紫色的鲸鱼。";
const draft = "本窗口的草稿，还没写完。";
const withdrawn = "撤回样本，稍后从另一个窗口收回。";
const elsewhere = "在旧页阅读时另一端保存的新一轮。";
const afterSwitch = "切换伙伴后才到的新一轮。";
const errors = [];
const button = (tab, name) => tab.getByRole("button", { name, exact: true });
const field = tab => tab.locator(".chat-field textarea");
const articles = tab => tab.locator(".chat-log article");
const line = (tab, text) => tab.locator(".chat-log").getByText(text, { exact: true });
const dialog = tab => tab.getByRole("dialog", { name: "这句话的依据" });
const endpoint = (id = soul) => "/api/souls/" + id + "/conversation";
const isRead = (id = soul) => response => new URL(response.url()).pathname === endpoint(id);
const pageURL = id => root + "#/workbench/" + id + "/playground";
const screenshot = (tab, name) => tab.screenshot({ path: path.join(output, name + ".png") });

// Wait beyond the 160 ms foreground coalescing interval when checking a negative assertion.
async function quiet(tab) {
  await tab.waitForTimeout(410);
}
async function settle(tab) {
  await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function open(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 880 }, reducedMotion: "reduce" });
  const tab = await context.newPage();
  tab.setDefaultTimeout(9500);
  const reads = [], writes = [];
  tab.on("pageerror", e => errors.push(e.message));
  tab.on("request", req => {
    const url = new URL(req.url());
    if (!url.protocol.startsWith("http")) return;
    if (url.origin !== new URL(root).origin) errors.push("Unexpected external request");
    if (url.pathname === endpoint()) reads.push(url.search);
    if (url.pathname.includes("/souls/") && req.method() !== "GET") writes.push(url.pathname.split("/").at(-1));
  });
  tab.on("response", response => {
    if (response.status() >= 400) errors.push(new URL(response.url()).pathname + " " + response.status());
  });
  const login = tab.waitForResponse("**/api/access/exchange");
  await tab.goto(root + "#unlock=" + tickets.shift());
  assert.equal((await login).status(), 200);
  await tab.locator(".frame-tabs").waitFor();
  const first = tab.waitForResponse(isRead());
  await tab.goto(pageURL(soul));
  const page = await (await first).json();
  assert.equal(page.lines.at(-1).id, answer);
  assert.equal(page.lines.length, 40);
  assert.equal(page.more, true);
  await line(tab, question).waitFor();
  await button(tab, "发送").waitFor();
  await tab.evaluate(() => document.fonts.ready);
  await quiet(tab);
  return { tab, reads, writes };
}
async function menu(tab, name) {
  await button(tab.locator(".frame-slot"), "更多").click();
  await tab.getByRole("menuitem", { name, exact: true }).click();
}
async function manual(tab) {
  const read = tab.waitForResponse(isRead());
  await menu(tab, "更新对话");
  const response = await read;
  assert.equal(response.status(), 200);
  assert.equal(response.request().method(), "GET");
  const page = await response.json();
  await settle(tab);
  return page;
}
async function bottom(tab) {
  await tab.locator("main").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await settle(tab);
  const distance = await tab.locator("main").evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  assert.ok(Math.abs(distance) < 3, "Expected to be at the newest messages");
}
// Generate realistic foreground event bursts without depending on an OS window manager in headless mode.
async function foreground(view, expected = 1) {
  const { tab, reads } = view;
  const start = reads.length;
  const response = expected ? tab.waitForResponse(isRead()) : undefined;
  const visible = await tab.evaluate(() => {
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
    }
    return !document.hidden;
  });
  assert.ok(visible);
  if (response) assert.equal((await response).status(), 200);
  await quiet(tab);
  assert.equal(reads.length - start, expected, "Foreground events must merge and respect ongoing work or reading position");
}
async function close(tab) {
  await tab.keyboard.press("Escape");
  await dialog(tab).waitFor({ state: "hidden" });
}
async function receipt(tab) {
  await menu(tab, "依据和纠错");
  await dialog(tab).waitFor();
  return dialog(tab);
}
async function editSource(reader, writer) {
  const sheet = await receipt(writer);
  await sheet.getByText(original, { exact: true }).waitFor();
  await sheet.getByText("改正", { exact: true }).click();
  await sheet.locator(".fix textarea").fill(changed);
  await button(sheet, "保存").click();
  await button(sheet, "撤销").waitFor();
  const corrected = (await manual(reader)).lines.at(-1);
  assert.equal(corrected.id, answer);
  const basis = corrected.receipt.memories.find(m => m.id === memory);
  assert.equal(basis.content, changed);
  assert.equal(basis.corrected, true);
  const current = await receipt(reader);
  await current.getByText(changed, { exact: true }).waitFor();
  assert.equal(await current.getByText(original, { exact: true }).count(), 0);
  await current.evaluate(el => Promise.allSettled(el.getAnimations().map(animation => animation.finished)));
  await screenshot(reader, "corrected-source");
  await close(reader);
  await button(sheet, "撤销").click();
  await sheet.getByText("已经改回去了。", { exact: true }).waitFor();
  await close(writer);
  const restored = (await manual(reader)).lines.at(-1);
  assert.equal(restored.receipt.memories.find(m => m.id === memory).content, original);
}
async function heldRoute(tab, match) {
  let resolve, release, delivered, request;
  const reached = new Promise(ready => { resolve = ready; });
  const resume = new Promise(ready => { release = ready; });
  const done = new Promise(ready => { delivered = ready; });
  const hold = async route => {
    if (request) return route.continue();
    request = route.request();
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      assert.equal(response.status(), 200);
      resolve();
      await resume;
      await route.fulfill({ response });
    } catch (error) {
      errors.push(new URL(request.url()).pathname + " " + error.message);
      await route.abort().catch(() => {});
    } finally { delivered(); }
  };
  // Keep the interception registered until delivery. Disabling the last route while it is waiting
  // lets the browser issue it immediately and makes a later fulfill impossible.
  await tab.route(match, hold);
  return {
    async ready() {
      let timer;
      try {
        await Promise.race([reached, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("The delayed request was not received")), 9500);
        })]);
      } finally { clearTimeout(timer); }
    },
    async finish() {
      const received = tab.waitForResponse(response => response.request() === request);
      release();
      await done;
      const response = await received;
      assert.equal(await response.finished(), null);
      await tab.unroute(match, hold);
      await settle(tab);
    },
  };
}
async function send(view, words, hold = false) {
  const tab = view.tab;
  await field(tab).fill(words);
  const match = "**/api/souls/" + soul + "/simulate/stream";
  const gate = hold && await heldRoute(tab, match);
  const saved = tab.waitForResponse(match);
  await button(tab, "发送").click();
  if (gate) {
    await gate.ready();
    try {
      await button(tab, "停下，先不说了").waitFor();
      await foreground(view, 0);
    } finally { await gate.finish(); }
  }
  const response = await saved;
  assert.equal(response.status(), 200);
  await response.finished();
  await button(tab, "发送").waitFor();
  await articles(tab).last().filter({ hasText: words }).waitFor();
  assert.equal(await articles(tab).last().getAttribute("data-state"), "done");
}
async function withdraw(tab) {
  const sheet = await receipt(tab);
  await sheet.locator("blockquote").filter({ hasText: withdrawn }).waitFor();
  await button(sheet, "收回这一轮").click();
  const removed = tab.waitForResponse("**/api/souls/" + soul + "/conversation/withdraw");
  await button(sheet, "收回").click();
  assert.equal((await removed).status(), 200);
  await line(tab, withdrawn).waitFor({ state: "detached" });
  await close(tab);
}
async function compose(tab) {
  await field(tab).fill(draft);
  const png = await tab.evaluate(() => {
    const icon = document.createElement("canvas");
    icon.width = 64; icon.height = 64;
    const ctx = icon.getContext("2d");
    ctx.fillStyle = "#386d67"; ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = "#f5c570"; ctx.fillRect(10, 10, 44, 44);
    return icon.toDataURL().split(",")[1];
  });
  await tab.locator('input[aria-label="选图片"]').setInputFiles({
    name: "合成附件.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  const image = tab.locator(".tray img");
  await image.waitFor();
  await image.evaluate(img => img.decode());
  await field(tab).focus();
  await field(tab).evaluate(el => el.setSelectionRange(2, 6));
  return image.getAttribute("src");
}
async function unsent(tab, src) {
  assert.equal(await field(tab).inputValue(), draft);
  assert.deepEqual(await field(tab).evaluate(el => [el.selectionStart, el.selectionEnd]), [2, 6]);
  assert.equal(await tab.locator(".tray img").getAttribute("src"), src);
  assert.ok(await tab.locator(".tray img").evaluate(img => img.naturalWidth > 0));
}
async function mutateRead(tab, change) {
  // No editor replaces a saved raw answer in place. Preserve the real API IDs, only alter the requested fields.
  await tab.route(url => url.pathname === endpoint(), async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const page = await response.json();
    const last = page.lines.at(-1);
    assert.equal(last.id, answer);
    change(last);
    await route.fulfill({ response, json: page });
  }, { times: 1 });
  const latest = (await manual(tab)).lines.at(-1);
  assert.equal(latest.id, answer);
  return latest;
}
async function sameID(tab) {
  const prior = await mutateRead(tab, row => { row.receipt = null; });
  assert.equal(prior.receipt, null);
  await line(tab, prior.content).waitFor();
  assert.equal(await articles(tab).last().getByRole("button", { name: /^依据 / }).count(), 0);
  const sheet = await receipt(tab);
  await sheet.getByText("这一轮没有留下依据。", { exact: true }).waitFor();
  assert.equal(await sheet.locator(".receipt-memory").count(), 0);
  await close(tab);
  const replacement = "服务端修订了这一句，消息编号不变。";
  await mutateRead(tab, row => { row.content = replacement; });
  await line(tab, replacement).waitFor();
  assert.equal(await line(tab, prior.content).count(), 0);
  await articles(tab).last().getByRole("button", { name: /^依据 / }).waitFor();
  await manual(tab);
  await line(tab, prior.content).waitFor();
}
async function scrollUp(tab) {
  await tab.locator("main").evaluate(el => { el.scrollTop = 0; });
  await settle(tab);
}
async function older(tab) {
  const next = tab.waitForResponse(r => isRead()(r) && new URL(r.url()).searchParams.has("before"));
  await button(tab, "更早的对话").click();
  const response = await next;
  assert.equal(response.status(), 200);
  const page = await response.json();
  await settle(tab);
  return page;
}
async function paging(view, remote) {
  const tab = view.tab;
  await scrollUp(tab);
  const anchor = line(tab, "图册记录 028。");
  await anchor.waitFor();
  const pos = () => anchor.evaluate(el => el.getBoundingClientRect().top);
  const start = await pos();
  const past = await older(tab);
  assert.equal(past.lines.length, 41);
  assert.equal(await articles(tab).count(), 40);
  const position = await pos();
  console.log("older page anchor", start, position);
  assert.ok(Math.abs(position - start) < 4, "Loading older messages shifted the reading line");
  await send(remote, elsewhere);
  await foreground(view, 0);
  assert.ok(Math.abs(await pos() - position) < 4);
  assert.equal(await line(tab, elsewhere).count(), 0);
  await screenshot(tab, "older-position");
  // The other window appended a pair. The next page's anchor must be rejected instead of joining a stale offset.
  await scrollUp(tab);
  await older(tab);
  await tab.getByText(/记录在别处变动了/).waitFor();
  assert.equal(await articles(tab).count(), 40);
  await manual(tab);
  await line(tab, elsewhere).waitFor();
  assert.equal(await articles(tab).count(), 40);
  await scrollUp(tab);
  await older(tab);
  await line(tab, "图册记录 001。").waitFor();
  const rows = await articles(tab).allTextContents();
  assert.equal(rows.length, count + 2);
  for (let i = 1; i <= count; i++) {
    for (const prefix of ["图册记录 ", "归档编号 "]) {
      const text = prefix + String(i).padStart(3, "0") + "。";
      assert.equal(rows.filter(s => s.includes(text)).length, 1, text);
    }
  }
  assert.equal(await button(tab, "更早的对话").count(), 0);
}
async function switchTwice(view, remote) {
  const tab = view.tab;
  const oldFirst = await heldRoute(tab, url => url.pathname === endpoint());
  await menu(tab, "更新对话");
  await oldFirst.ready();
  await tab.goto(pageURL(other));
  await line(tab, second).waitFor();
  assert.equal(await field(tab).inputValue(), "");
  assert.equal(await line(tab, question).count(), 0);
  await field(tab).fill("微光的独立草稿");
  const oldOther = await heldRoute(tab, url => url.pathname === endpoint(other));
  await menu(tab, "更新对话");
  await oldOther.ready();
  try {
    await send(remote, afterSwitch);
    await tab.goto(pageURL(soul));
    await line(tab, afterSwitch).waitFor();
  } finally {
    await oldOther.finish();
    await oldFirst.finish();
  }
  await quiet(tab);
  assert.equal(await line(tab, second).count(), 0);
  assert.equal(await line(tab, afterSwitch).count(), 1);
  assert.equal(await field(tab).inputValue(), draft);
}
async function offline(view) {
  const { tab, writes } = view;
  const before = [...writes];
  const status = tab.locator(".chat-note").filter({ hasText: "没能核对最新的对话" });
  await tab.context().setOffline(true);
  try {
    await menu(tab, "更新对话");
    await status.waitFor();
    await line(tab, afterSwitch).waitFor();
    assert.equal(await field(tab).inputValue(), draft);
    await screenshot(tab, "offline-retry");
    await scrollUp(tab);
  } finally { await tab.context().setOffline(false); }
  await quiet(tab);
  const retry = tab.waitForResponse(isRead());
  await button(status, "更新对话").click();
  assert.equal((await retry).request().method(), "GET");
  await status.waitFor({ state: "hidden" });
  assert.equal(await field(tab).inputValue(), draft);
  assert.deepEqual(writes, before);
}
async function run() {
  const browser = await chromium.launch(process.env.BROWSER_BIN
    ? { executablePath: process.env.BROWSER_BIN } : fs.existsSync(chromium.executablePath()) ? {} : { channel: "chrome" });
  let reader, writer, step = "open";
  try {
    const view = await open(browser, 1280);
    reader = view.tab;
    const remote = await open(browser, 390);
    writer = remote.tab;
    step = "same answer, real source edit and undo";
    await editSource(reader, writer);
    console.log("PASS real memory change and undo");
    step = "draft, attachment, busy and foreground burst";
    const src = await compose(reader);
    assert.ok(src?.startsWith("blob:"));
    await bottom(reader);
    await send(remote, withdrawn, true);
    // Leaving the tail before a background response arrives must preserve the page we started reading.
    const background = await heldRoute(reader, url => url.pathname === endpoint());
    const pulse = foreground(view);
    await background.ready();
    await scrollUp(reader);
    await background.finish();
    await pulse;
    assert.equal(await line(reader, withdrawn).count(), 0);
    assert.equal(await reader.locator("main").evaluate(el => el.scrollTop), 0);
    await bottom(reader);
    await foreground(view);
    await line(reader, withdrawn).waitFor();
    await unsent(reader, src);
    assert.equal(await field(writer).inputValue(), "");
    await screenshot(reader, "unsent-after-refresh");
    step = "actual server withdrawal";
    await withdraw(writer);
    const refreshed = await manual(reader);
    assert.ok(refreshed.lines.every(row => row.content !== withdrawn));
    assert.equal(await line(reader, withdrawn).count(), 0);
    await unsent(reader, src);
    console.log("PASS busy, coalescing, draft, selection, attachment and server withdrawal");
    step = "same ID content and receipt changes";
    await sameID(reader);
    step = "tab reload";
    await reader.reload();
    await line(reader, question).waitFor();
    assert.equal(await field(reader).inputValue(), draft);
    assert.equal(await reader.locator(".tray img").count(), 0);
    console.log("PASS changed answer, missing receipt and reload without file persistence");
    step = "read position and overlapping pages";
    await paging(view, remote);
    console.log("PASS reading position, concurrent insert detection and complete pagination");
    step = "delayed A to B to A";
    await switchTwice(view, remote);
    console.log("PASS delayed responses across two switches");
    step = "offline read-only retry";
    await offline(view);
    assert.deepEqual(view.writes, []);
    assert.equal(remote.writes.filter(w => w === "stream").length, 3);
    assert.equal(remote.writes.filter(w => w === "withdraw").length, 1);
    assert.equal(remote.writes.filter(w => w === "pictures").length, 0);
    step = "lock and reopen";
    const final = await heldRoute(reader, url => url.pathname === endpoint());
    await menu(reader, "更新对话");
    await final.ready();
    await button(reader, "锁定当前窗口").click();
    await reader.getByText("记忆空间已锁定", { exact: true }).waitFor();
    await final.finish();
    await reader.getByText("记忆空间已锁定", { exact: true }).waitFor();
    assert.equal(await articles(reader).count(), 0);
    assert.equal(await reader.evaluate(() => !!sessionStorage.getItem("anima.private.drafts.v1")), false);
    await reader.goto(root + "?reopen=1#unlock=" + tickets.shift());
    await reader.locator(".frame-tabs").waitFor();
    await reader.goto(root + "?reopen=1#/workbench/" + soul + "/playground");
    await line(reader, afterSwitch).waitFor();
    assert.equal(await field(reader).inputValue(), "");
    await line(writer, afterSwitch).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS two windows on one service, offline retry, lock and reopen");
  } catch (error) {
    console.error("Failure at", step, error, errors);
    for (const [name, tab] of [["reader", reader], ["writer", writer]]) {
      if (!tab || tab.isClosed()) continue;
      console.error(name, (await tab.locator("body").ariaSnapshot()).slice(-1250));
      await screenshot(tab, name + "-failure");
    }
    process.exitCode = 1;
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
