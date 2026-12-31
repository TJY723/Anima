// Run only with startup_smoke.py's isolated, temporary Windows profile.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const {port, key, shots} = JSON.parse(fs.readFileSync(0, "utf8"))
const origin = "http://127.0.0.1:" + port

async function layout(page, theme) {
  for (const width of [1360, 1121, 960, 901, 840, 768, 390, 360, 320]) {
    await page.setViewportSize({width, height: width > 900 ? 870 : 844})
    const failures = await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      const result = []
      for (const el of document.querySelectorAll(".frame-head,.page-body,.page-body section,.page-body button,.general-status,.general-option")) {
        const rect = el.getBoundingClientRect()
        if (rect.width && (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2))
          result.push(el.tagName + "." + el.classList[0])
      }
      return result
    })
    assert.deepEqual(failures, [], theme + " " + width + " " + failures.join(","))
    if (shots && [1360,390,320,901].includes(width))
      await page.screenshot({path: path.join(shots, theme + "-" + width + ".png"), animations: "disabled"})
  }
}

async function run() {
  const browser = await chromium.launch({headless:true})
  try {
    const page = await browser.newPage({locale:"zh-CN", reducedMotion:"reduce", viewport:{width:1360,height:870}})
    page.setDefaultTimeout(7000)
    const errors = []
    page.on("pageerror", e => errors.push(e.name))
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push("Unexpected external request")
      return route.abort()
    })
    const button = name => page.getByRole("button", {name, exact:true})
    const tab = name => page.locator(".frame-tabs").getByRole("link", {name, exact:true})
    const active = name => page.locator('.frame-tabs a[aria-current="page"]').filter({hasText:name}).waitFor()
    async function checkModels() {
      await page.waitForURL(origin + "/#/settings")
      await page.getByRole("heading", {name:"系统设置", exact:true}).waitFor()
      await active("AI 模型")
      // A fresh profile shows the provider chooser immediately. "添加服务" is for a second service.
      await page.getByRole("group", {name:"模型服务", exact:true}).waitFor()
      await button("填自己的地址").waitFor()
    }
    const auto = page.getByRole("switch", {name:"登录 Windows 后自动启动"})
    const quiet = page.getByRole("switch", {name:"静默启动"})
    const check = async (el, on) => {
      await el.and(page.locator('[aria-checked="' + on + '"]')).waitFor()
    }
    await page.goto(origin + "/#/general")
    await page.locator("summary").click()
    await page.getByLabel("管理令牌", {exact:true}).fill(key)
    await button("打开记忆空间").click()
    await check(auto, false)
    assert.ok(await quiet.isDisabled())
    await auto.click()
    await check(quiet, true)
    await quiet.click()
    await check(quiet, false)
    await page.reload()
    await check(auto, true)
    await check(quiet, false)
    await quiet.click()
    await check(quiet, true)
    await page.locator("[data-sonner-toast]").first().waitFor({state:"hidden", timeout:12000})
    await layout(page, "light")
    await button("深色").click()
    await page.evaluate(() => document.querySelector("main").scrollTop = 0)
    await layout(page, "dark")
    await auto.click()
    await check(auto, false)
    assert.ok(await quiet.isDisabled())
    await tab("AI 模型").click()
    await checkModels()
    // The phone menu is a sheet with the same places as the desktop sidebar.
    await button("更多").click()
    await page.getByRole("dialog").getByRole("button", {name:"系统设置", exact:true}).click()
    await page.waitForURL(origin + "/#/general")
    await check(auto, false)
    await page.setViewportSize({width:1360,height:870})
    await button("浅色").click()
    await tab("AI 模型").click()
    await checkModels()
    // Dummy values stay in the current settings page only. Never submit credentials.
    await button("填自己的地址").click()
    const name = page.getByLabel("名称", {exact:true})
    const secret = page.getByLabel("密钥（没有就留空）", {exact:true})
    await name.fill("临时接口")
    await secret.fill("test-only-draft")
    await tab("备份与用量").click()
    await page.waitForURL(origin + "/#/settings/data")
    await active("备份与用量")
    assert.equal(await secret.count(), 0)
    await page.goBack()
    await name.waitFor()
    assert.equal(await name.inputValue(), "临时接口")
    assert.ok(await secret.inputValue() === "test-only-draft")
    await tab("常规与外观").click()
    await check(auto, false)
    await tab("AI 模型").click()
    await name.waitFor()
    assert.equal(await name.inputValue(), "临时接口")
    await button("取消").click()
    assert.equal(await secret.count(), 0)
    await button("填自己的地址").click()
    assert.equal(await name.inputValue(), "我的模型")
    assert.equal(await secret.inputValue(), "")
    await button("系统设置").click()
    await check(auto, false)
    // Navigate back while the previous route is still entering. The URL,
    // active navigation item and visible controls must always agree.
    for (const motion of ["reduce", "no-preference"]) {
      await page.emulateMedia({reducedMotion:motion})
      for (let attempt = 0; attempt < 5; attempt++) {
        await page.getByRole("button", {name:/DeepSeek Harness/}).click()
        await page.waitForURL(origin + "/#/vessels/dsh")
        await page.keyboard.press("Control+k")
        await page.getByRole("combobox").fill("自启动")
        await page.getByRole("option", {name:"系统设置"}).click()
        await page.waitForURL(origin + "/#/general")
        await page.locator('.nav-general[aria-current="page"]').waitFor()
        await page.getByRole("heading", {name:"系统设置", exact:true}).waitFor()
        await check(auto, false)
      }
    }
    // Re-enter on either side of the old 220 ms exit boundary.
    for (const ms of [193, 206, 217, 222, 232]) {
      await page.getByRole("button", {name:/DeepSeek Harness/}).click()
      await page.waitForURL(origin + "/#/vessels/dsh")
      await page.waitForTimeout(ms)
      await button("系统设置").click()
      await page.waitForURL(origin + "/#/general")
      await page.getByRole("heading", {name:"系统设置", exact:true}).waitFor()
      await check(auto, false)
    }
    assert.deepEqual(errors, [])
    console.log("PASS actual installed settings, quiet toggle, persistence, 15 quick returns via search and settings, 18 layouts")
  } finally {
    await browser.close()
  }
}

run().catch(error => {
  const lines = error.stack?.match(/startup_smoke\.cjs:\d+/g) || []
  console.error(error.name, lines.join(", "), error.code === "ERR_ASSERTION" ? error.message.slice(0,100) : "")
  process.exitCode = 1
})
