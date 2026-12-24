// Called by onboarding_smoke.py with a disposable ticket on stdin, never on the command line.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const { port, remote, key } = JSON.parse(fs.readFileSync(0, "utf8"))
const base = "http://127.0.0.1:" + port
const widths = [1360, 860, 801, 768, 390, 320]

async function layout(page, stage) {
  for (const width of widths) {
    await page.setViewportSize({width, height: 860})
    const failures = await page.locator(".start-body").evaluate(async body => {
      // A theme switch briefly interpolates between the two palettes. Measure the rendered theme.
      await document.fonts.ready
      await Promise.allSettled(body.getAnimations({subtree: true}).filter(a => a instanceof CSSTransition).map(a => a.finished))
      const results = []
      const ctx = document.createElement("canvas").getContext("2d")
      function luminance(color) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
        const [r,g,b] = Array.from(ctx.getImageData(0,0,1,1).data).map(c => {
          const v = c / 255
          return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
        })
        return .2126 * r + .7152 * g + .0722 * b
      }
      for (const button of body.querySelectorAll('button:not(:disabled)')) {
        const box = button.getBoundingClientRect()
        if (!box.width) continue
        if (box.left < -1 || box.right > innerWidth + 1 || button.scrollWidth > button.clientWidth + 2)
          results.push("clipped button")
        if (button.dataset.variant === "default") {
          const style = getComputedStyle(button)
          const fg = luminance(style.color), bg = luminance(style.backgroundColor)
          const contrast = (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)
          if (contrast < 4.5) results.push("primary button contrast " + contrast.toFixed(2) + " " + style.color + "/" + style.backgroundColor)
        }
      }
      for (const title of body.querySelectorAll('[aria-label="人设来源"] strong')) {
        if (title.clientHeight > parseFloat(getComputedStyle(title).lineHeight) * 1.5) results.push("wrapped mode title")
      }
      if (body.scrollWidth > body.clientWidth + 2) results.push("horizontal overflow")
      return results
    })
    assert(!failures.length, stage + " at " + width + "px " + failures.join(", "))
  }
}

async function run() {
  const browser = await chromium.launch({headless: true})
  try {
    const page = await browser.newPage({locale: "zh-CN", colorScheme: "light"})
    page.setDefaultTimeout(9000)
    const errors = []
    page.on("pageerror", error => errors.push(error.name))
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === base) return route.continue()
      errors.push("external request")
      return route.abort()
    })
    const button = name => page.getByRole("button", {name, exact:true})
    await page.goto(base + (remote ? "/" : "/#unlock=" + key))
    if (remote) {
      await page.getByLabel("配对码或管理令牌").fill(key)
      await button("打开记忆空间").click()
    }
    await button("创建并继续").click()
    // New companions start private. Authorize the companion first, then the DSH
    // workspace below. Sharing a preference must not grant either permission.
    await button("稍后继续").click()
    await page.locator(".frame-tabs").getByRole("link", {name:"设置", exact:true}).click()
    const permission = page.getByRole("switch", {name:/可读「关于我」/})
    await permission.waitFor()
    assert.equal(await permission.getAttribute("aria-checked"), "false")
    await permission.click()
    await page.getByText(/已允许.*读取「关于我」/).waitFor()
    await button("系统设置").click()
    await button("新手引导").click()
    await page.locator(".model-cards").waitFor()
    await layout(page, "model")
    await button("以后再接").click()
    await button("喜欢举例").click()
    await button("存入「关于我」并继续").click()
    await button("连接 DeepSeek Harness").click()
    // The source checkout, like a remote server, offers the tarball as a download.
    await button("下载 DSH 插件").waitFor()
    await layout(page, "install")
    await button("已安装，选择角色").click()
    const warning = page.getByText(/刚才的偏好在「关于我」/)
    await warning.waitFor()
    await layout(page, "choose")
    await button("切换主题").click()
    await layout(page, "choose after switching theme")
    const shared = page.getByRole("switch", {name:/也能读取/})
    assert.equal(await shared.getAttribute("aria-checked"), "false")
    await shared.click()
    await warning.waitFor({state:"hidden"})
    await button("生成一次性连接码").click()
    await button("显示 DSH 连接码").waitFor()
    await layout(page, "pair")
    assert.equal(await button("查看连接结果").count(), 0)
    await button("显示 DSH 连接码").click()
    const code = await page.getByLabel("DSH 一次性连接码").inputValue()
    assert(code.startsWith("Anima1|" + base + "|adp_"))
    const workspace = "1".repeat(64)
    const res = await page.request.post(base + "/api/access/dsh", {
      data: {workspace}, headers: {"X-Anima-Client": "qa", "X-Anima-Pairing": code.split("|")[2]}
    })
    assert.equal(res.status(), 200)
    const token = (await res.json()).token
    await button("查看连接结果").click()
    await page.getByText("已配对，等待新对话").waitFor()
    assert.equal(await page.getByText(/recall_memory|目前可在本机使用/).count(), 0)
    const read = await page.request.post(base + "/api/v1/dsh/recall", {
      data: {workspace, message:"我喜欢怎样学习？"}, headers: {Authorization: "Bearer " + token}
    })
    assert.equal(read.status(), 200)
    assert((await read.json()).context.includes("具体的例子"))
    await page.getByText("已返回 1 条记忆", {exact:true}).waitFor()
    await layout(page, "receipt")
    await button("管理连接").click()
    await button("撤销授权").waitFor()
    assert.deepEqual(errors, [])
    console.log("PASS", remote ? "remote" : "desktop", widths.length * 6, "layouts, pairing, permissions, real recall and receipt")
  } finally { await browser.close() }
}
run().catch(e => {
  const lines = e.stack?.match(/onboarding_smoke\.cjs:\d+/g) || []
  console.error(e.name, e.message.split("\n")[0].replace(/(?:ad[hp]_|unlock=).*/g, "[redacted]"), lines.join(", "))
  process.exitCode = 1
})
