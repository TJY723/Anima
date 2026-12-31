// Serve an in-memory production build on a temporary loopback port. No Anima service or microphone is required.
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const path = require("node:path");
const { mkdirSync, readFileSync } = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function bundled() {
  const { build } = await import("vite");
  const result = await build({ root: path.resolve(__dirname, ".."), logLevel: "error", build: { write: false, copyPublicDir: false } });
  const files = new Map(result.output.map(file => ["/" + file.fileName, file.code ?? file.source]));
  for (const icon of ["anima.svg", "anima-small.svg"]) files.set("/" + icon, readFileSync(path.resolve(__dirname, "../public", icon)));
  return files;
}

function fixtures(host) {
  const soul = {
    id: "demo", name: "演练", soul_type: "character", platform: "manual", category: "", description: "", preset: "custom",
    modules: {}, default_mode: "eco", affect_enabled: false, share_global: false, own_namespace_ids: [], core_values: [],
    self_narrative: "", will: {}, affect: {}, channels: [], memory_counts: { total: 0, own: 0, pinned: 0, vivid: 0, fading: 0, dormant: 0, self_lore: 0 },
  };
  return {
    "/memories/state": { cursor: 0, epoch: 1 },
    "/people": [], "/reminders/now": { calls: [], next: null, tray: true },
    "/overview": { owner_id: "demo-owner", stats: { memories: 0, events: 0 }, global_namespace_id: "global", capabilities: {},
      remote_mode: false, preview_mode: false, data_dir: "", recent_imports: [] },
    "/characters": [], "/agents": [], "/souls": [soul], "/namespaces": [], "/digests": {},
    "/modules/specs": { modules: [], infrastructure: [], presets: [] },
    "/models/config": { reply_target: "1234567890abcdef",
      roles: { chat: { provider_id: "demo", provider_name: "模拟对话", model: "test-chat", base_url: host } } },
    "/souls/demo/conversation": { lines: [], session_id: null, more: false },
    "/souls/demo/drawing": { ready: false, enabled: false, looks: "", style: "", daily: 0, left: 0, revision: 1,
      hand: null, eyes: { name: "模拟看图", model: "test-eyes", url: host, key: "fake-eyes" } },
    "/souls/demo/speech": { engine: "cloud", device: "", ready: true, auto: false, speed: 1, moods: false, voice: "fixture",
      cloud: { name: "模拟朗读", model: "test-speaker", url: host, key: "fake-voice", feels: false, voices: [] },
      ear: { name: "模拟听写", model: "test-ear", url: host, key: "fake-ear", seconds: 30 }, revision: 1 },
  };
}

async function run() {
  const files = await bundled(), errors = [];
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN || undefined, args: ["--mute-audio"] });
  // AudioWorklet module loads do not consistently go through Playwright's page routes.
  const server = http.createServer((req, res) => {
    const name = req.url === "/" ? "/index.html" : req.url;
    if (!files.has(name)) { res.writeHead(404); res.end(); return; }
    const types = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".html": "text/html", ".svg": "image/svg+xml" };
    res.writeHead(200, {
      "Content-Type": types[path.extname(name)] || "application/octet-stream",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; media-src 'self' blob:",
    });
    res.end(files.get(name));
  });
  let page;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const host = "http://127.0.0.1:" + server.address().port, data = fixtures(host);
    page = await browser.newPage({ viewport: { width: 320, height: 690 }, reducedMotion: "reduce", serviceWorkers: "block" });
    if (process.env.CALL_DEBUG) {
      console.log([...files.keys()].filter(k => k.includes("microphone")));
      page.on("console", msg => console.log(msg.type(), msg.text()));
      page.on("requestfailed", req => console.log("failure", req.url(), req.failure()));
    }
    page.setDefaultTimeout(6000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    await page.addInitScript(() => {
      sessionStorage.setItem("anima.tab.session.v2", "test-only");
      const mic = window.mic = { streams: [], clips: [], turns: [], stops: [], read: [], timings: {}, requests: 0 };
      // Observe synthetic input at the worklet boundary. A track can be live
      // while the audio graph is still starting or no longer producing data.
      mic.buffers = [];
      window.AudioWorkletNode = class extends window.AudioWorkletNode {
        constructor(...args) {
          super(...args);
          const seen = { frames: 0, held: 0, voiced: 0 };
          mic.buffers.push(seen);
          this.port.addEventListener("message", e => {
            if (mic.holdFrames) { ++seen.held; e.stopImmediatePropagation(); return; }
            ++seen.frames;
            if (e.data.some(v => Math.abs(v) > .12)) ++seen.voiced;
          });
        }
      };
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async constraints => {
        ++mic.requests;
        if (mic.deny) throw new DOMException("denied", "NotAllowedError");
        mic.constraints = constraints;
        const audio = mic.audio ??= new AudioContext();
        await audio.resume();
        const out = audio.createMediaStreamDestination();
        mic.streams.push(out.stream);
        mic.speak = (volume = .2, ms = 260, hz = 410) => {
          const oscillator = audio.createOscillator(), gain = audio.createGain();
          oscillator.frequency.value = hz;
          gain.gain.value = volume;
          oscillator.connect(gain).connect(out);
          oscillator.start(); oscillator.stop(audio.currentTime + ms / 1000);
          mic.started = performance.now();
        };
        if (mic.delay) await new Promise(resolve => { mic.release = resolve; });
        return out.stream;
      } });
      mic.ended = () => mic.streams.every(stream => stream.getTracks().every(t => t.readyState === "ended"));
      // Keep the browser's real media element, decoding, clock and cancellation.
      const { play, pause } = HTMLMediaElement.prototype;
      HTMLMediaElement.prototype.play = async function () {
        await play.call(this); mic.player = this;
      };
      HTMLMediaElement.prototype.pause = function () {
        if (!this.paused && !this.ended) mic.paused = performance.now();
        pause.call(this);
      };
      const fetch = window.fetch;
      window.fetch = async (url, init) => {
        if (url.startsWith("/api/speech/hear?")) {
          const now = performance.now();
          const data = new DataView(await init.body.arrayBuffer());
          let peak = 0;
          for (let i = 44; i < data.byteLength; i += 2) peak = Math.max(peak, Math.abs(data.getInt16(i, true)));
          mic.clips.push({ url, peak, rate: data.getUint32(24, true), channels: data.getUint16(22, true),
            riff: data.getUint32(0), length: data.byteLength, lag: now - mic.started });
          init.signal?.addEventListener("abort", () => { mic.uploadCancelled = true; });
          if (mic.error) return Response.json({ message: "模拟听写服务断线" }, { status: 503 });
          if (mic.changedEar && !url.endsWith("new-ear")) return Response.json({ message: "听写目标已更换" }, { status: 409 });
          const text = mic.next;
          if (mic.holdEar) await new Promise(resolve => { mic.releaseEar = resolve; });
          // Deliberately return even if aborted, like a response already buffered in transit.
          return Response.json({ text });
        }
        if (url.endsWith("/simulate/stream")) {
          const body = JSON.parse(init.body);
          mic.turns.push(body);
          const reply = "回复" + body.message;
          init.signal.addEventListener("abort", () => { mic.aborted = performance.now(); });
          if (mic.holdChat) await new Promise(resolve => { mic.releaseChat = resolve; });
          const done = { soul_id: "demo", soul_name: "演练", said: body.message, reply, generated_by: "llm",
            audience: "dm", mode_requested: body.mode, runtime_mode: "eco", pictures: [], draw: false, sticker: false,
            turn: body.turn, memories: [], knowledge: [], history: [], meta: {}, receipt: null,
            saved: body.commit_turn ? { session_id: "test", mine: body.turn + "q", answer: body.turn + "a" } : null,
            decision: { runtime_mode: "eco", auto_escalated: false, escalation_reason: "", blocked_private_count: 0, woken_count: 0, active_modules: [], active_goals: [] },
            compiled_context: { mode: "eco", budget_tokens: 100, estimated_tokens: 0, sections: [], text: "", woken_memory_ids: [], dormant_skipped: 0 } };
          return new Response(JSON.stringify({ say: reply }) + "\n" + JSON.stringify({ done }) + "\n");
        }
        if (url.endsWith("/conversation/stop")) {
          mic.stops.push(JSON.parse(init.body).turn);
          return Response.json({});
        }
        if (url.endsWith("/speech/say")) {
          mic.read.push(JSON.parse(init.body).text);
          // Return a four-second mono WAV. No speaker, network or model is needed.
          const pcm = new DataView(new ArrayBuffer(44 + 16000 * 4 * 2));
          const tag = (at, s) => [...s].forEach((c, i) => pcm.setUint8(at + i, c.charCodeAt(0)));
          tag(0, "RIFF"); tag(8, "WAVEfmt "); tag(36, "data");
          pcm.setUint32(4, pcm.byteLength - 8, true); pcm.setUint32(16, 16, true);
          pcm.setUint16(20, 1, true); pcm.setUint16(22, 1, true); pcm.setUint32(24, 16000, true);
          pcm.setUint32(28, 32000, true); pcm.setUint16(32, 2, true); pcm.setUint16(34, 16, true);
          pcm.setUint32(40, pcm.byteLength - 44, true);
          for (let i = 44; i < pcm.byteLength; i += 2) pcm.setInt16(i, Math.sin(i * .04) * 1200, true);
          return new Response(pcm.buffer, { headers: { "Content-Type": "audio/wav" } });
        }
        if (url.endsWith("/speech") && mic.noSettings) return Response.json({ message: "无法核对设置" }, { status: 503 });
        return fetch(url, init);
      };
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== host) { errors.push("External request to " + url.origin); return route.abort(); }
      if (url.pathname.endsWith("/pictures") && route.request().method() === "POST") errors.push("Uploaded a draft picture");
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: data[url.pathname.slice(4)] ?? {} });
      return route.continue();
    });
    await page.goto(host + "/#/workbench/demo/playground");
    const field = page.locator(".chat-field textarea"), button = name => page.getByRole("button", { name, exact: true });
    const shot = async name => {
      if (!process.env.CALL_ARTIFACTS) return;
      mkdirSync(process.env.CALL_ARTIFACTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.CALL_ARTIFACTS, name + ".png"), animations: "disabled" });
    };
    const reachable = async name => assert.ok(await button(name).evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0 &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), name + " is visible and reachable");
    await field.fill("未发的打字草稿");
    await button("用说的").waitFor();
    assert.deepEqual(errors, []);
    await button("用说的").click();
    await button("说完了").waitFor();
    await page.waitForFunction(() => !mic.ended());
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    assert.ok(await page.evaluate(() => mic.ended()), "leaving the page stops an ordinary microphone recording immediately");
    await page.evaluate(() => { mic.deny = true; });
    await button("用说的").waitFor();
    assert.equal(await button("语音通话").count(), 1, "ordinary private chat offers an explicit call entry");
    const attempts = () => page.evaluate(() => mic.requests);
    const before = await attempts();
    await reachable("语音通话");
    await shot("entry-320");
    await button("语音通话").click();
    assert.equal(await attempts(), before);
    await button("开始通话").waitFor();
    await reachable("开始通话");
    await shot("notice-320");
    const notice = await page.getByRole("dialog").innerText();
    for (const term of ["模拟听写", "模拟对话", "模拟朗读", "自动发送", "3 分钟", "后台", "锁屏", "挂断"]) assert.ok(notice.includes(term), term);
    await button("开始通话").click();
    await page.getByText(/浏览器没有允许使用麦克风/).waitFor();
    assert.equal(await field.inputValue(), "未发的打字草稿");
    const start = async () => {
      await button("语音通话").click(); await button("开始通话").click();
      await page.locator('.call-tools[data-phase="listening"]').waitFor();
      assert.equal(await page.evaluate(() => mic.ended()), false);
    };
    const ended = async () => {
      await page.waitForFunction(() => mic.ended());
      await button("挂断").waitFor({ state: "hidden" });
    };
    const hangup = async () => { await button("挂断").click(); await ended(); };
    const speak = text => page.evaluate(value => { mic.next = value; mic.speak(); }, text);
    await page.evaluate(() => { mic.deny = false; mic.delay = true; });
    await button("语音通话").click(); await button("开始通话").click();
    await page.waitForFunction(() => !!mic.release);
    await button("挂断").click();
    await page.evaluate(() => { mic.delay = false; mic.release(); });
    await ended();
    await page.evaluate(() => { mic.holdFrames = true; });
    await button("语音通话").click(); await button("开始通话").click();
    await page.waitForFunction(() => mic.buffers.at(-1)?.held >= 8);
    assert.equal(await page.locator('.call-tools[data-phase="listening"]').count(), 0, "No listening indicator without PCM");
    await page.evaluate(() => { mic.holdFrames = false; });
    await page.locator('.call-tools[data-phase="listening"]').waitFor();
    assert.ok(await page.evaluate(() => mic.buffers.at(-1).frames > 0));
    await page.evaluate(() => { mic.holdFrames = true; });
    await ended();
    await page.getByText(/没有收到麦克风数据/).waitFor();
    assert.equal(await page.evaluate(() => mic.clips.length), 0);
    await page.evaluate(() => { mic.holdFrames = false; });
    await start();
    await reachable("挂断");
    await shot("active-320");
    await page.setViewportSize({ width: 390, height: 780 });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await reachable("挂断");
    await shot("active-390-dark");
    assert.ok(await button("用说的").isDisabled());
    assert.ok(await page.evaluate(() => mic.constraints.audio.echoCancellation && mic.constraints.audio.noiseSuppression));
    await page.waitForTimeout(1150);
    assert.equal(await page.evaluate(() => mic.clips.length), 0);

    // Start another sentence while the previous one is still being transcribed.
    await page.evaluate(() => { mic.holdEar = mic.holdChat = true; });
    await speak("第一句");
    await page.waitForFunction(() => !!mic.releaseEar);
    await speak("第二句");
    await page.locator('.call-tools[data-phase="speaking"]').waitFor();
    await page.evaluate(() => { mic.holdEar = false; mic.releaseEar(); });
    await page.waitForFunction(() => !!mic.releaseChat);
    const clips = await page.evaluate(() => mic.clips);
    assert.equal(clips.length, 2);
    for (const clip of clips) {
      assert.equal(clip.url, "/api/speech/hear?target=fake-ear");
      assert.equal(clip.rate, 16000); assert.equal(clip.channels, 1); assert.equal(clip.riff, 0x52494646);
      assert.ok(clip.peak > 2000 && clip.length > 8000);
      assert.ok(clip.lag - 260 >= 700 && clip.lag - 260 < 2000, "measured pause " + (clip.lag - 260));
    }
    assert.deepEqual(await page.evaluate(() => mic.turns.map(t => t.message)), ["第一句，第二句"]);
    assert.equal(await field.inputValue(), "未发的打字草稿");
    await speak("打断生成");
    await page.waitForFunction(() => mic.aborted && mic.stops.length);
    await page.evaluate(() => {
      mic.timings.cancelGeneration = mic.aborted - mic.started;
      mic.holdChat = false; mic.releaseChat();
    });
    assert.deepEqual(await page.evaluate(() => mic.stops), [await page.evaluate(() => mic.turns[0].turn)]);
    assert.equal(await page.evaluate(() => mic.turns[0].reply_target), "1234567890abcdef");
    await page.waitForFunction(() => mic.player && !mic.player.paused && mic.player.currentTime > .05);
    assert.deepEqual(await page.evaluate(() => mic.read), ["回复打断生成"]);
    assert.equal(await page.getByText("回复第一句，第二句", { exact: true }).count(), 0);
    await page.evaluate(() => mic.speak(.05, 400));
    await page.waitForTimeout(1300);
    assert.equal(await page.evaluate(() => mic.clips.length), 3);
    assert.ok(await page.evaluate(() => !mic.player.paused));
    await speak("打断播放");
    await page.waitForFunction(() => mic.paused && mic.player.paused);
    await page.evaluate(() => { mic.timings.cancelPlayback = mic.paused - mic.started; });
    await page.waitForFunction(() => mic.read.length === 2 && !mic.player.paused);
    assert.deepEqual(await page.evaluate(() => mic.turns.map(t => t.message)), ["第一句，第二句", "打断生成", "打断播放"]);
    assert.equal(await page.evaluate(() => new Set(mic.turns.map(t => t.turn)).size), 3);
    await hangup();
    assert.ok(await page.evaluate(() => mic.player.paused));
    assert.equal(await field.inputValue(), "未发的打字草稿");
    const times = await page.evaluate(() => mic.timings);
    for (const value of Object.values(times)) assert.ok(value > 0 && value < 700);
    console.log("Chromium " + browser.version(), "synthetic input, ms", {
      pause: clips.map(c => Math.round(c.lag - 260)), cancelGeneration: Math.round(times.cancelGeneration), cancelPlayback: Math.round(times.cancelPlayback),
    });
    await start();
    await page.evaluate(() => { mic.releaseChat = null; mic.holdChat = true; });
    await field.fill("手打消息");
    await button("发送").click();
    await page.waitForFunction(() => !!mic.releaseChat);
    await field.fill("接着写字");
    await speak("手打后的语音");
    await page.waitForFunction(() => mic.clips.length === 5);
    assert.equal(await page.evaluate(() => mic.stops.length), 1, "voice must not discard a typed generation");
    await page.evaluate(() => { mic.holdChat = false; mic.releaseChat(); });
    await page.getByText("回复手打消息", { exact: true }).waitFor();
    await page.waitForFunction(() => mic.turns.length === 5);
    assert.deepEqual(await page.evaluate(() => mic.turns.slice(-2).map(t => t.message)), ["手打消息", "手打后的语音"]);
    assert.equal(await field.inputValue(), "接着写字");
    await hangup();

    const previousTurns = await page.evaluate(() => mic.turns.length);
    await start();
    await page.evaluate(() => { mic.releaseEar = null; mic.holdEar = true; mic.uploadCancelled = false; });
    await speak("已经挂断");
    await page.waitForFunction(() => !!mic.releaseEar);
    await hangup();
    assert.equal(await page.evaluate(() => mic.uploadCancelled), true);
    await start();
    await page.evaluate(() => { mic.holdEar = false; mic.releaseEar(); });
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => mic.turns.length), previousTurns);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.hidden;
    });
    await ended();
    await start();
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 180_001;
      mic.restore = () => { Date.now = now; };
    });
    await ended();
    await page.evaluate(() => mic.restore());
    await page.getByText(/已有 3 分钟没有说话/).waitFor();
    await start();
    await page.evaluate(() => { mic.error = true; });
    await speak("听写服务出错");
    await ended();
    await page.getByText(/模拟听写服务断线/).waitFor();
    await field.fill("断线仍能打字");
    assert.equal(await field.inputValue(), "断线仍能打字");
    assert.equal(await page.evaluate(() => mic.turns.length), previousTurns);
    await start();
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await ended();
    await start();
    await page.evaluate(() => window.dispatchEvent(new Event("anima-lock")));
    await ended();
    await page.getByText("记忆空间已锁定", { exact: true }).waitFor();

    const settings = data["/souls/demo/speech"];
    settings.engine = "off"; settings.ready = false;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await button("用说的").waitFor();
    await field.fill("打字");
    await button("用说的").click();
    await page.locator(".recording-bars[data-on]").waitFor();
    await speak("单次录音");
    await page.waitForTimeout(400);
    await button("说完了").click();
    await page.waitForFunction(() => document.querySelector(".chat-field textarea")?.value === "打字，单次录音");
    assert.equal(await page.evaluate(() => mic.turns.length), 0);
    const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    await page.getByLabel("选图片", { exact: true }).setInputFiles({ name: "draft.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await button("不发第 1 张").waitFor();
    await button("语音通话").click();
    await page.getByText(/回复会显示为文字/).waitFor();
    await button("开始通话").click();
    await page.locator('.call-tools[data-phase="listening"]').waitFor();
    await speak("没有输出声音");
    await page.getByText("回复没有输出声音", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => mic.read), []);
    assert.deepEqual(await page.evaluate(() => mic.turns[0].pictures), []);
    assert.equal(await field.inputValue(), "打字，单次录音");
    assert.equal(await button("不发第 1 张").count(), 1);
    await shot("silent-reply-1280");
    await button("会保存").click();
    await page.getByRole("menuitemradio", { name: /这段不保存/ }).click();
    await ended();
    await page.getByText(/对话或声音设置有变/).waitFor();
    // Another window changed the provider but retained the same display name.
    await start();
    await page.evaluate(() => { mic.holdEar = true; });
    await speak("更改前已在听写");
    await page.waitForFunction(() => !!mic.releaseEar);
    const chat = data["/models/config"].roles.chat;
    chat.provider_id = "changed"; chat.base_url = host + "/changed";
    await page.evaluate(() => { mic.holdEar = false; mic.releaseEar(); });
    await ended();
    assert.equal(await page.evaluate(() => mic.turns.length), 1);
    assert.equal(await field.inputValue(), "打字，单次录音");
    await page.getByText(/模型设置刚刚变过/).waitFor();
    // The display name, provider, URL and model can all be identical after a revision.
    await start();
    await page.evaluate(() => { mic.holdEar = true; mic.releaseEar = null; });
    await speak("接口已经重新配置");
    await page.waitForFunction(() => !!mic.releaseEar);
    data["/models/config"].reply_target = "fedcba0987654321";
    await page.evaluate(() => { mic.holdEar = false; mic.releaseEar(); });
    await ended();
    assert.equal(await page.evaluate(() => mic.turns.length), 1);
    assert.equal(await field.inputValue(), "打字，单次录音");
    await start();
    settings.ear.name = "新听写服务"; settings.ear.key = "new-ear";
    await page.evaluate(() => { mic.changedEar = true; });
    await speak("不转给另一个听写服务");
    await ended();
    assert.equal(await page.evaluate(() => mic.turns.length), 1);
    const beforeChange = await attempts();
    await button("语音通话").click();
    await page.getByRole("dialog").getByText(/新听写服务/).first().waitFor();
    assert.equal(await attempts(), beforeChange);
    await button("取消").click();
    await start();
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await ended();
    await page.evaluate(() => { mic.noSettings = true; });
    await button("语音通话").click();
    await page.getByText(/无法核对声音设置/).waitFor();
    assert.equal(await button("开始通话").count(), 0);
    await page.evaluate(() => { mic.noSettings = false; });
    await button("重试").click();
    await button("开始通话").click();
    await page.locator('.call-tools[data-phase="listening"]').waitFor();
    await page.evaluate(() => { location.hash = "/about"; });
    await ended();
    settings.ear = null;
    await page.goto(host + "/#/workbench/demo/playground");
    await button("用说的，要先选听写模型").waitFor();
    await button("语音通话").click();
    await button("去设置模型").waitFor();
    assert.equal(await button("开始通话").count(), 0);
    assert.ok(await page.evaluate(() => mic.ended()));
    await shot("missing-ear-1280");
    await button("取消").click();
    await field.fill("没配置听写也能打字");
    assert.equal(await field.inputValue(), "没配置听写也能打字");
    await page.evaluate(() => { delete window.AudioWorkletNode; });
    await button("语音通话").click();
    await page.getByText(/不支持分段录音/).waitFor();
    assert.equal(await button("开始通话").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Passed consent, silence, continuation, interruption, drafts, cancellation, idle timeout, lifecycle and fallback checks");
  } catch (error) {
    if (errors.length) console.error(errors);
    if (page) console.error("Synthetic frames", await page.evaluate(() => window.mic?.buffers).catch(() => null));
    if (page) console.error(await page.locator(".chat-dock").innerText({ timeout: 1000 }).catch(() => ""));
    throw error;
  } finally { server.close(); await browser.close(); }
}

run().catch(e => { console.error(e); process.exitCode = 1; });
