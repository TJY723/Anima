// src/lib/aura.ts
var families = {
  open: ["joy", "thanks", "warm", "repair", "relief", "kept", "boundary", "return"],
  shelter: ["care", "loss", "miss"],
  fold: ["apology", "tentative", "mixed", "uncertain"],
  low: ["distance", "delay", "letdown", "friction"],
  clear: ["focus", "resume", "plan"]
};
var hues = { open: 262, shelter: 198, fold: 235, low: 218, clear: 207, rest: 226, fixed: 240, off: 214, unsure: 215 };
var tints = {
  warm: { form: "open", hue: 16 },
  bright: { form: "open", hue: 36 },
  soft: { form: "shelter", hue: 330 },
  still: { form: "clear", hue: 178 },
  cool: { form: "clear", hue: 208 },
  low: { form: "low", hue: 249 },
  fierce: { form: "fold", hue: 6 }
};
function formFor(f) {
  if (!f.enabled) return "off";
  if (f.locked) return "fixed";
  if (f.inferred) return "unsure";
  if (f.felt) return tints[f.felt.tint]?.form ?? "clear";
  for (const form of Object.keys(families)) {
    if (families[form].includes(f.current)) return form;
  }
  return "rest";
}
function auraFor(f) {
  const form = formFor(f);
  const moving = form !== "fixed" && form !== "off" && form !== "unsure";
  const known = moving && form !== "rest";
  const level = known && Number.isFinite(f.strength) ? Math.max(0, Math.min(f.strength, 1)) : 0;
  return {
    form,
    moving,
    level,
    hue: hues[form],
    seconds: (form === "open" ? 7 : 9) - level * 3,
    bars: !known ? 0 : level >= 0.7 ? 3 : level >= 0.35 ? 2 : 1
  };
}
var moodHues = {
  愉悦: 34,
  开心: 34,
  高兴: 34,
  欣慰: 42,
  期待: 28,
  温暖: 16,
  安心: 162,
  释然: 162,
  专注: 204,
  失落: 246,
  低落: 249,
  难过: 249,
  委屈: 258,
  愧疚: 268,
  挂念: 196,
  心疼: 326,
  动容: 234,
  感慨: 288,
  在意: 222,
  生气: 8,
  烦躁: 8,
  不满: 8,
  平静: 178,
  克制: 208,
  体谅: 169
};
function moodHue(mood, fallback = 216, tint) {
  return Object.hasOwn(moodHues, mood) ? moodHues[mood] : tint && tints[tint]?.hue || fallback;
}
function flameHues(hue) {
  if (hue < 70 || hue > 320) return { tip: 14, side: -18, root: -14 };
  return hue < 215 ? { tip: -10, side: 26, root: 12 } : { tip: -45, side: 22, root: 7 };
}
function flameOf(f) {
  const aura = auraFor(f), gesture = gestureFor(f.disposition, aura);
  const hue = f.enabled && !f.locked && !f.inferred ? moodHue(f.mood, aura.hue, f.felt?.tint) : aura.hue;
  const shift = flameHues(hue);
  return { aura, gesture, hue, colors: {
    "--soul-hue": hue,
    "--strength": aura.level,
    "--cycle": gesture.seconds + "s",
    "--tip": shift.tip,
    "--side": shift.side,
    "--root": shift.root
  } };
}
function gestureFor(style, aura) {
  const [pace, sway, lift] = {
    gentle: [1.13, 3.5, 6],
    frank: [0.97, 1.1, 5],
    calm: [1.24, 1.6, 4],
    playful: [0.83, 4.4, 9],
    balanced: [1, 2.3, 6]
  }[style];
  const energy = aura.moving ? (0.62 + aura.level * 0.55) * (aura.form === "low" ? 0.67 : 1) : 0;
  return { seconds: Math.max(4, aura.seconds * pace), angle: sway * energy, lift: lift * energy };
}

// src/lib/flame.ts
var families2 = {
  open: { low: 108, high: 172, width: 47, lean: 0.02, split: 1, flicker: 0.8 },
  shelter: { low: 106, high: 156, width: 50, lean: -0.17, split: 0.55, flicker: 0.45 },
  fold: { low: 104, high: 154, width: 43, lean: 0.1, split: 0.8, flicker: 1 },
  low: { low: 88, high: 118, width: 54, lean: -0.12, split: 0.7, flicker: 0.9 },
  clear: { low: 114, high: 172, width: 35, lean: 0, split: 0.3, flicker: 0.3 },
  rest: { low: 104, high: 104, width: 38, lean: 0, split: 0.35, flicker: 0.3 }
};
function lookFor(aura, gesture) {
  const { form, level } = aura;
  const f = families2[form === "fixed" || form === "off" || form === "unsure" ? "rest" : form];
  return {
    height: f.low + (f.high - f.low) * level,
    width: f.width * (0.86 + 0.3 * level),
    lean: f.lean,
    split: f.split * (0.45 + 0.55 * level),
    sway: 0.035 + gesture.angle * 0.014 + level * 0.035,
    flicker: f.flicker * (0.3 + 0.7 * level),
    speed: 9 / gesture.seconds * (0.75 + 0.55 * level),
    licks: Math.max(0, level - 0.35) / 0.65,
    sparks: aura.moving ? 2 + level * 14 : 0,
    glow: 0.3 + 0.7 * level
  };
}
function blend(from, to, k) {
  const next = { ...to };
  for (const key of Object.keys(to)) next[key] = from[key] + (to[key] - from[key]) * k;
  return next;
}
var noise = (t, seed) => (Math.sin(t * 1.7 + seed) + 0.6 * Math.sin(t * 2.9 + seed * 1.7) + 0.35 * Math.sin(t * 5.3 + seed * 2.3)) / 1.95;
var n = (v) => v.toFixed(1);
var BASE = 63;
var STEPS = [0, 0.02, 0.07, 0.15, 0.26, 0.39, 0.53, 0.67, 0.8, 0.91];
function tongue(look, t, seed, x, height, width, lean, curl = 0.05) {
  if (height < 2) return "";
  const at = (u) => {
    const wave = noise(t * look.speed - u * 2.4, seed);
    const half = width * Math.pow(u, 0.56) * Math.pow(1 - u, 1.32) / 0.3425 * (1 + 0.16 * look.flicker * noise(t * look.speed * 1.6 - u * 4, seed + 9));
    return { x: x + height * (lean * u * (1.7 - 0.7 * u) + curl * Math.sin(u * 4.4) + look.sway * Math.pow(u, 1.25) * wave), y: BASE - height * u, half };
  };
  const tip = at(1);
  const side = STEPS.map(at);
  const pts = [
    ...side.map((p) => [p.x - p.half, p.y]),
    [tip.x, tip.y],
    ...side.slice(1).reverse().map((p) => [p.x + p.half, p.y])
  ];
  const last = pts.length, peak = side.length;
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
  for (let i = 0; i < last; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % last];
    const p0 = i === peak ? p1 : pts[(i - 1 + last) % last];
    const p3 = i + 1 === peak ? p2 : pts[(i + 2) % last];
    d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`;
  }
  return d + "Z";
}
var LAYERS = ["back", "left", "right", "lickLeft", "lickRight", "main", "inner"];
function flameAt(look, t) {
  const h = look.height * (1 + 0.055 * look.flicker * noise(t * look.speed * 0.8, 3));
  const w = look.width, s = look.split;
  return {
    back: tongue(look, t, 1, 3, h * 0.84, w * 1.12, look.lean + 0.07, -0.07),
    left: tongue(look, t, 5, -w * 0.12, h * (0.5 + 0.3 * s), w * 0.7, look.lean - 0.16 - 0.2 * s, 0.08),
    right: tongue(look, t, 8, w * 0.14, h * (0.42 + 0.28 * s), w * 0.66, look.lean + 0.2 + 0.22 * s, -0.08),
    lickLeft: tongue(look, t * 1.25, 13, -w * 0.2, h * 0.6 * look.licks, w * 0.34, look.lean - 0.5, 0.1),
    lickRight: tongue(look, t * 1.2, 17, w * 0.22, h * 0.52 * look.licks, w * 0.32, look.lean + 0.58, -0.1),
    main: tongue(look, t, 0, 0, h, w * 0.92, look.lean, 0.055),
    inner: tongue(look, t * 1.15, 2, 0, h * 0.66, w * 0.54, look.lean * 0.8, 0.045)
  };
}
var SPARKS = 16;
function sparkAt(look, t, i) {
  const lit = Math.max(0, Math.min(1, look.sparks - i));
  const seed = i * 2.399;
  const life = (t * look.speed * (0.07 + 0.03 * Math.sin(seed)) + i * 0.618) % 1;
  return {
    x: Math.sin(seed * 3.1) * look.width * (0.5 + life * 0.9) + 9 * noise(t * 0.7, seed),
    y: BASE - 30 - life * look.height * 1.02,
    size: 1.6 + 1.9 * Math.abs(Math.sin(seed * 5)) * (0.5 + look.glow * 0.5),
    opacity: lit * Math.sin(Math.PI * life) * 0.95
  };
}

// src/lib/personal.ts
var OTHERS = "[个位名批类种些新老多少每\\d百千万亿的]|[\\d百千万亿] |[老青中少成]年|付费|免费|活跃|目标|注册|潜在|忠实|普通|真实|种子|核心|早期|所有|全部|部分|其他|其它|任何|大量|多数|产品|网站|软件|平台|应用|游戏|企业|个人|商业|终端|最终|手机|移动|电脑|安卓|苹果|海外|国内|学生|女性|男性|内测|测试|匿名|陌生|基本|日本";
var YOU = new RegExp("(?<!" + OTHERS + ")(?:(?<!应)该|(?<![原基日根])本)?用户(?!名|界面|体验|协议|手册|反馈|研究|画像|群|量|数|端|们|增长|调研|需求|行为|访谈|留存|流失|权限|中心|旅程)", "g");
var asYou = (text) => text.replace(YOU, "你");
export {
  BASE,
  LAYERS,
  SPARKS,
  asYou,
  blend,
  flameAt,
  flameOf,
  lookFor,
  sparkAt
};
