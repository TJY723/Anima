// Optional offline browser check. Point PLAYWRIGHT_MODULE at an existing local installation.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")

async function checkLayout(page, width, section) {
  await page.locator('nav [href="#' + section + '"]').click()
  await page.locator("#" + section).waitFor({state: "visible"})
  assert.equal(await page.locator("main>section:visible").count(), 1)
  const overflow = await page.evaluate(() => {
    const nodes = document.querySelectorAll("button, header, main, h1, h2, h3, p, code, .file, figure, nav, td, .command, details, summary, a, .steps>li")
    return Array.from(nodes)
      .filter(node => node.clientWidth && node.scrollWidth - node.clientWidth > 2)
      .map(node => node.tagName)
  })
  assert.deepEqual(overflow, [], section + " " + width + "px, overflowing elements " + overflow)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (section !== "verify") {
    await page.locator(".shot:visible").first().click()
    await page.locator("dialog[open]").waitFor()
    await page.locator("dialog img").evaluate(img => img.decode())
    await page.locator("#actual").click()
    assert.equal(await page.locator("#actual").getAttribute("aria-pressed"), "true")
    if (width < 740) assert.ok(await page.locator("#stage").evaluate(el => el.scrollWidth > el.clientWidth))
    await page.locator("#actual").click()
    await page.keyboard.press("Escape")
    await page.locator("dialog[open]").waitFor({state: "hidden"})
  }
  for (const details of await page.locator("main>section:visible details").all()) {
    await details.locator("summary").click()
    assert.ok(await details.evaluate(node => node.open))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await details.locator("summary").click()
  }
}

async function checkFiles(page, dir) {
  const names = await page.locator("#manifest a").evaluateAll(links => links.map(node => node.getAttribute("href")))
  const links = await page.locator("a[download]").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")))
  assert.equal(names.length, 6)
  assert.equal(new Set(names).size, 6)
  for (const name of links) {
    assert.ok(/^[\w.-]+\.(?:exe|zip|txt|tgz)$/.test(name))
    assert.ok(names.includes(name) || name === "SHA256SUMS.txt")
    assert.ok(fs.lstatSync(path.join(dir, name)).isFile())
  }
  const picker = page.locator("#picker")
  await picker.setInputFiles(names.map(name => path.join(dir, name)))
  await page.locator(".report .ok").nth(5).waitFor({timeout: 45000})
  assert.equal(await page.locator(".report .ok").count(), 6)

  const make = (name, buffer) => ({ name, buffer, mimeType: "application/zip" })
  const plugin = names.find(name => name.startsWith("astrbot_"))
  const original = fs.readFileSync(path.join(dir, plugin))
  const edited = Buffer.from(original)
  edited[11] ^= 1
  await picker.setInputFiles([
    make(plugin, edited), make(plugin, edited.subarray(0, 100)),
    make("unknown.zip", original), make("extra.zip", Buffer.alloc(40)),
  ])
  await page.locator("#report .bad").nth(3).waitFor()
  const report = await page.locator("#report").innerText()
  for (const message of ["大小", "文件名不同", "内容不一致", "不在本版"]) assert.ok(report.includes(message))
  await picker.setInputFiles(Array.from({length: 7}, (_, i) => make("file" + i, Buffer.alloc(20))))
  assert.ok((await page.locator("#report").innerText()).includes("1 至 6"))
}

async function checkCopy(page) {
  await page.locator('nav [href="#server"]').click()
  await page.locator("#server").waitFor({state: "visible"})
  // Exercise both outcomes without writing to the operator's clipboard.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: {writeText: async text => { window.localCopy = text }},
  }))
  const copy = page.locator("#server .command button").first()
  await copy.click()
  assert.equal(await page.evaluate(() => window.localCopy), "sh deploy/start-server.sh")
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => { throw Error("permission denied") }
  })
  await copy.click()
  assert.equal(await page.evaluate(() => window.getSelection().toString()), "sh deploy/start-server.sh")
}

async function run(dir) {
  const browser = await chromium.launch({headless: true})
  try {
    const context = await browser.newContext({colorScheme: "light", acceptDownloads: false, offline: true})
    const page = await context.newPage()
    const errors = []
    page.on("request", req => {
      if (!/^(?:file|data):/.test(req.url())) errors.push("Unexpected external request")
    })
    page.on("pageerror", e => errors.push(e.name))
    page.on("console", msg => { if (msg.type() === "error") errors.push("Browser console error") })
    await page.goto(pathToFileURL(path.join(dir, "START.html")).href)
    await page.locator("#windows").waitFor({state: "visible"})
    for (const width of [1280, 920, 768, 740, 550, 420, 390, 375, 360, 320]) {
      await page.setViewportSize({width, height: width > 740 ? 890 : 812})
      if (width === 740) await page.locator("#theme").click()
      for (const section of ["windows", "dsh", "server", "astrbot", "verify"]) {
        await checkLayout(page, width, section)
      }
    }
    await checkFiles(page, dir)
    await checkCopy(page)
    assert.deepEqual(errors, [])
    console.log("PASS 50 layouts, zoom, navigation, file hashes, corrupted input, copy fallback and offline mode")
  } finally {
    await browser.close()
  }
}

if (!process.argv[2]) throw Error("Provide a trusted local release folder containing START.html")
run(path.resolve(process.argv[2])).catch(err => {
  console.error(err)
  process.exitCode = 1
})
