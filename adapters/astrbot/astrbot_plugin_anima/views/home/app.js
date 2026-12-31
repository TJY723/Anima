/* TA's room, inside AstrBot. Everything shown here is asked from Anima through the plugin; nothing is kept in the browser. */
import { BASE, LAYERS, SPARKS, asYou, blend, flameAt, flameOf, lookFor, sparkAt } from "./flame.js";

const bridge = window.AstrBotPluginView ?? window.AstrBotPluginPage;
const $ = id => document.getElementById(id);
const tz = -new Date().getTimezoneOffset();
const PLACES = { qq: "QQ", wechat: "微信", dsh: "DeepSeek Harness", playground: "Anima" };

/* ---------- small helpers. Text only ever goes in as text. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false && x !== ""));
  return el;
}
const section = (title, ...kids) => h("section", null, title && h("div", { class: "head" }, [title].flat().map((t, i) => i ? t : h("h2", null, t))), kids);
const field = (label, control, tip) => h("label", { class: "field" }, h("span", null, label), control, tip && h("span", { class: "tip" }, tip));
const day = iso => { const d = new Date(iso); return Number.isNaN(+d) ? "" : `${d.getFullYear() === new Date().getFullYear() ? "" : d.getFullYear() + "年"}${d.getMonth() + 1}月${d.getDate()}日`; };
const plainDay = text => { const [y, m, d] = text.split("-").map(Number); return `${y === new Date().getFullYear() ? "" : y + "年"}${m}月${d}日`; };
function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  return minutes < 2 ? "刚刚" : minutes < 60 ? minutes + " 分钟前" : minutes < 1440 ? Math.round(minutes / 60) + " 小时前" : Math.round(minutes / 1440) + " 天前";
}
let hide;
function toast(text, label, work) {
  clearTimeout(hide);
  $("toast").replaceChildren(h("span", null, text), ...(label ? [h("button", { onclick: () => { $("toast").replaceChildren(); work(); } }, label)] : []));
  hide = setTimeout(() => $("toast").replaceChildren(), label ? 9000 : 3600);
}
/* A button that shows it is working, and says in words what went wrong. */
function button(label, work, cls = "") {
  const el = h("button", { type: "button", class: cls, onclick: async () => {
    el.disabled = true;
    try { await work(); } catch (error) { toast(error.message || "没有完成，请再试一次"); } finally { el.disabled = false; }
  } }, label);
  return el;
}
/* The first press asks, the second one does it. */
function sure(label, question, work) {
  let armed = false;
  const el = button(label, async () => {
    if (armed) return work();
    armed = true; el.textContent = question; el.classList.add("warn");
    setTimeout(() => { armed = false; el.textContent = label; el.classList.remove("warn"); }, 4000);
  }, "link");
  return el;
}
function segmented(items, value, pick) {
  const box = h("div", { class: "seg" });
  box.append(...items.map(([key, label]) => h("button", { type: "button", "aria-pressed": String(key === value), onclick: event => {
    for (const b of box.children) b.setAttribute("aria-pressed", String(b === event.currentTarget));
    pick(key);
  } }, label)));
  return box;
}
const toggle = (title, tip, checked, change, disabled) => h("label", { class: "switch" },
  h("span", null, h("h3", null, title), tip && h("span", { class: "tip" }, tip)),
  h("input", { type: "checkbox", checked, disabled, onchange: e => change(e.target.checked, e.target) }));

/* ---------- talking to the plugin */
const app = { state: null, link: null, tab: "today", turn: 0 };
const ask = (doing, data = {}) => bridge.apiPost("room", { link: app.link.id, do: doing, data, tz });

/* ---------- the flame */
const PAINT = { back: "tail", left: "tail", right: "tail", lickLeft: "tail", lickRight: "tail", main: "fire", inner: "core" };
const STAR = "M0 -1.4Q0 0 1 0Q0 0 0 1.4Q0 0-1 0Q0 0 0-1.4";
function flame(mood) {
  const { aura, gesture, colors } = flameOf(mood), goal = lookFor(aura, gesture);
  const box = h("div", { class: "flame" + (aura.form === "off" ? " off" : ""), "aria-hidden": "true" });
  for (const [k, v] of Object.entries(colors)) box.style.setProperty(k, v);
  const stops = list => list.map(([at, color, see = 1]) => `<stop offset="${at}" style="stop-color:${color};stop-opacity:${see}"/>`).join("");
  const up = 'x1=".5" y1="1" x2=".5" y2="0"';
  box.innerHTML = `<svg viewBox="-110 -122 220 214" fill="none"><defs>
    <linearGradient id="fire" ${up}>${stops([[0, "var(--deep)"], [.36, "var(--light)"], [.72, "var(--ice)"], [1, "#fff"]])}</linearGradient>
    <linearGradient id="tail" ${up}>${stops([[0, "var(--deep)", .95], [.5, "var(--violet)", .8], [1, "var(--ice)", .55]])}</linearGradient>
    <linearGradient id="core" ${up}>${stops([[0, "var(--violet)", .2], [.4, "#fff", .85], [1, "var(--ice)", .2]])}</linearGradient>
    <radialGradient id="heat">${stops([[0, "var(--light)", .5], [.5, "var(--light)", .16], [1, "var(--light)", 0]])}</radialGradient></defs>
    <circle data-glow r="104" cy="4" fill="url(#heat)"/>
    <ellipse cy="${BASE + 12}" rx="66" ry="6" stroke="var(--light)" opacity=".5"/><ellipse cy="${BASE + 12}" rx="98" ry="10" stroke="var(--light)" opacity=".26"/>
    ${LAYERS.map(name => `<path data-layer="${name}" fill="url(#${PAINT[name]})"/>`).join("")}
    <path d="M0-17 14 9 0 37-14 9Z" fill="url(#fire)" stroke="#fff"/><path d="M0 14 14 9 0 37-14 9Z" fill="var(--deep)"/><path d="M0-17 0 14-14 9Z" fill="#fff" opacity=".64"/><path d="M-14 9 0 14 0 37Z" fill="var(--violet)"/>
    ${Array.from({ length: SPARKS }, () => `<path data-spark d="${STAR}" fill="var(--light)" opacity="0"/>`).join("")}</svg>`;
  const layers = LAYERS.map(name => box.querySelector(`[data-layer=${name}]`)), sparks = [...box.querySelectorAll("[data-spark]")], glow = box.querySelector("[data-glow]");
  let look = goal, clock = 0, last = 0;
  const draw = () => {
    const paths = flameAt(look, clock);
    layers.forEach((el, i) => el.setAttribute("d", paths[LAYERS[i]]));
    sparks.forEach((el, i) => {
      const s = sparkAt(look, clock, i);
      el.setAttribute("transform", `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)}) scale(${s.size.toFixed(2)})`);
      el.setAttribute("opacity", s.opacity.toFixed(2));
    });
    glow.setAttribute("opacity", (.3 + .62 * look.glow).toFixed(2));
  };
  draw();
  if (aura.moving && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const step = now => {
      if (!box.isConnected && clock) return;
      requestAnimationFrame(step);
      if (now - last < 32) return;
      const dt = last ? Math.min(.1, (now - last) / 1000) : .01;
      last = now; clock += dt; look = blend(look, goal, 1 - Math.exp(-dt * 2.2));
      draw();
    };
    requestAnimationFrame(step);
    box.addEventListener("click", () => { look = { ...look, height: look.height * 1.22, flicker: 1.1, licks: .9, sparks: SPARKS, glow: 1.1 }; });
  }
  return box;
}

/* ---------- 你们现在 */
function bond(first) {
  const box = h("section", { class: "bond" });
  const show = b => {
    const now = b.stages[b.stage - 1], why = b.why[0], seen = b.view;
    const since = b.held ? "停在这里，不会自己变" : !b.days && !b.chosen ? "从第一句话开始算" : [now.at && "从 " + day(now.at) + "起", b.days && `聊过 ${b.days} 天`].filter(Boolean).join("，");
    const write = label => button(label, async () => { toast("TA 正在写，要等一会儿"); show(await ask("say_bond")); }, "link");
    box.replaceChildren(
      h("div", { class: "head" }, h("h2", null, "你们现在"), h("button", { class: "link", onclick: () => edit(b) }, "改一改")),
      h("p", { class: "stage" }, now.name, h("span", { class: "quiet" }, since)),
      h("ol", { class: "path", "aria-label": "走到了哪里" }, b.stages.map(s => h("li", { class: s.stage < b.stage ? "past" : s.stage === b.stage ? "here" : "", "aria-current": s.stage === b.stage ? "step" : null }, h("span", null, s.name)))),
      h("p", null, now.how),
      b.paused ? h("p", { class: "tip" }, "「在意每次相处」关着，TA 暂时不会照这里的写法对你。")
        : b.open ? h("p", { class: "tip" }, b.open) : why && h("p", { class: "tip" }, `${day(why.at)}，${why.text}${why.said ? `：「${why.said}」` : "。"}`) || "",
      h("div", { class: "seen" }, h("p", { class: "tip" }, "TA 怎么看你"),
        seen ? h("p", { class: "said" }, seen.text) : h("p", { class: "quiet" }, "还没有写过。平时聊过两天后，TA 会自己写一句。"),
        seen?.from && h("p", { class: "tip" }, "想到的是「" + asYou(seen.from.text) + "」"),
        h("div", { class: "row tight" }, b.can_write && write(seen ? "让 TA 重写" : "让 TA 现在写"), seen && h("button", { class: "link", onclick: () => edit(b) }, "不太对，我来改"))));
  };
  function edit(b) {
    let pick = b.stage, held = b.held;
    const words = b.stages.map(s => ({ name: s.name, how: s.how }));
    const view = h("textarea", { class: "brief", value: b.view?.text ?? "", maxLength: 120, placeholder: "留空就不显示，TA 也不会自己再写" }), form = h("div");
    const stages = () => form.replaceChildren(segmented(b.stages.map((s, i) => [s.stage, words[i].name || s.usual.name]), pick, key => { pick = key; stages(); }),
      field("这个阶段叫什么", h("input", { value: words[pick - 1].name, maxLength: 12, placeholder: b.stages[pick - 1].usual.name, oninput: e => { words[pick - 1].name = e.target.value; } })),
      field("TA 会怎么对你", h("textarea", { class: "brief", value: words[pick - 1].how, maxLength: 140, placeholder: b.stages[pick - 1].usual.how, oninput: e => { words[pick - 1].how = e.target.value; } })));
    stages();
    const keep = async change => { show(await ask("save_bond", { revision: b.revision, ...change })); toast("记住了，从现在起按这个来"); };
    box.replaceChildren(h("div", { class: "head" }, h("h2", null, "你们现在")),
      h("p", { class: "tip", style: "margin-bottom:10px" }, "TA 在每个应用里都会照这里的写法对你。忙起来不聊、拌了嘴，都不会倒退。"), form,
      h("div", { style: "margin-top:10px" }, toggle("停在这个阶段", "不打开的话，会从你选的地方继续往前走", held, on => { held = on; })),
      field("TA 怎么看你", view),
      h("div", { class: "row", style: "margin-top:16px" }, button("保存", () => {
        const own = Object.fromEntries(words.flatMap((w, i) => {
          const s = b.stages[i], name = w.name.trim(), how = w.how.trim();
          return (name || s.usual.name) === s.name && (how || s.usual.how) === s.how ? [] : [[s.stage, { name, how }]];
        }));
        const change = { ...(pick !== b.stage && { stage: pick }), ...(held !== b.held && { held }), ...(Object.keys(own).length && { words: own }),
          ...(view.value.trim() !== (b.view?.text ?? "") && { view: view.value.trim() }) };
        return Object.keys(change).length ? keep(change) : show(b);
      }, "main"), h("button", { onclick: () => show(b) }, "取消"), b.chosen && button("交给日子决定", () => keep({ stage: null }), "link")));
  }
  show(first);
  return box;
}

/* ---------- 外面 */
const degrees = n => n < 0 ? `零下 ${-n} 度` : n + " 度";
const sky = w => h("p", { class: "sky" }, w.name, h("b", null, [w.now.word, degrees(w.now.temp)].filter(Boolean).join("，")),
  h("span", { class: "tip" }, `${w.away ? `那边 ${w.clock}，全天` : "今天"}${w.text}　天气来自 Open-Meteo`));
const cityWords = c => [c.name, c.region].filter(Boolean).join("，");
const LIVES = [["same", "和你在同一座城市"], ["own", "住在别的城市"], ["off", "不看天气"]];
/* Where TA lives. Your own city belongs to every companion, so it is chosen in Anima. */
function outside(first) {
  const box = h("div");
  const save = async (mode, place) => { try { show(await ask("save_outside", { mode, ...(place && { place }) })); } catch (error) { toast(error.message); show(first); } };
  function show(now, finding) {
    first = now;
    const q = h("input", { maxLength: 40, placeholder: "城市名，例如 杭州", "aria-label": "TA 住在哪座城市" }), found = h("div", { class: "row", style: "margin-top:10px" });
    const look = button("查找", async () => {
      if (!q.value.trim()) throw new Error("先写一个城市名");
      const { found: list } = await ask("find_city", { q: q.value });
      found.replaceChildren(...(list.length ? list.map(c => button(cityWords(c), () => save("own", c))) : [h("p", { class: "quiet" }, "没有找到，换成它所在的城市试试。")]));
    });
    q.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); look.click(); } });
    box.replaceChildren(
      segmented(LIVES, finding ? "own" : now.mode, mode => mode === "own" ? now.place && !finding ? save("own", now.place) : show(now, true) : save(mode)),
      finding ? h("div", { style: "margin-top:12px" }, h("div", { class: "row" }, h("div", { class: "grow" }, q), look), found,
        h("p", { class: "tip", style: "margin-top:8px" }, "常见城市在本机就能查到，查不到的才用你写的名字去问 Open-Meteo。选好以后，每几个小时用城市的大致位置取一次天气。"))
        : h("div", { style: "margin-top:12px" }, now.weather.map(sky),
          now.trouble && h("p", { class: "tip warn" }, now.trouble),
          now.mode === "same" && !now.yours && h("p", { class: "quiet" }, "还没有选你的城市。在 Anima 的「TA 的生活」里选一次，所有伙伴都会知道。"),
          now.mode === "own" && h("p", { class: "tip" }, `TA 住在${cityWords(now.place)}。　`, h("button", { class: "link", onclick: () => show(now, true) }, "换一座")),
          now.mode === "off" && h("p", { class: "quiet" }, "问起天气时，TA 会直说自己看不到。")) );
    if (finding) q.focus();
  }
  show(first);
  return section("外面的天气", box);
}

/* ---------- 今天 */
async function today() {
  const turn = app.turn, started = performance.now();
  const home = await ask("look"), { mood } = home;
  if (turn !== app.turn) return [];
  $("name").textContent = home.name;
  const known = Math.max(1, Math.floor((Date.now() - new Date(home.met_at)) / 86400000) + 1);
  const words = h("div");
  const read = () => words.replaceChildren(
    h("p", { class: "mood" }, mood.enabled ? mood.mood : "心情已关"),
    mood.enabled && mood.reason ? h("p", { class: "why" }, asYou(mood.reason)) : "",
    h("p", { class: "quiet", style: "margin-top:12px" }, `你们认识的第 ${known} 天` + (home.address ? `，TA 叫你「${home.address}」` : "")),
    mood.enabled ? h("div", { class: "row tight" }, h("button", { class: "link", onclick: fix }, "改一下心情"),
      mood.felt?.id && button("TA 没有这样想", async () => { await ask("forget_mood", { id: mood.felt.id }); open("today"); }, "link")) : "");
  function fix() {
    const name = h("input", { value: mood.mood, maxLength: 24, "aria-label": "心情" }), note = h("input", { value: asYou(mood.reason ?? ""), maxLength: 160, "aria-label": "原因", placeholder: "为什么（可以不写）" });
    words.replaceChildren(h("div", { style: "display:grid;gap:8px" }, name, note, h("div", { class: "row" },
      button("保存", async () => { if (!name.value.trim()) throw new Error("先写一个心情"); await ask("mood", { mood: name.value, note: note.value }); open("today"); }, "main"),
      h("button", { onclick: read }, "取消"))));
    name.focus();
  }
  read();
  const out = [h("section", { class: "now" }, flame(mood), words)];
  if (home.note) {
    const remaining = (home.note.visible_seconds ?? 60) * 1000 - (performance.now() - started);
    const resolve = async (action, never = false) => {
      if (turn !== app.turn) return;
      try {
        await ask(action, { id: home.note.id, ...(never && { never }) });
        if (action === "answer" && turn === app.turn) toast("这句话已经放进你们的对话");
      } finally { if (turn === app.turn) void open("today"); }
    };
    if (remaining > 0 && !document.hidden) {
      const card = section(home.note.topic === "interest" ? "TA 想分享的想象日常" : "TA 有话想说",
        h("p", { class: "said" }, "「" + home.note.text + "」"), h("p", { class: "tip" }, "因为" + asYou(home.note.reason)),
        h("div", { class: "row", style: "margin-top:12px" }, button("看到了", () => resolve("answer"), "main"),
          button("这句算了", () => resolve("dismiss")), button("这类事以后别提", () => resolve("dismiss", true), "link")));
      card.dataset.pending = "true";
      setTimeout(() => { if (turn === app.turn) card.remove(); }, remaining);
      out.push(card);
    }
  }
  if (home.bond?.enabled) out.push(bond(home.bond));
  const plan = label => button(label, async () => { toast("正在写，要等一会儿"); await ask("new_day"); open("today"); }, "link");
  const around = home.outside, dayWords = around && [around.lunar && "农历" + around.lunar, ...around.today].filter(Boolean).join("，");
  out.push(section(["TA 的今天", dayWords && h("span", { class: "quiet" }, dayWords)].filter(Boolean), around?.weather && sky(around.weather), home.today
    ? [h("p", { class: "tip" }, "想象日常，只属于 TA 自己。"),
       home.today.now && !home.today.hours.some(x => x.when === "now") && h("p", { class: "doing" }, "此刻 · " + home.today.now.doing),
       h("ol", { class: "day" }, home.today.hours.map(x => h("li", { class: x.when === "now" ? "now-here" : x.when },
         h("time", null, x.at), h("span", null, (x.when === "now" ? "此刻 · " : "") + x.doing,
           x.when === "now" && x.energy && h("span", { class: "tip" }, "　精力" + x.energy))))),
       home.today.topic && h("p", { class: "tip", style: "margin-top:8px" }, "今天惦记着「" + home.today.topic + "」"),
       home.today.now && h("p", { class: "tip" }, "在本人私聊里问「你现在在忙什么」，可以接着聊。"),
       h("div", { style: "margin-top:6px" }, plan("换一份安排"))]
    : home.life.day ? h("p", { class: "quiet" }, "今天的还没写，平时早上五点以后会自己写。　", plan("现在写一份"))
    : h("p", { class: "quiet" }, "还没有打开。打开后 TA 每天会有自己的安排，在 QQ 里问「在干嘛」也答得上来。　", h("button", { class: "link", onclick: () => open("first") }, "去打开"))));
  const fact = (n, label, tab, inner) => h("button", { onclick: () => open(tab, inner) }, h("b", null, String(n)), label);
  out.push(section("攒下的", h("div", { class: "facts" }, fact(home.counts.memories, "条记忆", "memory"),
    home.counts.waiting > 0 && fact(home.counts.waiting, "条等你核对", "memory", "waiting"), fact(home.counts.diary, "篇日记", "time", "diary"),
    home.dates[0] ? fact(home.dates[0].days || "今天", home.dates[0].days ? "天后是「" + home.dates[0].title + "」" : "是「" + home.dates[0].title + "」", "time", "dates") : fact(0, "个重要的日子", "time", "dates"))));
  return out;
}

/* ---------- 记忆 */
async function memory(inner = "all") {
  const list = h("ul", { class: "list" }), more = h("div"), find = h("input", { type: "search", placeholder: "找一找", "aria-label": "搜索记忆" });
  let show = inner, turn = 0;
  const row = m => {
    const li = h("li"), gone = show === "trash";
    const mark = (label, action, after) => button(label, async () => { const { memory: now } = await ask("mark", { id: m.id, revision: m.revision, action }); after(now); }, "link");
    const view = () => li.replaceChildren(h("p", { class: "text" }, asYou(m.content)), h("div", { class: "meta" },
      h("span", null, day(m.occurred_at || m.created_at)), !!m.pinned && h("span", { class: "tag" }, "已铭刻"), !!m.locked && h("span", { class: "tag" }, "已锁定"),
      m.temporal === "expired" && h("span", { class: "tag" }, "已过期"), m.cues === "*" ? h("span", null, "一直记在心上") : m.cues && h("span", null, "提到「" + m.cues.split("\n").join("、") + "」会想起"),
      h("span", { class: "acts" }, gone ? mark("放回来", "restore", () => { li.remove(); toast("已经放回来了"); }) : [
        !m.locked && h("button", { class: "link", onclick: edit }, "修改"),
        mark(m.pinned ? "取消铭刻" : "铭刻", m.pinned ? "unpin" : "pin", now => { m = now; view(); }),
        mark(m.locked ? "解锁" : "锁定", m.locked ? "unlock" : "lock", now => { m = now; view(); }),
        !m.locked && mark("删掉", "trash", now => { li.hidden = true; toast("删掉了", "撤销", async () => {
          try { m = (await ask("mark", { id: now.id, revision: now.revision, action: "restore" })).memory; li.hidden = false; view(); } catch (error) { toast(error.message); } }); })])));
    function edit() {
      const text = h("textarea", { value: m.content, maxLength: 4000, "aria-label": "记忆内容" });
      const cues = h("input", { value: m.cues === "*" ? "" : (m.cues ?? "").split("\n").join("、"), placeholder: "提到哪些词就想起它，用顿号隔开（可以不填）", "aria-label": "触发词" });
      li.replaceChildren(text, h("p", { class: "tip", style: "margin:4px 0 8px" }, "这里的「用户」就是你。"), m.cues === "*" ? "" : cues, h("div", { class: "row", style: "margin-top:10px" },
        button("保存", async () => { m = (await ask("change", { id: m.id, revision: m.revision, content: text.value, ...(m.cues === "*" ? {} : { cues: cues.value }) })).memory; view(); }, "main"),
        h("button", { onclick: view }, "取消")));
      text.focus();
    }
    view();
    return li;
  };
  const candidate = c => {
    const li = h("li"), text = h("textarea", { value: c.content, "aria-label": "要记住的内容", hidden: true });
    const words = h("p", { class: "text" }, asYou(c.content));
    const leave = () => { li.remove(); if (!list.children.length) safely(); };
    const settle = (label, replace, cls) => button(label, async () => { await ask("accept", { id: c.id, replace, ...(text.hidden ? {} : { content: text.value }) }); leave(); toast("记住了"); }, cls);
    li.append(words, text, c.said ? h("p", { class: "quote" }, (c.by === "user" ? "你说过：" : "TA 说过：") + c.said) : "", c.instead ? h("p", { class: "tip" }, "和现在记着的不一样：" + asYou(c.instead)) : "",
      h("div", { class: "row", style: "margin-top:10px" }, settle("记住", false, "main"), c.instead && settle("记住，并替换旧的", true),
        h("button", { onclick: () => { text.hidden = false; words.hidden = true; text.focus(); } }, "改几个字"),
        button("不用记", async () => { await ask("reject", { id: c.id }); leave(); }, "link")));
    return li;
  };
  async function load(offset = 0) {
    const mine = ++turn;
    if (show === "waiting") {
      const { items } = await ask("waiting");
      if (mine !== turn) return;
      list.replaceChildren(...items.map(candidate)); more.replaceChildren();
    } else {
      const found = await ask("memories", { q: find.value.trim(), show, offset });
      if (mine !== turn) return;
      if (!offset) list.replaceChildren();
      list.append(...found.items.map(row));
      more.replaceChildren(found.more ? button("再看一些", () => load(offset + found.items.length)) : "");
    }
    if (!list.children.length) more.replaceChildren(h("p", { class: "quiet" }, show === "waiting" ? "没有等你核对的。" : show === "trash" ? "最近没有删掉什么。" : find.value ? "没有找到。" : "TA 还没有记住什么。"));
  }
  const safely = () => load().catch(error => toast(error.message));
  let wait;
  find.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(safely, 280); });
  const fresh = h("textarea", { class: "brief", placeholder: "比如：我不吃香菜，点菜的时候提醒我", maxLength: 4000, "aria-label": "告诉 TA 一件事" });
  const say = h("input", { placeholder: "比如：周末吃什么好", "aria-label": "一句话" }), hits = h("ul", { class: "list" });
  const views = [["all", "全部"], ["pinned", "铭刻的"], ["waiting", "等你核对"], ["trash", "最近删掉的"]];
  await load();
  return [
    section("告诉 TA 一件事", fresh, h("div", { class: "row", style: "margin-top:10px" }, button("记住", async () => {
      if (!fresh.value.trim()) throw new Error("先写下要记的事");
      await ask("remember", { content: fresh.value }); fresh.value = ""; toast("记住了"); if (show === "all") await load();
    }, "main"))),
    section(["TA 记得的", segmented(views, show, key => { show = key; find.hidden = key === "waiting"; safely(); })], find, list, more),
    section("这句话会让 TA 想起什么", h("div", { class: "row" }, h("div", { class: "grow" }, say), button("看一看", async () => {
      if (!say.value.trim()) throw new Error("先写一句话");
      const { items } = await ask("recall", { message: say.value });
      hits.replaceChildren(...(items.length ? items.map(t => h("li", { class: "text" }, asYou(t))) : [h("li", { class: "quiet" }, "什么都没想起来。可以给相关的记忆加几个触发词。")]));
    })), h("p", { class: "tip", style: "margin-top:6px" }, "只在你的电脑上查，不会发给模型。"), hits)];
}

/* ---------- 日子 */
const KIND = { memory: "记住了", talk: "聊天", scene: "和别的伙伴", diary: "日记", met: "你们认识的那天" };
async function time(inner = "line") {
  const body = h("div");
  const views = { line, diary, dates, reminders };
  const go = async key => { try { body.replaceChildren(h("p", { class: "quiet" }, "正在翻…")); body.replaceChildren(...[await views[key]()].flat()); } catch (error) { body.replaceChildren(h("p", { class: "quiet" }, error.message)); } };
  async function line() {
    const list = h("ul", { class: "list line" }), more = h("div");
    let shown = "";
    async function load(before = "") {
      const page = await ask("line", { before });
      list.append(...page.items.map(x => {
        const words = [x.title, x.text, x.content, x.note, x.summary, x.reason].filter(v => typeof v === "string" && v.trim());
        const date = day(x.at), first = date !== shown;
        shown = date;
        return h("li", { class: first ? "" : "same" }, h("time", null, first ? date : ""), h("div", null, h("p", { class: "text" }, asYou(words[0] ?? KIND[x.type] ?? "")),
          words[1] && words[1] !== words[0] ? h("p", { class: "tip" }, asYou(words[1]).slice(0, 160)) : "",
          h("div", { class: "meta" }, words.length > 0 && KIND[x.type] && h("span", null, KIND[x.type]), x.mood && h("span", null, x.mood), PLACES[x.platform] && h("span", null, PLACES[x.platform]))));
      }));
      more.replaceChildren(page.next ? button("再往前", () => load(page.next)) : "");
      if (!list.children.length) more.replaceChildren(h("p", { class: "quiet" }, "你们的故事还没开始。聊几句再来看。"));
    }
    await load();
    return [list, more];
  }
  async function diary() {
    const shelf = await ask("diary"), model = shelf.life.model, blank = shelf.days.filter(d => !d.written);
    const pick = h("select", { "aria-label": "哪一天" }, blank.map(d => h("option", { value: d.day }, plainDay(d.day))));
    const read = async id => {
      const e = await ask("entry", { id });
      const show = () => body.replaceChildren(h("button", { class: "link", onclick: () => go("diary") }, "← 所有日记"), h("h2", { style: "margin:14px 0 2px;font-size:22px" }, e.title),
        h("p", { class: "tip", style: "margin-bottom:16px" }, plainDay(e.first_day) + (e.mood ? "　" + e.mood : "")), h("p", { class: "entry" }, e.body),
        e.grounds?.length ? h("details", { style: "margin-top:22px" }, h("summary", { class: "quiet" }, "写的时候看了哪几句话"), e.grounds.map(g => h("p", { class: "quote" }, g.text))) : "",
        h("div", { class: "row tight", style: "margin-top:18px" }, h("button", { class: "link", onclick: edit }, "修改"), sure("删掉", "再点一次，删掉这篇", async () => { await ask("drop_entry", { id }); go("diary"); })));
      const edit = () => {
        const title = h("input", { value: e.title, maxLength: 40, "aria-label": "标题" }), text = h("textarea", { value: e.body, maxLength: 4000, style: "min-height:240px", "aria-label": "正文" });
        body.replaceChildren(title, h("div", { style: "height:8px" }), text, h("div", { class: "row", style: "margin-top:10px" },
          button("保存", async () => { Object.assign(e, await ask("edit_entry", { id, title: title.value, body: text.value })); show(); }, "main"), h("button", { onclick: show }, "取消")));
      };
      show();
    };
    return [
      model && blank.length ? h("div", { class: "row", style: "margin-bottom:8px" }, h("span", { class: "quiet" }, "请 TA 写一篇"), pick, button("写", async () => {
        toast("正在写，通常要半分钟左右"); const e = await ask("write", { kind: "day", day: pick.value, model: model.key }); await read(e.id); }),
        h("span", { class: "tip" }, `会把那天的对话发给 ${model.provider_name} · ${model.model}`)) : "",
      shelf.entries.length ? h("ul", { class: "list" }, shelf.entries.map(e => h("li", null, h("button", { class: "link", style: "font:500 17px var(--serif);color:var(--ink)", onclick: () => read(e.id).catch(x => toast(x.message)) }, e.title),
        h("p", { class: "tip" }, e.opening + "…"), h("div", { class: "meta" }, h("span", null, e.kind === "review" ? "这个月" : plainDay(e.first_day)), e.mood && h("span", null, e.mood)))))
        : h("p", { class: "quiet" }, shelf.life.journal ? "聊得多的日子，TA 晚上会自己写。" : "还没有日记。可以在「主动」里让 TA 每天自己写。")];
  }
  async function dates(found) {
    const { items } = found ?? await ask("dates");
    const again = async result => body.replaceChildren(...await dates(result));
    const form = (d = { month: new Date().getMonth() + 1, day: new Date().getDate(), yearly: true, lead_days: 7 }) => {
      const title = h("input", { value: d.title ?? "", maxLength: 40, placeholder: "比如：第一次一起看海" }), when = h("input", { type: "date", value: `${d.year ?? new Date().getFullYear()}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}` });
      let yearly = d.yearly;
      const lead = h("input", { type: "number", min: 0, max: 60, value: d.lead_days, style: "width:90px" });
      const box = h("div", { style: "display:grid;gap:4px" }, field("什么日子", title), field("哪一天", when), toggle("每年都过", "", yearly, v => { yearly = v; }), field("提前几天开始惦记", lead),
        h("div", { class: "row", style: "margin-top:12px" }, button(d.id ? "保存" : "记下", async () => {
          const [year, month, date] = when.value.split("-").map(Number);
          if (!title.value.trim() || !year) throw new Error("写下名字和日期");
          await again(await ask(d.id ? "change_date" : "add_date", { ...(d.id ? { id: d.id } : {}), title: title.value, year, month, day: date, yearly, lead_days: Math.min(60, Math.max(0, Math.round(+lead.value || 0))) }));
        }, "main"), h("button", { onclick: () => go("dates") }, "取消")));
      body.replaceChildren(box); title.focus();
    };
    return [h("div", { style: "margin-bottom:8px" }, h("button", { onclick: () => form() }, "记一个日子")),
      items.length ? h("ul", { class: "list" }, items.map(d => h("li", null, h("div", { class: "row", style: "justify-content:space-between" }, h("p", { style: "font:500 17px var(--serif)" }, d.title), h("span", { class: "quiet" }, d.days < 0 ? "已经过了" : d.days ? d.days + " 天后" : "就是今天")),
        h("div", { class: "meta" }, h("span", null, plainDay(d.next_on)), d.turns && h("span", null, "第 " + d.turns + " 年"), h("button", { class: "link", onclick: () => form(d) }, "修改"), sure("删掉", "再点一次，删掉", async () => again(await ask("drop_date", { id: d.id })))))))
        : h("p", { class: "quiet" }, "生日、纪念日、约好的那天，记下来 TA 会惦记着。")];
  }
  const spaced = place => /^\w/.test(place) ? " " + place + " " : place;
  async function reminders(found) {
    const shelf = found ?? await ask("reminders");
    const again = async result => body.replaceChildren(...await reminders(result)), name = r => r.what || "叫你一声";
    const text = h("input", { maxLength: 300, placeholder: "明天下午三点交房租", "aria-label": "什么时候提醒什么" });
    const add = button("记下", async () => {
      if (!text.value.trim()) throw new Error("写清时间和事情");
      const made = await ask("add_reminder", { text: text.value.trim() });
      toast("记下了：" + made.added.map(r => r.when + "，" + name(r)).join("；")); await again(made);
    }, "main");
    text.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) add.click(); });
    const form = r => {
      const what = h("input", { value: r.what, maxLength: 120, placeholder: "不写就只叫你一声" });
      const timed = !r.repeat || "at" in r.repeat, when = timed && h("input", r.repeat ? { type: "time", value: r.repeat.at } : { type: "datetime-local", value: r.at });
      body.replaceChildren(h("div", { style: "display:grid;gap:4px" }, field("提醒你", what),
        timed && field(r.repeat ? "几点（" + r.when.split(" ").slice(0, -1).join(" ") + "）" : "什么时候", when),
        h("div", { class: "row", style: "margin-top:12px" }, button("保存", async () => {
          if (timed && !when.value) throw new Error("选一个时间");
          const moved = timed && when.value !== (r.repeat ? r.repeat.at : r.at);
          await again(await ask("change_reminder", { id: r.id, revision: r.revision, what: what.value.trim(), ...(moved ? r.repeat ? { repeat: { ...r.repeat, at: when.value } } : { at: when.value } : {}) }));
        }, "main"), h("button", { onclick: () => go("reminders") }, "取消"))));
      what.focus();
    };
    const said = s => s.state === "missed" ? "，那时没开着" : s.lost ? "，没送到" + spaced(s.place).trimEnd() : s.arrived ? "，送到" + spaced(s.place).trimEnd() : "";
    return [h("div", { class: "row" }, h("div", { class: "grow" }, text), add),
      h("p", { class: "tip", style: "margin:6px 0 14px" }, "平时直接跟 TA 说「十分钟后提醒我关火」就行，不用来这里写。"),
      shelf.items.length ? h("ul", { class: "list" }, shelf.items.map(r => h("li", null,
        h("div", { class: "row", style: "justify-content:space-between" }, h("p", { style: "font:500 17px var(--serif)" }, name(r)), h("span", { class: "quiet" }, r.on ? r.when : "停着")),
        h("div", { class: "meta" }, h("span", null, "在" + spaced(r.place) + "里提醒"), h("button", { class: "link", onclick: () => form(r) }, "修改"),
          r.repeat && button(r.on ? "先停一停" : "重新开始", async () => again(await ask("change_reminder", { id: r.id, revision: r.revision, on: !r.on })), "link"),
          sure("删掉", "再点一次，删掉", async () => again(await ask("drop_reminder", { id: r.id })))))))
        : h("p", { class: "quiet" }, "现在没有提醒。"),
      shelf.said.length > 0 && h("div", { style: "margin-top:26px" }, h("h3", null, "最近提醒过"), h("ul", { class: "list" }, shelf.said.map(s => h("li", null, h("p", null, s.what || "叫你一声"), h("div", { class: "meta" }, h("span", null, s.at + said(s))))))),
    ].filter(Boolean);
  }
  go(inner);
  return [section(["日子", segmented([["line", "一路走来"], ["diary", "日记"], ["dates", "重要的日子"], ["reminders", "提醒"]], inner, go)], body)];
}

/* ---------- 说话 */
async function speaking() {
  const [{ manner, address: called, revision: at, words }, heard] = await Promise.all([ask("manner"), aloud()]);
  let m = manner, address = called, revision = at;
  const draft = structuredClone(m), once = text => [...new Set(text.split(/[、,，\n]+/).map(t => t.trim()).filter(Boolean))];
  const call = h("input", { value: address, maxLength: 40, placeholder: "TA 平时怎么叫你" }), self = h("input", { value: m.self_name, maxLength: 12, placeholder: "不填就用「我」" });
  const phrases = h("textarea", { value: m.phrases.join("\n"), placeholder: "一行一句，最多 12 句" }), avoid = h("textarea", { value: m.avoid.join("\n"), placeholder: "一行一句，最多 40 句" });
  const own = h("textarea", { value: m.prompt, maxLength: 1200, placeholder: "还想交代什么，直接写。只在私聊里用。" });
  const signs = h("div"), addSign = (s = { you: "", ta: "" }) => signs.append(h("div", { class: "pair" }, h("input", { value: s.you, maxLength: 40, placeholder: "你说", "aria-label": "你说" }), h("input", { value: s.ta, maxLength: 120, placeholder: "TA 懂的意思，或怎么回", "aria-label": "意思" }), h("button", { type: "button", onclick: e => e.currentTarget.parentElement.remove() }, "去掉")));
  m.signs.forEach(addSign);
  const pick = (key, items) => h("select", { onchange: e => { draft[key] = e.target.value; draft[key + "_own"] = ""; } }, items.map(([k, label]) => h("option", { value: k, selected: k === m[key] }, label)));
  const areas = Object.fromEntries([["personality", "性格"], ["speaking_style", "说话的样子"], ["background", "来历和背景"]].map(([k, label]) => [k, [label, h("textarea", { value: words[k] })]]));
  const line = h("input", { placeholder: "跟 TA 说一句", "aria-label": "试一句" }), reply = h("p", { class: "said" });
  return [
    section("怎么说话", field("TA 怎么叫你", call), field("TA 怎么叫自己", self),
      h("div", { class: "row", style: "gap:22px" }, field("一次说多少", pick("length", [["auto", "看情况"], ["short", "一两句"], ["medium", "三五句"], ["long", "多说一些"]])),
        field("表情符号", pick("emoji", [["auto", "随 TA"], ["none", "不用"], ["some", "偶尔"], ["many", "常用"]])), field("动作描写", pick("actions", [["auto", "随 TA"], ["none", "不写"], ["some", "可以写一点"]]))),
      field("口头禅", phrases), field("少说的话", avoid),
      h("div", { class: "field" }, h("span", null, "只有你们懂的暗号"), signs, h("div", null, h("button", { type: "button", onclick: () => addSign() }, "加一个"))),
      field("还想交代的", own),
      h("div", { class: "row", style: "margin-top:16px" }, button("保存", async () => {
        const pairs = [...signs.children].map(p => { const [a, b] = p.querySelectorAll("input"); return { you: a.value.trim(), ta: b.value.trim() }; }).filter(p => p.you && p.ta);
        const saved = await ask("save_manner", { revision, address: call.value.trim(), manner: { ...draft, self_name: self.value, phrases: once(phrases.value), avoid: once(avoid.value), signs: pairs, prompt: own.value } });
        ({ manner: m, address, revision } = saved); toast("保存了，下一句就生效");
      }, "main"))),
    heard, section("TA 是谁", Object.values(areas).map(([label, area]) => field(label, area)), h("div", { class: "row", style: "margin-top:16px" },
      button("保存", async () => { await ask("save_words", Object.fromEntries(Object.entries(areas).map(([k, [, area]]) => [k, area.value]))); toast("保存了"); }, "main"), h("span", { class: "tip" }, "每次保存都会留一份旧的，可以在 Anima 里退回。"))),
    section("试一句", h("div", { class: "row" }, h("div", { class: "grow" }, line), button("说", async () => {
      if (!line.value.trim()) throw new Error("先写一句话");
      reply.textContent = "…"; try { const said = await ask("attempt", { message: line.value }); reply.textContent = said.reply ?? said.note; } catch (error) { reply.textContent = ""; throw error; }
    })), h("p", { class: "tip", style: "margin:6px 0 12px" }, "用 Anima 里选的对话模型回答，不会记进你们的对话。QQ 里用的是 AstrBot 选的模型，口气可能有差别。"), reply)];
}

/* ---------- 用语音说话 */
const ALOUD = { off: ["只打字", "想听的时候也不发。"], asked: ["想听才发", "你说「发条语音」「想听你的声音」，或者你自己先发了语音，TA 就用语音回。"],
  some: ["偶尔也发", "除了你想听的时候，晚安、想你这样的时刻也会多一点。"], always: ["能说就说", "能说出来的都用语音，代码、链接和长的内容照样打字。"] };
async function aloud() {
  if (app.link.platform !== "qq") return "";
  let page = await ask("aloud").catch(() => null);  // An older Anima does not know this yet.
  if (!page) return "";
  const box = h("div"), own = () => page.own;
  const save = async next => {
    try { page = await ask("save_aloud", { often: page.often, source: page.source, revision: page.revision, ...next }); } catch (error) { toast(error.message); page = await ask("aloud").catch(() => page); }
    draw();
  };
  const draw = () => {
    const on = page.often !== "off", bot = app.link.voice === "bot", mine = page.source === "own";
    const line = app.link.voice === "host" ? "AstrBot 自己的「文本转语音」开着，每句话都由它读，这里就不再管了。"
      : app.link.mode === "capture" ? "这条连接只记录，不让 TA 想起什么，所以也发不了语音。"
      : !on ? "" : mine ? (own().can ? (own().engine === "cloud" ? `用 TA 在 Anima 里的声音，要读的话会发给${own().name}，可能产生费用。` : `用电脑自带的「${own().name}」，不联网，不花钱。`) + (own().note ? own().note + "。" : "") : own().note + "，现在发不了语音。")
      : bot ? "用 AstrBot 里配好的语音服务，可能产生费用。" : "AstrBot 里没有找到能用的语音服务，请先到「服务提供商」里加一个「文本转语音」。";
    const stuck = app.link.voice === "host" || app.link.mode === "capture" || on && (mine ? !own().can : !bot);
    box.replaceChildren(segmented(Object.entries(ALOUD).map(([k, [name]]) => [k, name]), page.often, often => save({ often })),
      h("p", { class: "tip", style: "margin-top:8px" }, ALOUD[page.often][1]),
      on && (bot || !mine) ? h("div", { class: "row", style: "margin-top:12px" }, h("span", { class: "quiet" }, "用谁的声音"), segmented([["own", "TA 在 Anima 里的"], ["bot", "AstrBot 里配好的"]], page.source, source => save({ source }))) : "",
      line ? h("p", { class: "tip" + (stuck ? " warn" : ""), style: "margin-top:8px" }, line) : "",
      on && !stuck && page.trouble ? h("p", { class: "tip warn" }, "上一次没说出来：" + page.trouble) : "",
      on && !stuck ? h("div", { style: "margin-top:12px" }, button("发一条到 QQ 听听", async () => { await bridge.apiPost("speak", { link: app.link.id }); toast("发出去了，去 QQ 听听"); })) : "");
  };
  draw();
  return section("在 QQ 里发语音", box);
}

/* ---------- 主动 */
const TOPIC = { dates: ["记下的日子", "生日、纪念日快到时，还有春节、中秋这样的节日"], plans: ["说好的事", "你提过的计划到了那天"], worries: ["你的心事", "你说过难受或紧张，隔一阵问候一句"], silence: ["很久没聊", "四天以上没说话时，只提一次"], weather: ["变天的时候", "你的城市要下雨、下雪或突然降温时。先选好城市"] };
const NOTE = n => n.arrived_at ? "送到了" : n.state === "answered" ? "你看过了" : n.state === "dismissed" ? "收起来了" : n.handed_at ? "交给了 AstrBot，没有收到回执" : "在等你看";
async function first(found, started = performance.now()) {
  const turn = app.turn, link = app.link.id;
  const active = () => turn === app.turn && app.link?.id === link && app.tab === "first";
  // A 1.5 host does not know about sharing, pausing or revisions. Do not send it new keys.
  const [answer, around] = await Promise.all([found ?? ask("life"), ask("outside").catch(() => null)]);
  if (!active()) return [];
  const { life, standing, deliver } = answer, model = life.model;
  const keys = ["day", "journal", "care", "share", "care_paused", "revision", "weekly", "quiet_from", "quiet_to", "topics", "asks"];
  const rules = Object.fromEntries(keys.filter(key => key in life).map(key => [key, life[key]]));
  const blocked = !model || life.stale;
  let saving = false;
  const write = async (action, payload) => {
    if (saving || !active()) return;
    saving = true;
    const inputs = [...$("page").querySelectorAll("input:not(:disabled),select:not(:disabled),button:not(:disabled)")];
    inputs.forEach(el => { el.disabled = true; });
    try {
      const start = performance.now();
      const result = await ask(action, payload);
      if (!active()) return;
      const nodes = await first(result, start);
      if (active()) $("page").replaceChildren(...nodes.filter(Boolean));
    } catch (error) {
      // Reload after a conflict or a lost response. Never retry the write automatically.
      if (active()) { toast(error.message); void open("first"); }
    } finally {
      inputs.forEach(el => { el.disabled = false; });
      saving = false;
    }
  };
  const save = (change, approve = false) => {
    const next = { ...rules, ...change };
    const useModel = (next.day || next.journal || next.care) && (approve || !life.stale);
    return write("save_life", { ...next, model: useModel ? model?.key ?? "" : "" });
  };
  const line = (key, title, tip) => toggle(title, tip, rules[key], v => save({ [key]: v }), blocked && !rules[key]);
  const hours = Array.from({ length: 24 }, (_, i) => [i, i + " 点"]);
  const choose = (key, items) => h("select", { disabled: blocked, onchange: e => save({ [key]: Number(e.target.value) }) },
    items.map(([v, label]) => h("option", { value: v, selected: v === rules[key] }, label)));
  const thing = h("input", { maxLength: 60, "aria-label": "想问的事", placeholder: "比如，问我今天有没有练琴" });
  const hour = h("select", { "aria-label": "几点" }, hours.map(([v, label]) => h("option", { value: v, selected: v === 20 }, label)));
  const weekdays = [..."一二三四五六日"].map(name => h("button", { type: "button", "aria-label": "周" + name, "aria-pressed": "false",
    onclick: e => e.currentTarget.setAttribute("aria-pressed", String(e.currentTarget.getAttribute("aria-pressed") !== "true")) }, name));
  const asks = rules.asks ?? [];
  const remaining = n => (n.visible_seconds ?? 60) * 1000 - (performance.now() - started);
  const notes = standing.notes.filter(n => n.state !== "waiting" || (!document.hidden && remaining(n) > 0));
  const recent = n => {
    const li = h("li", null, h("p", { class: "text", style: "font-family:var(--serif)" }, n.text),
      h("p", { class: "tip" }, "因为" + asYou(n.reason)), h("div", { class: "meta" }, h("span", null, ago(n.written_at)), h("span", null, NOTE(n))));
    if (n.state === "waiting") {
      li.dataset.pending = "true";
      setTimeout(() => li.remove(), remaining(n));
    }
    return li;
  };
  return [
    section("TA 现在", h("p", { class: "said" }, standing.text), h("p", { class: "tip" }, rules.care
      ? `最近七天主动说过 ${standing.week} 次，上限 ${standing.weekly} 次。` : "打开「主动开口」以后，这里会说明 TA 为什么说、为什么没说。")),
    section("TA 自己的时间", !model && h("p", { class: "tip" }, "先在 Anima 里连上一个对话模型。"),
      life.notice && h("p", { class: "tip warn" }, life.notice),
      life.stale && model && button("改用 " + model.model, () => save({}, true)),
      line("day", "TA 的一天", "每天接着昨天的安排和兴趣往下过。想象日常不会记成共同经历。"),
      line("journal", "自己写日记", "只用你们真实的私聊写日记，月初回看上个月。"),
      line("care", "主动开口", "有缘由才留言。安静时段和聊过后的两小时内不打扰。"),
      "share" in rules && line("share", "主动分享兴趣", "默认关闭。作息和主动开口都开启、且没有暂停时，偶尔分享想象日常里的兴趣。和主动消息共用上限。"),
      rules.care && "care_paused" in rules && h("div", { class: "care-pause" },
        h("span", { class: "tip" }, rules.care_paused ? "主动消息已暂停，保留你的设置" : "暂时不想被打扰时，可以暂停留言"),
        !blocked || !rules.care_paused ? button(rules.care_paused ? "恢复主动消息" : "暂停主动消息", () => save({ care_paused: !rules.care_paused })) : null),
      model && h("p", { class: "tip", style: "margin-top:6px" }, `打开就表示同意把需要的内容发给 ${model.provider_name} · ${model.model}。自动写作每天最多尝试 ${life.tries} 次。`)),
    around && outside(around),
    rules.care && section("什么时候开口", h("div", { class: "row", style: "gap:22px" },
      field("每七天最多", choose("weekly", [1, 2, 3, 4, 5, 6, 7].map(n => [n, n + " 次"]))),
      field("安静时段从", choose("quiet_from", hours)), field("到", choose("quiet_to", hours))),
      h("p", { class: "tip", style: "margin-top:10px" }, (rules.quiet_from === rules.quiet_to ? "起止相同，全天都可以。" : "") +
        "优先提醒和真实事件。主动消息至少相隔 20 小时，连续两次没回应就等三天。你定的问候不计次数和间隔，仍遵守安静时段和暂停。"),
      h("div", { style: "margin-top:12px" }, Object.entries(TOPIC).map(([key, [title, tip]]) => {
        const has = rules.topics.includes(key);
        return toggle(title, tip, has, v => save({ topics: v ? [...rules.topics, key] : rules.topics.filter(t => t !== key) }),
          blocked || (has && rules.topics.length === 1 && !asks.length && !rules.share));
      }))),
    rules.care && section("请 TA 记得问你", asks.length > 0 && h("ul", { class: "list" },
      asks.map(a => h("li", { class: "row", style: "justify-content:space-between" }, h("span", null, a.text,
        h("span", { class: "quiet" }, `　${a.days.length ? "周" + a.days.map(d => "一二三四五六日"[d]).join("、") : "每天"} ${a.hour} 点后`)),
        !blocked && button("去掉", () => save({ asks: asks.filter(x => x.id !== a.id) }), "link")))),
      !blocked && asks.length < 8 && h("div", { class: "ask-editor" }, thing,
        h("div", { class: "ask-days", role: "group", "aria-label": "星期几" }, weekdays),
        h("div", { class: "row" }, h("span", { class: "tip" }, "不选星期就是每天"), hour, button("加上", async () => {
          if (!thing.value.trim()) throw new Error("写下想被问到的事");
          const days = weekdays.flatMap((b, i) => b.getAttribute("aria-pressed") === "true" ? [i] : []);
          await save({ asks: [...asks, { id: Date.now().toString(36), text: thing.value.trim(), days, hour: Number(hour.value) }] });
        })))),
    section("送到哪里", deliver.can ? toggle("送到你的 QQ 私聊", "由 AstrBot 发出。关着时，话会留在「今天」和 Anima 里等你看。", deliver.on,
      v => write("deliver", { on: v })) : h("p", { class: "quiet" }, "目前只能送到你本人的 QQ 私聊。微信上的话会留在「今天」里等你看。"),
      deliver.hint === "home" && h("p", { class: "tip warn" }, "还不知道往哪里送。先在 QQ 里给 TA 发一句话。"),
      deliver.hint === "busy" && h("p", { class: "tip warn" }, "有另一个会主动说话的插件开着，TA 先不开口，免得抢话。"),
      deliver.can && h("div", { style: "margin-top:8px" }, button("发一条测试", async () => {
        if (!active()) return;
        await bridge.apiPost("greet", { link });
        if (active()) toast("发出去了，去 QQ 看看");
      }))),
    section("最近说过的", notes.length ? h("ul", { class: "list" }, notes.map(recent)) : h("p", { class: "quiet" }, "还没有主动说过话。"))];
}

/* ---------- 连接 */
function pairing(back) {
  const line = h("input", { placeholder: "anima1 http://… abp_…", autocomplete: "off", spellcheck: false, "aria-label": "配对串" });
  return h("div", null, h("ol", { class: "steps" },
    h("li", null, h("b", null, "打开 Anima。"), "还没装的话，到 ", h("code", null, "github.com/TJY723/Anima/releases"), " 下载，它要和 AstrBot 一样一直开着。"),
    h("li", null, h("b", null, "在 Anima 里生成配对串。"), "位置是「连接应用 → QQ 和微信」，选好伙伴、机器人和你的账号，记得留着「也能在 AstrBot 里打开 TA 的房间」。"),
    h("li", null, h("b", null, "五分钟内粘贴到这里。"), h("div", { class: "row", style: "margin-top:8px" }, h("div", { class: "grow" }, line), button("连上", async () => {
      const done = await bridge.apiPost("pair", { line: line.value }); line.value = "";
      toast(done.replaced ? `连上了${done.name}，旧的那条已经换下` : `连上了${done.name}`); await start(done.id);
    }, "main"), back && h("button", { onclick: back }, "取消")))));
}
async function connection() {
  app.state = await bridge.apiGet("state");
  const { links, others, settings } = app.state, home = app.link?.room && app.link.connected ? await ask("look").catch(() => null) : null;
  const box = h("div"), keep = async change => { Object.assign(settings, await bridge.apiPost("settings", { ...settings, ...change })); toast("保存了，下一条消息就生效"); };
  const safely = change => keep(change).catch(error => { toast(error.message); open("connection"); });
  return [
    section("机器人", h("ul", { class: "list" }, links.map(x => h("li", null, h("div", { class: "row", style: "justify-content:space-between" }, h("p", null, h("span", { class: "dot " + (x.connected ? "on" : "bad") }), `${x.name || "未知伙伴"} · ${PLACES[x.platform] ?? "还没连上"} ${x.bot}`), sure("移除", "再点一次，移除这条连接", async () => { await bridge.apiPost("unpair", { link: x.id }); toast("移除了。Anima 那边的授权也可以一并撤销"); await start(); })),
      h("p", { class: "tip" }, x.connected ? [{ both: "能想起，也会记录", recall: "只想起，不记录", capture: "只记录，不想起" }[x.mode], `${x.accounts} 个账号`, x.groups && `${x.groups} 个群`, x.persona ? "带着 TA 的性格" : "性格用 AstrBot 里写的"].filter(Boolean).join("，") : `连不上 ${x.where}。请确认 Anima 正在运行，或者重新配对。`)))),
      box, h("div", { style: "margin-top:8px" }, h("button", { onclick: () => box.replaceChildren(h("div", { style: "padding:12px 0" }, pairing(() => box.replaceChildren()))) }, "再连一位"))),
    home && section("TA 去过的地方", home.places.length ? h("ul", { class: "list" }, home.places.map(p => { const at = [p.heard_at, p.read_at].filter(Boolean).sort().at(-1); return h("li", { class: "row", style: "justify-content:space-between" }, h("span", null, p.label || PLACES[p.platform] || p.platform), h("span", { class: "quiet" }, at ? ago(at) : "还没用过")); })) : h("p", { class: "quiet" }, "还没在别处出现过。"),
      h("p", { class: "tip" }, h("span", { class: "dot " + ({ ok: "on", error: "bad" }[home.model.state] ?? "") }), home.model.state === "missing" ? "Anima 里还没有连对话模型。聊天照常，日记和主动开口写不了。" : `写日记和主动开口用 ${home.model.provider} · ${home.model.model}` + ({ ok: `，上次成功是${ago(home.model.at)}`, error: "，上次没有成功，请到 Anima 里检查", untried: "，还没用过" }[home.model.state] ?? ""))),
    section("聊天时", h("div", { class: "switch" }, h("span", null, h("h3", null, "等你把话说完"), h("span", { class: "tip" }, "你连着发几条时，停下这么久再合成一段一起回。")), h("select", { "aria-label": "等多久", onchange: e => safely({ gather_seconds: Number(e.target.value) }) }, [[0, "不等"], [2, "2 秒"], [3, "3 秒"], [5, "5 秒"], [8, "8 秒"]].map(([v, label]) => h("option", { value: v, selected: v === settings.gather_seconds }, label)))),
      toggle("道过别就不再抢话", "TA 说过晚安，你只回一句「晚安」「嗯」，就到这里为止。有问题照常回。", settings.rest_after_goodbye, v => safely({ rest_after_goodbye: v })),
      toggle("聊天里的指令", "在私聊里发「/伙伴 帮助」，可以看 TA 的今天、日记，或者让 TA 记一件事。只有你本人能用。", settings.chat_commands, v => safely({ chat_commands: v }))),
    others.length > 0 && section("还开着的同类插件", h("p", null, others.join("、")), h("p", { class: "tip" }, "它们也会往对话里加记忆，或者自己主动说话。两边一起开，回复可能重复。留一个就好。"))];
}

/* ---------- the frame */
/* ---------- stickers */
const KINDS = [["", "没有分类"], ["joy", "开心"], ["laugh", "好笑"], ["love", "喜欢"], ["shy", "害羞"], ["proud", "得意"], ["surprise", "惊讶"], ["puzzled", "疑惑"], ["speechless", "无语"], ["sad", "委屈"],
  ["angry", "生气"], ["tired", "累了"], ["comfort", "安慰"], ["cheer", "加油"], ["hello", "打招呼"], ["bye", "说再见"], ["yes", "答应"], ["no", "拒绝"], ["thanks", "谢谢"]];
const seen = new Map();
const pictureOf = async id => { if (!seen.has(id)) seen.set(id, (await ask("sticker", { id })).picture); return seen.get(id); };
/* Drawn anew: small, one frame, and without what a photo hides. */
async function redrawn(url) {
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error("这张图打不开"); });
  const scale = Math.min(1, 480 / Math.max(image.naturalWidth, image.naturalHeight, 1)), sheet = document.createElement("canvas");
  sheet.width = Math.max(1, Math.round(image.naturalWidth * scale)); sheet.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const paper = sheet.getContext("2d");
  paper.imageSmoothingQuality = "high"; paper.drawImage(image, 0, 0, sheet.width, sheet.height);
  return sheet.toDataURL("image/png");
}
const asData = file => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => fail(new Error("这张图打不开")); r.readAsDataURL(file); });
const forSending = async file => {
  if (file.type !== "image/gif") return redrawn(await asData(file));
  if (file.size > 2e6) throw new Error("动图请控制在 2 MB 以内");
  return asData(file);
};

async function stickers() {
  let box = await ask("stickers"), looks = !!box.eyes, stop = false, busy = false;
  const list = h("ul", { class: "stickers" }), rules = h("div"), work = h("p", { class: "tip", role: "status" }), tools = h("div", { class: "row tight" });
  const eyesName = () => `${box.eyes.name}（${box.eyes.model}）`;
  const look = async one => ask("look_sticker", { id: one.id, target: box.eyes.key, still: one.moving ? await redrawn(await pictureOf(one.id)) : "" });
  const put = one => { box.items = box.items.map(s => s.id === one.id ? one : s); };
  const lookAll = async some => {
    let done = 0;
    stop = false; busy = true;
    for (const one of some) {
      if (stop) break;
      work.replaceChildren(`正在认 ${done}/${some.length} `, h("button", { class: "link", onclick: () => { stop = true; } }, "停下"));
      try { put(await look(one)); } catch (error) { if (!/没认出/.test(error.message)) { busy = false; work.textContent = "认到一半停下了。" + error.message; draw(); return; } }
      done++; draw();
    }
    busy = false; work.textContent = ""; draw();
  };
  const add = async files => {
    const good = [...files].filter(f => /^image\/(png|jpeg|webp|gif)$/.test(f.type)), fresh = [], missed = [];
    let twice = 0;
    if (!good.length) throw new Error("请选 PNG、JPG、GIF 或 WebP 图片");
    for (const [i, file] of good.entries()) {
      work.textContent = `正在放 ${i}/${good.length}`;
      try { const got = await ask("add_sticker", { name: file.name.slice(0, 200), data: await forSending(file) }); if (got.known) twice++; else fresh.push(got); }
      catch (error) { missed.push(file.name + "：" + error.message); }
    }
    box = await ask("stickers"); draw();
    work.textContent = missed.slice(0, 3).join("；");
    toast([fresh.length && `放进去 ${fresh.length} 张`, twice && `${twice} 张本来就有`, missed.length && `${missed.length} 张没放进去`].filter(Boolean).join("，"));
    if (looks && box.eyes && fresh.length) await lookAll(fresh);
  };
  const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true, hidden: true, "aria-label": "选表情包",
    onchange: () => { const files = [...input.files]; input.value = ""; add(files).catch(error => { work.textContent = ""; toast(error.message); }); } });
  const edit = one => {
    const words = h("textarea", { value: one.says, maxLength: 60, rows: 2, placeholder: "例如，笑到打滚，听到好玩的事时发" }), kind = h("select", null, KINDS.map(([k, t]) => h("option", { value: k, selected: k === one.kind }, t)));
    const back = () => { panel.replaceWith(list); draw(); }, img = h("img", { alt: "" });
    pictureOf(one.id).then(url => { img.src = url; }).catch(() => {});
    // The model may have written its own words meanwhile. What stands here now is what the owner wants.
    const save = async more => { const next = await ask("change_sticker", { id: one.id, revision: (box.items.find(s => s.id === one.id) ?? one).revision, ...more }); put(next); one = next; };
    const panel = h("div", { class: "sticker-edit" }, h("div", null, img), h("div", null,
      field("什么意思，什么时候发", words, { model: "模型看图写的，不对就改", name: "取自文件名，不对就改" }[one.told_by]), field("是哪一类", kind),
      toggle("先不发这张", "", one.resting, (on, el) => save({ resting: on }).catch(error => { el.checked = !on; toast(error.message); })),
      h("div", { class: "row", style: "margin-top:14px" },
        button("保存", async () => { await save({ says: words.value, ...(kind.value !== one.kind && { kind: kind.value }) }); back(); }, "main"),
        box.eyes && button("让模型看看", async () => { one = await look(one); put(one); words.value = one.says; kind.value = one.kind; }), h("button", { onclick: back }, "取消"),
        sure("删掉", "再点一次，发过的地方也会消失", async () => { await ask("drop_stickers", { ids: [one.id] }); box.items = box.items.filter(s => s.id !== one.id); back(); }))));
    list.replaceWith(panel); words.focus();
  };
  /* The pictures come one after another, so a large box does not hold up the page. */
  let turn = 0;
  const fill = async () => {
    const mine = ++turn;
    for (const img of [...list.querySelectorAll("img[data-id]")]) {
      if (mine !== turn || !list.isConnected) return;
      try { img.src = await pictureOf(img.dataset.id); img.removeAttribute("data-id"); } catch { /* It stays empty. */ }
    }
  };
  const save = async next => { box = await ask("save_stickers", { enabled: box.enabled, often: box.often, revision: box.revision, ...next }).catch(async error => { box = await ask("stickers"); toast(error.message); return box; }); draw(); };
  const draw = () => {
    const blank = box.items.filter(s => !s.says).length, guesses = box.items.filter(s => !["owner", "model"].includes(s.told_by));
    rules.replaceChildren(
      toggle("让 TA 发表情包", box.picker ? `挑图的时候，刚说的两句话会发给${box.picker.name}（${box.picker.model}）` : "按你写的意思来挑。在 Anima 里接上整理模型、开着「聊完后体会心情」会更准", box.enabled, on => save({ enabled: on })),
      box.enabled ? h("div", { class: "row" }, h("span", { class: "quiet" }, "多久发一次"), segmented([["rare", "很少"], ["some", "偶尔"], ["often", "常常"]], box.often, often => save({ often }))) : "",
      box.eyes ? toggle("放进来就认一认意思", `图会发给${eyesName()}，写成一句「什么时候用」`, looks, on => { looks = on; }) : h("p", { class: "tip" }, "Anima 还没有接上会看图的模型，意思要自己写。文件名写着意思的，会直接用文件名。"));
    tools.replaceChildren(h("button", { onclick: () => input.click() }, box.items.length ? "再放几张" : "选图片"),
      box.eyes && guesses.length && !busy ? button(`认一认这 ${guesses.length} 张`, () => lookAll(guesses), "link") : "", blank ? h("span", { class: "tip" }, `${blank} 张还没写意思，写了才会发`) : "");
    list.replaceChildren(...box.items.map(s => h("li", null, h("button", { class: s.resting ? "resting" : "", "aria-label": "改 " + (s.says || "还没写意思的一张"), onclick: () => edit(s) },
      h("span", null, seen.has(s.id) ? h("img", { src: seen.get(s.id), alt: "" }) : h("img", { "data-id": s.id, alt: "" })), h("small", null, s.resting ? "先不发" : s.says || "还没写意思")))));
    void fill();
  };
  draw(); setTimeout(fill);
  const page = section("表情包", h("p", { class: "quiet" }, "和你私聊时，TA 会跟着心情偶尔发一张。只用你放进来的图，难过和正经的时候不发。想看的时候，跟 TA 说「发个表情包」就行。"), rules, h("div", { style: "height:14px" }), tools, input, work, list);
  page.addEventListener("dragover", e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  page.addEventListener("drop", e => { e.preventDefault(); add(e.dataTransfer.files).catch(error => { work.textContent = ""; toast(error.message); }); });
  return [page];
}

const TABS = { today: ["今天", today], memory: ["记忆", memory], time: ["日子", time], speaking: ["说话", speaking], stickers: ["表情包", stickers], first: ["主动", first], connection: ["连接", connection] };
async function open(tab, inner) {
  const turn = ++app.turn, page = $("page"), closed = tab !== "connection" && !(app.link?.connected && app.link.room);
  app.tab = tab;
  for (const b of $("tabs").children) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  if (closed) {
    page.replaceChildren(section(app.link?.connected ? "TA 的房间还没打开" : "现在连不上 Anima", h("p", { class: "tip" }, app.link?.connected
      ? "这条连接只用来聊天。要在这里看和改 TA 的记忆、日记和说话方式，请到 Anima 的「连接应用 → QQ 和微信」，在这条连接下面打开「也能在 AstrBot 里打开 TA 的房间」。"
      : "请确认 Anima 正在运行。如果在 Anima 里撤销过授权，需要重新配对。"), h("div", { style: "margin-top:14px" }, button("再看一次", () => start(app.link?.id), "main"))));
    return;
  }
  page.setAttribute("aria-busy", "true");
  try {
    const nodes = await TABS[tab][1](inner);
    if (turn === app.turn) { page.replaceChildren(...nodes.filter(Boolean)); scrollTo(0, 0); }
  } catch (error) {
    if (turn === app.turn) page.replaceChildren(h("p", { class: "quiet" }, error.message || "没有打开，请再试一次"), h("div", { style: "margin-top:12px" }, button("再试一次", () => open(tab, inner))));
  } finally { if (turn === app.turn) page.removeAttribute("aria-busy"); }
}
function choose(link) {
  if (app.link?.id !== link.id) {
    // Old controls must disappear before an asynchronous read can target a different companion.
    ++app.turn;
    $("page").replaceChildren();
    $("toast").replaceChildren();
  }
  app.link = link;
  $("name").textContent = link.name || "TA";
  $("state").replaceChildren(h("span", { class: "dot " + (link.connected ? "on" : "bad") }), link.connected ? (link.platform === "qq" ? "在 QQ 里" : "在微信里") : "没连上");
}
async function start(id) {
  app.state = await bridge.apiGet("state");
  const { links } = app.state;
  $("top").hidden = !links.length;
  if (!links.length) {
    app.link = null;
    $("page").replaceChildren(h("section", null, h("h1", null, "带 TA 来 QQ 和微信"), h("p", { class: "tip", style: "margin:8px 0 22px" }, "连好以后，TA 的记忆、心情、日记、说话方式都在这一页里看和改。"), pairing()));
    return;
  }
  choose(links.find(x => x.id === id) ?? links.find(x => x.connected && x.room) ?? links[0]);
  const pick = $("links");
  pick.hidden = links.length < 2;
  pick.replaceChildren(...links.map(x => h("option", { value: x.id, selected: x === app.link }, `${x.name || "没连上"} · ${PLACES[x.platform] ?? ""} ${x.bot}`)));
  pick.onchange = () => { choose(app.state.links.find(x => x.id === pick.value)); open(app.tab); };
  await open(app.tab);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) document.querySelectorAll("[data-pending]").forEach(el => el.remove());
  else if (app.link?.room && app.tab === "today") void open("today");
});
$("tabs").append(...Object.entries(TABS).map(([key, [label]]) => h("button", { role: "tab", "data-tab": key, "aria-selected": "false", onclick: () => open(key) }, label)));
try {
  if (!bridge) throw new Error("请从 AstrBot 的插件页打开这里");
  await bridge.ready();
  await start();
} catch (error) {
  $("page").replaceChildren(h("p", { class: "quiet" }, error.message || "没有打开"), h("div", { style: "margin-top:12px" }, h("button", { onclick: () => location.reload() }, "再试一次")));
}
