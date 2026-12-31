// Called only by continuity_smoke.py. Temporary credentials arrive on stdin, never in a URL log.
const fs = require("node:fs")
const path = require("node:path")
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const { port, key, second, sid, other, token, tag, out, record, spec } = JSON.parse(fs.readFileSync(0, "utf8"))
const base = "http://127.0.0.1:" + port
const mode = process.argv[2] || "desktop"
const mobile = mode === "mobile"
const chat = (id) => "workbench/" + id + "/playground"
const home = (id) => "me/" + id
const dest = (name) => path.join(out, mode + "-" + name)
async function qq(message, reply) {
  const resp = await fetch(base + "/api/v1/astrbot/" + (reply ? "capture" : "recall"), {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({
      platform: "qq",
      adapter_id: "offline",
      audience: "dm",
      sender_tag: tag,
      message,
      ...(reply ? { reply, message_id: "inbound-1", conversation_id: "dm1" } : {}),
    }),
  })
  assert.equal(resp.status, reply ? 201 : 200)
  return resp.json()
}
async function run() {
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL })
  try {
    await exercise(browser)
  } finally {
    await browser.close()
  }
}

async function exercise(browser) {
  const errors = []
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const ctx = await browser.newContext({
    viewport,
    locale: "zh-CN",
    ...(record && { recordVideo: { dir: out, size: { width: 1440, height: 900 } } }),
    reducedMotion: "reduce",
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: mobile ? "dark" : "light",
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on("pageerror", (e) => errors.push(e.name))
  await page.context().route("**/*", (r) => {
    if (new URL(r.request().url()).origin === base) return r.continue()
    errors.push("external request")
    return r.abort()
  })
  const go = (route) => page.goto(base + "/#/" + route)
  const btn = (name) => page.getByRole("button", { name, exact: true })
  const write = page.locator(".chat-dock textarea")
  const box = page.getByRole("checkbox", { name: /换到 QQ 也能接着聊/ })
  const snap = async (name) => {
    if (!out) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: dest(name + ".png"), animations: "disabled" })
    fs.writeFileSync(dest(name + ".txt"), await page.locator("body").ariaSnapshot())
  }
  const sent = async (message, response) => {
    await write.fill(message)
    await btn("发送").click()
    if (response) await done(response)
  }
  const done = async (text) => {
    await btn("停下，先不说了").waitFor({ state: "hidden" })
    await page.getByRole("log").locator("article").last().getByText(text, { exact: false }).last().waitFor()
  }
  const toggle = async (value) => {
    await go("vessels/astrbot")
    await box.waitFor()
    assert.equal(await box.isChecked(), !value)
    const saved = page.waitForResponse(
      (r) => r.url().includes("/api/astrbot/links/") && r.request().method() === "PATCH",
    )
    // Controlled checkbox. The checked state comes from the successful server response.
    await box.click()
    assert.equal((await saved).status(), 200)
    await page.locator(".handoff input" + (value ? ":checked" : ":not(:checked)")).waitFor()
    assert.equal(await box.isChecked(), value)
  }
  const drawer = page.getByRole("dialog")
  const receipt = async () => {
    await page
      .getByRole("log")
      .locator("article")
      .last()
      .getByRole("button", { name: /看看这句话凭什么这么说/ })
      .click()
    await drawer.waitFor()
  }
  const close = async () => {
    await page.keyboard.press("Escape")
    await drawer.waitFor({ state: "hidden" })
  }
  const layouts = async (step, scope) => {
    const original = page.viewportSize()
    for (const [width, height] of [
      [1440, 900],
      [1280, 720],
      [768, 1024],
      [390, 844],
      [360, 800],
      [320, 740],
      [720, 450],
      [360, 430],
    ]) {
      await page.setViewportSize({ width, height })
      const bad = await scope.evaluate(async (root, step) => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        await Promise.allSettled(
          root
            .getAnimations({ subtree: true })
            .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
            .map((a) => a.finished),
        )
        const bad = []
        if (document.documentElement.scrollWidth > innerWidth + 1 || root.scrollWidth > root.clientWidth + 2)
          bad.push("overflow")
        for (const el of root.querySelectorAll("button, textarea")) {
          const r = el.getBoundingClientRect()
          if (!r.width || !r.height) continue
          const name = (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 12)
          if (r.left < -1 || r.right > innerWidth + 1) bad.push("clipped " + name)
          if (
            step === "dock" &&
            (el.matches("textarea") || name === "发送") &&
            (r.bottom > innerHeight + 1 || r.top < 0)
          )
            bad.push("offscreen " + name)
        }
        return bad
      }, step)
      assert.deepEqual(bad, [], step + " " + width + "x" + height + " " + bad)
    }
    await page.setViewportSize(original)
    console.log("PASS 8 layouts", step)
  }
  try {
    await page.goto(base + "/#unlock=" + key)
    await page.waitForFunction(() => !location.hash.includes("unlock="))
    await go(home(sid))
    await page.locator(".resume h2").waitFor()
    if (mobile) {
      await page.setViewportSize({ width: 1360, height: 844 })
      await btn("切换主题").click()
      await page.locator("html.dark").waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
    }
    if (mobile) {
      await go("general")
      await page.locator('button[data-size="large"]').click()
      await page.locator('html[data-text="large"]').waitFor()
      await go(home(sid))
      await page.locator(".resume h2").waitFor()
    }
    await snap("home")
    await layouts("home", page.locator(".resume"))
    await btn("聊第一句").click()
    await write.waitFor()
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA")
    await write.fill("相机的故事，".repeat(45) + "rain".repeat(48))
    await layouts("dock", page.locator(".chat-dock"))
    await write.fill("只给潮汐的草稿")
    await write.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })
    assert.equal(await write.inputValue(), "只给潮汐的草稿")
    await go(chat(other))
    await page.getByLabel("对晚风说").waitFor()
    assert.equal(await write.inputValue(), "")
    await go(chat(sid))
    await page.getByLabel("对潮汐说").waitFor()
    assert.equal(await write.inputValue(), "只给潮汐的草稿")
    await write.clear()
    console.log("PASS home, focus, IME and private drafts")
    await toggle(true)
    await snap("connection")
    await go(chat(sid))
    await sent("给摄影展想三个选题", "街角旧书店")
    const picked = await qq("就第二个，继续")
    assert.ok(picked.context.includes("雨后橱窗"))
    assert.ok(!picked.context.includes("街角旧书店"))
    await qq(spec.qq_request, spec.qq_reply)
    await go(home(sid))
    await btn("继续聊").waitFor()
    await snap("resume")
    await btn("继续聊").click()
    await write.waitFor()
    const prefix = await write.inputValue()
    assert.ok(prefix.startsWith("接着 QQ 的"))
    await sent(prefix + "选第三个", "试试低机位")
    await page
      .getByRole("log")
      .getByRole("button", { name: /接着 QQ 的话题/ })
      .click()
    await drawer.getByText("你选的").waitFor()
    assert.equal(await drawer.locator(".along li").count(), 1)
    assert.ok((await drawer.locator(".along li").innerText()).includes("低机位"))
    await snap("handoff")
    const peer = await page.context().newPage()
    peer.on("pageerror", (e) => errors.push(e.name))
    peer.setDefaultTimeout(6500)
    await peer.goto(base + "/#unlock=" + second)
    await peer.waitForFunction(() => !location.hash.includes("unlock="))
    await peer.goto(base + "/#/" + chat(sid))
    await peer
      .getByRole("log")
      .getByRole("button", { name: /接着 QQ 的话题/ })
      .click()
    await peer.locator(".along li").waitFor()
    await page.bringToFront()
    await drawer.getByRole("button", { name: /清掉这条线索/ }).click()
    await drawer.getByRole("heading", { name: /接着 QQ 的话题/ }).waitFor({ state: "hidden" })
    await peer.locator(".along li").waitFor({ state: "hidden" })
    await peer.close()
    await close()
    console.log("PASS web -> simulated QQ -> web, ordered single selection, clear across two windows")
    await toggle(false)
    assert.ok(!(await qq("就第二个，继续")).context.includes("雨后橱窗"))
    await go(chat(sid))
    await sent("聊聊摄影展开幕的安排", "周三去")
    await receipt()
    await layouts("receipt", drawer)
    await close()
    await page
      .waitForFunction(
        () => document.activeElement?.getAttribute("aria-label")?.includes("看看这句话凭什么这么说"),
        null,
        { timeout: 1800 },
      )
      .catch(() => {
        throw Error("Focus was not restored to the receipt opener")
      })
    await page.keyboard.press("Enter")
    await drawer.waitFor()
    await btn("改正").click()
    await drawer.locator("textarea").fill("摄影展周五开幕")
    await snap("edit")
    await btn("保存").click()
    await btn("让 TA 重答这句").click()
    await done("周五去")
    await btn("撤销记忆修改").click()
    await page.getByText(/记忆已经改回去了/).waitFor()
    await snap("undo")
    await btn("好了").click()
    await receipt()
    await drawer
      .getByText(/摄影展周三开幕/)
      .first()
      .waitFor()
    await btn("这次不用").click()
    await btn("不用这条，重新回答").click()
    await done("还没定下时间")
    await sent("聊聊摄影展开幕的安排", "周三去")
    console.log("PASS edit, reanswer, undo and skip once")
    await sent("稍等一下")
    await btn("停下，先不说了").click()
    assert.equal(await write.inputValue(), "稍等一下")
    await write.clear()
    await btn("会保存").click()
    await page.getByRole("menuitemradio", { name: /这段不保存/ }).click()
    await sent("这段话只在这里", "我听着")
    await snap("temporary")
    await page.reload()
    await page
      .getByRole("log")
      .getByText(/周三去/)
      .last()
      .waitFor()
    assert.equal(await page.getByText("这段话只在这里").count(), 0)
    await snap("chat")
    assert.deepEqual(errors, [])
    console.log("PASS stop, temporary conversation, reload, no page errors, browser", browser.version())
  } catch (e) {
    if (!page.url().includes("unlock=")) await snap("failure")
    throw e
  } finally {
    await ctx.close()
  }
}
run().catch((e) => {
  console.error(e.message.replaceAll(key, "[ticket]").replaceAll(second, "[ticket]").replaceAll(token, "[test token]"))
  process.exitCode = 1
})
