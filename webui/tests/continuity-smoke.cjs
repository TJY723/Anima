// Synthetic QQ traffic stays on the same temporary loopback service as the WebUI.
const fs = require("node:fs")
const path = require("node:path")
const assert = require("node:assert/strict")
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright")
const { root, sid, other, tickets, token, tag, out } = JSON.parse(fs.readFileSync(0,"utf8"))
const base = new URL(root).origin
const [key, peer, thirdKey] = tickets
const home = id => base + "/#/me/" + id
const chat = id => base + "/#/workbench/" + id + "/playground"
const dest = name => path.join(out,name)
async function qq(message, reply, id) {
  const resp = await fetch(base + "/api/v1/astrbot/" + (reply ? "capture" : "recall"), {
    method:"POST",headers:{"content-type":"application/json",Authorization:"Bearer "+token},
    body:JSON.stringify({platform:"qq",adapter_id:"offline",audience:"dm",sender_tag:tag,message,
      ...(reply?{reply,message_id:id,conversation_id:"dm1"}:{})}),
  })
  assert.equal(resp.status,reply?201:200)
  return resp.json()
}
async function run() {
  await qq("给摄影展想三个构图方案","1. 平视\n2. 俯拍\n3. 低机位","options1")
  await qq("确认接续到 网页：陶艺釉色","未分享的私话。","ceramics1")
  const browser = await chromium.launch(process.env.BROWSER_BIN ? {executablePath:process.env.BROWSER_BIN} : {channel:"chrome"})
  const ctx = await browser.newContext({viewport:{width:1440,height:900},locale:"zh-CN",reducedMotion:"reduce"})
  const errors = []
  await ctx.route("**/*",route=>{
    if(new URL(route.request().url()).origin===base) return route.continue()
    errors.push("external request")
    return route.abort()
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(12000)
  page.on("pageerror",e=>errors.push(e.name+" "+e.message.slice(0,90)))
  const open = async (tab, ticket) => {
    await tab.goto(base+"/#unlock="+ticket)
    await tab.waitForFunction(()=>!location.hash.includes("unlock="))
    await tab.goto(home(sid))
    await tab.locator(".resume h2").waitFor()
  }
  const btn = (name, tab=page)=>tab.getByRole("button",{name,exact:true})
  const snap = async (name, tab=page) => {
    await tab.evaluate(()=>document.fonts.ready)
    await tab.screenshot({path:dest(name+".png"),animations:"disabled"})
  }
  const layouts = async (name,scope) => {
    const original=page.viewportSize()
    for(const [width,height] of [[1440,900],[1280,720],[768,1024],[390,844],[320,740]]){
      await page.setViewportSize({width,height})
      if (name === "dark-grant") await scope.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}))
      const issues=await scope.evaluate(async el=>{
        await document.fonts.ready
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
        await Promise.allSettled(el.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished))
        const bad=[]
        if(document.documentElement.scrollWidth>innerWidth+1||el.scrollWidth>el.clientWidth+2)bad.push("overflow")
        for (const b of el.querySelectorAll("button, select")) {
          const r=b.getBoundingClientRect()
          if(!r.width||!r.height)continue
          if(r.left< -1||r.right>innerWidth+1)bad.push("clipped "+(b.innerText||"").slice(0,12))
          if(el.classList.contains("resume")&&r.height<43.5)bad.push("small target "+b.tagName)
        }
        return bad
      })
      assert.deepEqual(issues,[],name+" "+width+" "+issues)
      if([1440,390,320].includes(width)) await snap(name+"-"+width)
    }
    await page.setViewportSize(original)
    console.log("PASS responsive layout",name)
  }
  const field=page.locator(".chat-dock textarea")
  const send=async(message,expected)=>{
    await field.fill(message)
    await btn("发送").click()
    await page.getByRole("log").locator("article").last().getByText(expected,{exact:false}).last().waitFor()
  }
  const drawer=page.getByRole("dialog")
  const receipt=async()=> {
    await page.getByRole("log").locator("article").last().getByRole("button",{name:/接着 QQ 的话题/}).click()
    await drawer.waitFor()
  }
  const close=async()=>{await page.keyboard.press("Escape");await drawer.waitFor({state:"hidden"})}
  try {
    await open(page,key)
    const box=page.locator(".resume")
    await box.getByText(/上次聊到陶艺釉色/).waitFor()
    await btn("查看和清除线索").click()
    await box.getByText(/时只带话题名称/).waitFor()
    assert(!((await box.innerText()).includes("未分享的私话")))
    await layouts("topic-preview",box)
    await box.getByRole("combobox").selectOption({index:1})
    await btn("查看和清除线索").click()
    await box.locator(".along li").last().waitFor()
    assert.equal(await box.locator(".along li").count(),3)
    await layouts("list-preview",box)
    await btn("继续聊").click()
    await field.waitFor()
    const prefix=await field.inputValue()
    assert.equal(prefix,"接着 QQ 的摄影展构图，")
    assert.equal(await page.evaluate(()=>JSON.stringify(sessionStorage).includes("摄影展构图")),false)
    await send(prefix+"我觉得第二个不错","先看看效果")
    await receipt()
    await drawer.getByText(/没有确认选择/).waitFor()
    assert.equal(await drawer.locator(".along li").count(),1)
    assert.equal((await drawer.locator(".along li").innerText()).trim(),"俯拍")
    await layouts("preference",drawer)
    await close()
    console.log("PASS preference shows one item without selecting it")
    await send("给摄影展想三个构图方案", "低机位")
    const preference = await qq("我觉得第二个不错")
    assert(preference.context.includes("俯拍") && preference.context.includes("本轮倾向"))
    assert(!preference.context.includes("这句只留在网页"))
    const selection = await qq("就第二个，继续")
    assert(selection.context.includes("俯拍") && !selection.context.includes("本轮倾向"))
    assert((await qq("继续")).context.includes("上次选定第2项"))
    console.log("PASS browser to QQ preference, explicit choice and selected follow-up")
    await page.goto(home(sid))
    await box.getByText(/上次聊到摄影展构图/).waitFor()
    await box.getByText(/在网页聊的/).waitFor()
    await btn("查看和清除线索").click()
    await box.locator(".along li[aria-current=true]", {hasText:"俯拍"}).waitFor()
    assert.equal(await box.locator(".along li").count(), 3)
    await snap("qq-choice")
    await btn("清掉这次线索").click()
    await box.getByText(/上次聊到陶艺釉色/).waitFor()
    await btn("继续聊").click()
    await field.waitFor()
    await page.getByRole("log").getByText("这句只留在网页。", {exact:false}).first().waitFor()
    assert.equal(await field.inputValue(),"接着 QQ 的陶艺釉色，")
    await send(await field.inputValue(),"聊聊釉色")
    let once=true
    await page.route("**/continuity/*?answer_id=*",r=>{
      if(!once)return r.continue()
      once=false
      return r.fulfill({status:503,contentType:"application/json",body:'{"message":"模拟短暂断线"}'})
    })
    await receipt()
    await btn("重试",drawer).click()
    await drawer.getByText(/这次只带了话题名称/).waitFor()
    assert.equal(await drawer.locator(".along").count(),0)
    await snap("topic-receipt")
    const second=await ctx.newPage()
    second.setDefaultTimeout(12000)
    await open(second,peer)
    await btn("查看和清除线索",second).click()
    await second.locator(".resume-detail").getByText(/时只带话题名称/).waitFor()
    await btn("清掉这次线索",second).click()
    await drawer.getByText(/线索已失效/).waitFor()
    assert.equal(await drawer.getByText(/这次只带了话题名称/).count(),0)
    await second.close()
    await page.bringToFront()
    await close()
    console.log("PASS topic metadata, retry after 503, cross-window revocation")
    await field.fill("保留这份草稿")
    await page.goto(home(sid))
    await box.getByText(/输入框里有草稿/).waitFor()
    await btn("继续聊").click()
    assert.equal(await field.inputValue(),"保留这份草稿")
    await page.goto(home(other))
    await page.locator(".resume h2").waitFor()
    assert(!((await box.innerText()).includes("摄影展构图")))
    await page.goto(home(sid))
    await btn("切换主题").click()
    await page.locator("html.dark").waitFor()
    await btn("查看和清除线索").click()
    await box.locator(".along li").last().waitFor()
    await layouts("dark-list",box)
    await page.goto(base+"/#/vessels/astrbot")
    await page.locator(".handoff").getByText(/聊天原话或附件/).waitFor()
    await layouts("dark-grant",page.locator(".handoff"))
    console.log("PASS draft preservation, companion change and permission scope")
    {
      await page.goto(chat(sid))
      await field.fill("稍后去 QQ 接着聊未知的课程计划")
      await btn("发送").click()
      await page.locator(".chat-note").getByText(/还没有转交/).or(page.locator(".chat-note").filter({hasText:"还没有转交"})).first().waitFor()
      await snap("confirm")
      await send("确认接续到 QQ：陶艺选材","听到了")
      const hint=await qq("接着网页的陶艺选材")
      assert(hint.context.includes("陶艺选材"))
      console.log("PASS explicit local confirmation and handoff")
      await qq("确认接续到 网页：河岸露营","好的。","camp")
      await page.goto(home(sid))
      await box.getByText(/河岸露营/).first().waitFor()
      await btn("继续聊").click()
      assert.equal(await field.inputValue(),"接着 QQ 的河岸露营，")
      const third=await ctx.newPage()
      third.setDefaultTimeout(12000)
      await open(third,thirdKey)
      await third.locator(".resume h2").waitFor()
      await btn("查看和清除线索",third).click()
      await btn("清掉这次线索",third).click()
      await page.waitForFunction(()=>document.querySelector(".chat-dock textarea")?.value==="",null,{timeout:2500})
      console.log("PASS unedited automatic draft disappears after peer revocation")
      await qq("确认接续到 网页：松林风声","好的。","forest")
      await page.goto(home(sid))
      await box.getByText(/松林风声/).first().waitFor()
      await btn("继续聊").click()
      assert.equal(await field.inputValue(),"接着 QQ 的松林风声，")
      await field.fill("我自己输入的草稿")
      await third.reload()
      await third.locator(".resume h2").getByText(/松林风声/).or(third.locator(".resume h2").filter({hasText:"松林风声"})).first().waitFor()
      await btn("查看和清除线索",third).click()
      await btn("清掉这次线索",third).click()
      await third.locator(".resume h2").filter({hasText:"松林风声"}).waitFor({state:"hidden"})
      await page.reload()
      assert.equal(await field.inputValue(),"我自己输入的草稿")
      console.log("PASS edited owner draft survives revocation and reload")
      await third.close()
    }
    assert.deepEqual(errors,[])
  } catch(e){
    await snap("failure").catch(()=>{})
    console.log("browser errors",errors)
    throw e
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e.message.replaceAll(token,"[grant]").replaceAll(tag,"[sender]").replace(/unlock=[^ ]+/g,"unlock=…").slice(0,900));process.exitCode=1})
