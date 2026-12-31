import { renderer } from "./renderer.js";
import { clip, hitAt, pose } from "./motion.js";

const canvas = document.querySelector("canvas");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const scope = "anima-stage";
const lifetime = new AbortController(), { signal } = lifetime;
const status = { x: 0, y: 0, playing: false, paused: false, still: false, tint: "" };
const notify = type => {
  if (parent !== window && !signal.aborted) parent.postMessage({ scope, type }, location.origin);
};

let started = false, moc, model, draw, apply, next = 0, before = 0;
let gazeX = 0, gazeY = 0;
function close() {
  if (signal.aborted) return;
  cancelAnimationFrame(next);
  lifetime.abort();
  model?.release();
  moc?._release();
  draw = apply = model = moc = null;
  canvas.width = canvas.height = 1;
}
function fail(code) {
  notify(["unsupported", "missing", "lost"].includes(code) ? code : "invalid");
  close();
}

async function core() {
  // This is the only script, apart from the viewer itself, that can be requested.
  await new Promise((ok, bad) => {
    const script = document.createElement("script");
    script.src = "./vendor/live2dcubismcore.min.js";
    script.onload = ok;
    script.onerror = () => bad(new Error("missing"));
    document.head.append(script);
  });
  for (let i = 0; i < 120 && !signal.aborted; i++) {
    const sdk = window.Live2DCubismCore;
    if (!sdk?.Moc?.prototype.hasMocConsistency) throw new Error("unsupported");
    try { if (sdk.Version.csmGetVersion()) return sdk; }
    catch { /* WebAssembly may be initializing. */ }
    await new Promise(ok => setTimeout(ok, 25));
  }
  throw new Error("unsupported");
}

async function animations(files) {
  const result = {};
  for (const id of ["idle", "body", "head"]) {
    if (!files?.[id] || files[id].size > 2097152) continue;
    try { result[id] = clip(JSON.parse(await files[id].text())); }
    catch { /* Use the procedural gesture if an optional track is unreadable. */ }
  }
  return result;
}

function render(t) {
  next = 0;
  if (signal.aborted || !draw || document.hidden) return;
  status.still = status.paused || reduced.matches;
  if (!before || t - before >= 31 || status.still) {
    const follow = 1 - Math.exp(-Math.max(0, t - before) / 120);
    status.x += (gazeX - status.x) * follow;
    status.y += (gazeY - status.y) * follow;
    before = t;
    try {
      apply(t / 1000, status);
      model.update();
      draw.draw();
      const mouth = status.playing && !status.still ? "active" : "closed";
      if (canvas.dataset.mouth !== mouth) canvas.dataset.mouth = mouth;
    } catch { fail("invalid"); return; }
  }
  if (!status.still) next = requestAnimationFrame(render);
}
function redraw() {
  cancelAnimationFrame(next);
  before = 0;
  render(performance.now());
}
function input(data) {
  status.playing = data.playing === true;
  status.paused = data.paused === true;
  status.tint = typeof data.tint === "string" ? data.tint : "";
  redraw();
}

async function start(pack) {
  const sdk = await core();
  signal.throwIfAborted();
  if (!(pack?.moc instanceof File) || pack.moc.size > 64 * 1024 * 1024 || !Array.isArray(pack.textures)
      || !pack.textures.length || pack.textures.length > 12 || !pack.textures.every(f => f instanceof File)) {
    throw new Error("invalid");
  }
  const [bytes, tracks] = await Promise.all([pack.moc.arrayBuffer(), animations(pack.motions)]);
  signal.throwIfAborted();
  if (!sdk.Moc.prototype.hasMocConsistency(bytes)) throw new Error("invalid");
  moc = sdk.Moc.fromArrayBuffer(bytes);
  if (!moc) throw new Error("invalid");
  model = sdk.Model.fromMoc(moc);
  if (!model) throw new Error("invalid");
  apply = pose(model.parameters, pack, tracks);
  model.update();
  draw = await renderer(canvas, sdk, model, pack.textures, signal);
  signal.throwIfAborted();
  const watch = new ResizeObserver(() => {
    if (signal.aborted) return;
    try { draw.size(); redraw(); }
    catch { fail("unsupported"); }
  });
  watch.observe(canvas);
  signal.addEventListener("abort", () => watch.disconnect(), { once: true });
  const position = e => [e.offsetX / canvas.clientWidth * 2 - 1, 1 - e.offsetY / canvas.clientHeight * 2];
  canvas.addEventListener("pointermove", e => {
    if (!status.still) [gazeX, gazeY] = position(e);
  }, { signal });
  canvas.addEventListener("pointerleave", () => { gazeX = gazeY = 0; }, { signal });
  function touch(key, x, y) {
    status.tap = { key, at: performance.now() / 1000 };
    canvas.dataset.hit = key;
    const ring = document.querySelector("span");
    const center = "translate(" + (x - 12) + "px," + (y - canvas.clientHeight - 12) + "px)";
    ring.animate?.([{ opacity: .96, transform: center },
      { opacity: 0, transform: center + (status.still ? "" : " scale(2.6)") }], { duration: status.still ? 160 : 540 });
    notify("hit");
    redraw();
  }
  canvas.addEventListener("click", e => {
    const key = hitAt(model.drawables, pack.hits, ...draw.point(...position(e)));
    if (key) touch(key, e.offsetX, e.offsetY);
  }, { signal });
  canvas.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      touch("body", canvas.clientWidth / 2, canvas.clientHeight / 2);
    }
  }, { signal });
  reduced.addEventListener("change", redraw, { signal });
  document.addEventListener("visibilitychange", redraw, { signal });
  redraw();
  notify("loaded");
}

if (window !== parent) {
  canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); fail("lost"); }, { signal });
  window.addEventListener("pagehide", close, { once: true });
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); notify("exit"); }
  }, { signal });
  window.addEventListener("message", e => {
    if (e.origin !== location.origin || e.source !== parent || e.data?.scope !== scope) return;
    if (e.data.type === "close") { close(); return; }
    if (e.data.type === "state") input(e.data);
    if (e.data.type !== "load" || started) return;
    started = true;
    input(e.data);
    start(e.data.model).catch(error => { if (!signal.aborted) fail(error.message); });
  }, { signal });
  notify("ready");
}
