import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { KB_COL, tone, type GNode, type Graph } from "./model";
import { IMP_NAMES, TEMPORAL, kindLabel, memDate } from "../labels";
import { useApp } from "../store";

/* Canvas renderer. Everything that moves (growth, camera, breathing, hover fades) lives in refs and is
   drawn in one requestAnimationFrame loop, so React only re-renders when the hovered node changes. */

type Cam = { k: number; x: number; y: number };
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeGlide = (t: number) => 1 - Math.pow(1 - t, 4);
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };
export const short = (t: string, n: number) => (t.length > n ? t.slice(0, n) + "…" : t);
const GROW = 1800;
const TAU = Math.PI * 2;
const SANS = `"Inter Variable", "Microsoft YaHei UI", "PingFang SC", sans-serif`;

const rgbCache = new Map<string, string>();
const rgb = (hex: string) => {
  let v = rgbCache.get(hex);
  if (!v) { const n = parseInt(hex.slice(1), 16); v = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; rgbCache.set(hex, v); }
  return v;
};
const rgba = (hex: string, a: number) => `rgba(${rgb(hex)},${a.toFixed(3)})`;

/* one soft glow sprite per colour, drawn additively: far cheaper than gradients per node per frame */
const sprites = new Map<string, HTMLCanvasElement>();
function sprite(hex: string) {
  let c = sprites.get(hex); if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d")!; const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, rgba(hex, 0.9)); g.addColorStop(0.18, rgba(hex, 0.35)); g.addColorStop(0.5, rgba(hex, 0.08)); g.addColorStop(1, rgba(hex, 0));
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); sprites.set(hex, c); return c;
}

/* link styles: colour, resting opacity, width */
const LINK = { own: ["#a9bcd8", 0.08, 0.6], rel: ["#7ab4ff", 0.26, 0.8], char: ["#c8d6ee", 0.2, 0.8], grant: [KB_COL, 0.28, 0.7] } as const;
const LINK_DAY = { own: ["#55657d", 0.16, 0.6], rel: ["#2a66cc", 0.32, 0.8], char: ["#66758c", 0.3, 0.8], grant: ["#66758c", 0.4, 0.7] } as const;
/* everything the canvas paints that is not a node colour, for each theme */
const NIGHT = { ink: "#ffffff", hole: "#0a0f18", halo: "#070a11", kbText: "#c4cfdd", memText: "#e6ecf5", hitText: "#d6e6ff", beam: "#9cc5ff", spark: "#e8f1ff", glow: "lighter" as GlobalCompositeOperation, glowK: 1, dim: 0.16, hide: 0.07 };
const DAY = { ink: "#141a24", hole: "#ffffff", halo: "#f3f5f8", kbText: "#4b5466", memText: "#1f2633", hitText: "#1b4596", beam: "#2a66cc", spark: "#2a66cc", glow: "source-over" as GlobalCompositeOperation, glowK: 0.45, dim: 0.34, hide: 0.12 };

/* drawn size in screen pixels: small, star-like; grows only gently with zoom */
const vr = (n: GNode, zs: number) => (n.kind === "mem" ? 1.1 + n.imp * 0.46 : n.kind === "char" ? 6.5 : 3.4) * zs;

function fitCam(nodes: GNode[], w: number, h: number, pad: number[], max: number): Cam {
  if (!nodes.length) return { k: 1, x: 0, y: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x - 18); x1 = Math.max(x1, n.x + 18); y0 = Math.min(y0, n.y - 18); y1 = Math.max(y1, n.y + 30); }
  const aw = Math.max(80, w - pad[0] - pad[2]), ah = Math.max(80, h - pad[1] - pad[3]);
  const k = Math.min(max, aw / (x1 - x0), ah / (y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { k, x: pad[0] + aw / 2 - w / 2 - cx * k, y: pad[1] + ah / 2 - h / 2 - cy * k };
}

export type GraphProps = {
  g: Graph; compact?: boolean; className?: string;
  selected?: string | null; onSelect?: (id: string | null) => void;
  focus?: string | null; pass?: (n: GNode) => boolean;
  pad?: number[]; resetKey?: number; zoomRef?: React.MutableRefObject<((f: number) => void) | null>;
  /* recall results to light up, in rank order, and the node they are recalled for */
  hits?: string[]; hitFrom?: string | null;
};

type Live = { dark: boolean; g: Graph; compact: boolean; selected: string | null; focus: string | null; pass?: (n: GNode) => boolean; hover: string | null; reduce: boolean; w: number; h: number; hits?: string[]; hitFrom?: string | null };

export function MemoryGraph({ g, compact = false, className, selected = null, onSelect, focus = null, pass, pad, resetKey = 0, zoomRef, hits, hitFrom = null }: GraphProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const reduce = !!useReducedMotion();
  const { dark } = useApp();
  const [hover, setHover] = useState<string | null>(null);
  const S = useRef({
    cam: { k: 1, x: 0, y: 0 } as Cam, glide: null as null | { from: Cam; to: Cam; t0: number; dur: number },
    t0: 0, p: 0, raf: 0, last: 0, visible: true, dirty: true, first: true,
    alpha: new Map<string, number>(), pos: new Map<string, [number, number]>(),
    drag: null as null | { x: number; y: number }, moved: false, kick: () => {},
  });
  const L = useRef<Live>(null as unknown as Live);
  L.current = { dark, g, compact, selected, focus, pass, hover, reduce, w: box.w, h: box.h, hits, hitFrom };

  useEffect(() => {
    const el = wrap.current!; const ro = new ResizeObserver(([e]) => setBox({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  /* the render loop: runs while something moves, then idles at ~30fps for breathing, and stops when off-screen */
  useEffect(() => {
    const s = S.current; s.t0 = performance.now();
    const frame = (now: number) => {
      s.raf = 0; const l = L.current;
      const growing = !l.reduce && now - s.t0 < GROW + 100;
      let gliding = false;
      if (s.glide) {
        const t = l.reduce ? 1 : clamp((now - s.glide.t0) / s.glide.dur), e = easeGlide(t), a = s.glide.from, b = s.glide.to;
        s.cam = { k: a.k + (b.k - a.k) * e, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
        if (t >= 1) s.glide = null; else gliding = true;
      }
      const busy = growing || gliding || s.dirty;
      if (!busy && now - s.last < 32) { if (s.visible && !l.reduce) s.raf = requestAnimationFrame(frame); return; }
      s.last = now; s.dirty = false;
      const fading = draw(now);
      if (busy || fading || (s.visible && !l.reduce)) s.raf = requestAnimationFrame(frame);
    };
    s.kick = () => { if (!s.raf) s.raf = requestAnimationFrame(frame); };
    s.kick();
    const io = new IntersectionObserver(([e]) => { s.visible = e.isIntersecting; if (s.visible) { s.dirty = true; s.kick(); } });
    io.observe(wrap.current!);
    return () => { cancelAnimationFrame(s.raf); s.raf = 0; io.disconnect(); };
  }, []);
  useEffect(() => { S.current.dirty = true; S.current.kick(); });

  function draw(now: number) {
    const s = S.current, l = L.current, c = cv.current; if (!c || !l.w) return false;
    const { w, h, g } = l;
    const P = l.dark ? NIGHT : DAY, C = (hex: string) => tone(hex, l.dark), LK = l.dark ? LINK : LINK_DAY;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const p = l.reduce ? 1 : clamp((now - s.t0) / GROW); s.p = p;
    const { k } = s.cam, ox = w / 2 + s.cam.x, oy = h / 2 + s.cam.y, zs = clamp(Math.sqrt(k), 0.85, 1.3);

    /* positions, with the growth tween: each node travels out from its hub, nearest first */
    for (const n of g.nodes) {
      let x = n.x, y = n.y;
      if (p < 1 && n.kind !== "you") {
        const hub = g.byId.get(n.hub), self = !hub || hub === n;
        const ht = self ? 0 : easeOut(clamp((p - hub!.d * 0.5) / 0.5)), hx = self ? 0 : hub!.x * ht, hy = self ? 0 : hub!.y * ht;
        const t = easeOut(clamp((p - n.d * 0.55) / 0.45)); x = hx + (n.x - hx) * t; y = hy + (n.y - hy) * t;
      }
      s.pos.set(n.id, [ox + x * k, oy + y * k]);
    }
    const shown = (n: GNode) => (l.pass ? l.pass(n) : true);
    const hitSet = l.hits && l.hits.length && !l.hover && !l.selected ? new Set(l.hits) : null;
    const active = l.hover ?? l.selected ?? l.focus ?? (hitSet ? l.hitFrom ?? null : null);
    const lit = hitSet ? new Set([...(l.hitFrom ? [l.hitFrom] : []), ...hitSet]) : active ? new Set([active, ...(g.adj.get(active) ?? [])]) : null;
    let fading = false;
    for (const n of g.nodes) {
      const t = !shown(n) ? P.hide : lit && !lit.has(n.id) ? P.dim : 1;
      const cur = s.alpha.get(n.id) ?? (p < 1 ? t : 1);
      const a = l.reduce ? t : cur + (t - cur) * 0.2;
      if (Math.abs(a - t) > 0.01) fading = true;
      s.alpha.set(n.id, Math.abs(a - t) > 0.01 ? a : t);
    }
    const A = (id: string) => s.alpha.get(id) ?? 1;
    const grow = (n: GNode) => (p >= 1 ? 1 : clamp((p - n.d * 0.55) / 0.3));

    /* links: hairlines; the active node's paths brighten and carry small travelling lights */
    ctx.lineCap = "round";
    for (const ln of g.links) {
      const a = g.byId.get(ln.a)!, b = g.byId.get(ln.b)!;
      const [x1, y1] = s.pos.get(ln.a)!, [x2, y2] = s.pos.get(ln.b)!;
      const on = lit !== null && lit.has(ln.a) && lit.has(ln.b) && (ln.a === active || ln.b === active);
      const vis = Math.min(A(ln.a), A(ln.b)) * (lit && !on ? 0.45 : 1) * Math.min(grow(a), grow(b));
      if (vis < 0.02) continue;
      const [col, o, lw] = LK[ln.kind];
      const mx = (x1 + x2) / 2 + (y2 - y1) * 0.1, my = (y1 + y2) / 2 - (x2 - x1) * 0.1;
      ctx.strokeStyle = rgba(col, (on ? (ln.kind === "own" ? 0.55 : 0.8) : o) * vis);
      ctx.lineWidth = on ? lw + 0.5 : lw;
      ctx.setLineDash(ln.kind === "grant" ? [3, 4] : []);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
      if (on && !l.reduce && ln.kind !== "grant") {
        const fwd = ln.a === active; ctx.fillStyle = rgba(col === "#a9bcd8" ? "#dfe7f2" : col, 0.9);
        for (let j = 0; j < 2; j++) {
          let t = (now / 2000 + j / 2 + hash(ln.a + ln.b)) % 1; if (!fwd) t = 1 - t; const u = 1 - t;
          ctx.beginPath(); ctx.arc(u * u * x1 + 2 * u * t * mx + t * t * x2, u * u * y1 + 2 * u * t * my + t * t * y2, 1.3, 0, TAU); ctx.fill();
        }
      }
    }
    ctx.setLineDash([]);

    /* recall beams: from whoever is asking to each recalled memory, strongest first */
    if (hitSet) {
      const from = s.pos.get(l.hitFrom ?? "you");
      l.hits!.forEach((id, i) => {
        const q = s.pos.get(id); if (!from || !q) return;
        const [x1, y1] = from, [x2, y2] = q, mx = (x1 + x2) / 2 + (y2 - y1) * 0.18, my = (y1 + y2) / 2 - (x2 - x1) * 0.18;
        ctx.strokeStyle = rgba(P.beam, 0.75 - i * 0.15); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
        if (!l.reduce) {
          ctx.fillStyle = rgba(P.spark, 0.95);
          for (let j = 0; j < 3; j++) { const t = (now / 1600 + j / 3 + i * 0.2) % 1, u = 1 - t; ctx.beginPath(); ctx.arc(u * u * x1 + 2 * u * t * mx + t * t * x2, u * u * y1 + 2 * u * t * my + t * t * y2, 1.4, 0, TAU); ctx.fill(); }
        }
      });
    }

    /* soft glow, additive; recently recalled memories glow more, the rest barely */
    ctx.globalCompositeOperation = P.glow;
    for (const n of g.nodes) {
      if (n.sleeping) continue; const a = A(n.id) * grow(n); if (a < 0.05) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs), u = hash(n.id);
      const br = l.reduce ? 1 : 0.75 + 0.25 * Math.sin((now / 1000) * (TAU / (4 + u * 3)) + u * TAU);
      const ga = hitSet?.has(n.id) ? 0.75 : n.kind === "mem" ? (n.recent ? 0.42 : 0.1 + n.s * 0.14) : n.kind === "char" ? 0.28 : n.kind === "you" ? 0.4 : 0.14;
      const gr = n.kind === "mem" ? r * (n.recent ? 6.5 : 4.5) : n.kind === "char" ? r * 3.6 : r * 5;
      ctx.globalAlpha = ga * a * br * P.glowK; ctx.drawImage(sprite(C(n.color)), x - gr, y - gr, gr * 2, gr * 2);
    }
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;

    /* nodes: flat small points and fine rings, no highlights or bevels */
    for (const n of g.nodes) {
      const a = A(n.id) * grow(n); if (a < 0.02) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs), u = hash(n.id);
      const on = n.id === l.selected || n.id === l.hover || !!hitSet?.has(n.id);
      if (n.kind === "you") {
        ctx.fillStyle = rgba(P.ink, a); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(P.ink, 0.22 * a); ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(x, y, r + 5 * zs, 0, TAU); ctx.stroke();
      } else if (n.kind === "char") {
        ctx.strokeStyle = rgba(C(n.color), 0.16 * a); ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(x, y, r + 7 * zs, 0, TAU); ctx.stroke();
        const ang = (l.reduce ? 0 : now / 9000) + u * TAU;
        ctx.fillStyle = rgba(C(n.color), 0.8 * a); ctx.beginPath(); ctx.arc(x + Math.cos(ang) * (r + 7 * zs), y + Math.sin(ang) * (r + 7 * zs), 1.3, 0, TAU); ctx.fill();
        ctx.fillStyle = rgba(P.hole, 0.9 * a); ctx.strokeStyle = rgba(C(n.color), 0.95 * a); ctx.lineWidth = on ? 1.6 : 1.1;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = rgba(C(n.color), a); ctx.beginPath(); ctx.arc(x, y, r * 0.32, 0, TAU); ctx.fill();
      } else if (n.sleeping) {
        ctx.strokeStyle = rgba(C(n.color), 0.45 * a); ctx.lineWidth = 0.8; ctx.setLineDash([1.5, 1.8]);
        ctx.beginPath(); ctx.arc(x, y, r * 0.85, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      } else {
        const tw = l.reduce ? 1 : 0.88 + 0.12 * Math.sin(now / 700 + u * TAU);
        ctx.fillStyle = rgba(C(n.color), (0.5 + 0.5 * n.s) * a * tw); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        if (n.pinned) { ctx.fillStyle = rgba("#ffffff", 0.85 * a); ctx.beginPath(); ctx.arc(x, y, r * 0.38, 0, TAU); ctx.fill(); }
        if (n.recent && !l.reduce && a > 0.9) {
          const t = (now / 2800 + u) % 1; ctx.strokeStyle = rgba(C(n.color), (1 - t) * 0.5); ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.arc(x, y, r + t * 11 * zs, 0, TAU); ctx.stroke();
        }
      }
      if (on) { ctx.strokeStyle = rgba(P.ink, 0.85 * a); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r + (n.kind === "char" ? 4 : 4.5), 0, TAU); ctx.stroke(); }
    }

    /* labels in screen pixels: hubs always, memories only around the active node (greedy, no overlaps) */
    ctx.lineJoin = "round"; ctx.textBaseline = "middle"; ctx.strokeStyle = P.halo; ctx.lineWidth = 3.5;
    const boxes: number[][] = [];
    const put = (b: number[]) => { if (boxes.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]))) return false; boxes.push(b); return true; };
    ctx.textAlign = "center";
    for (const n of g.nodes) {
      if (n.kind === "mem") continue; const a = A(n.id) * grow(n); if (a < 0.1) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs);
      const yy = y + r + (n.kind === "char" ? 7 * zs + 13 : 13);
      ctx.font = `500 13px ${SANS}`;
      const tw = ctx.measureText(n.label).width; boxes.push([x - tw / 2, yy - 8, x + tw / 2, yy + 8]);
      ctx.fillStyle = rgba(P.ink, a);
      ctx.strokeText(n.label, x, yy); ctx.fillText(n.label, x, yy);
    }
    if (hitSet) {
      ctx.textAlign = "left"; ctx.font = `500 12px "JetBrains Mono", ${SANS}`;
      l.hits!.forEach((id, i) => {
        const n = g.byId.get(id), q = s.pos.get(id); if (!n || !q) return;
        const t = `${i + 1} · ${short(n.label, 8)}`, bx = q[0] + vr(n, zs) + 8;
        if (!put([bx, q[1] - 8, bx + ctx.measureText(t).width, q[1] + 8])) return;
        ctx.fillStyle = P.hitText; ctx.strokeText(t, bx, q[1]); ctx.fillText(t, bx, q[1]);
      });
    }
    if (!l.compact && !hitSet) {
      const activeKind = active ? g.byId.get(active)?.kind : undefined;
      const want = g.nodes.filter((n) => n.kind === "mem" && n.id !== l.hover && shown(n) &&
        ((lit !== null && lit.has(n.id) && (l.selected !== null || l.focus !== null || activeKind === "mem")) || (lit === null && k > 2.6 && n.imp >= 5)))
        .sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : b.imp - a.imp));
      ctx.textAlign = "left"; ctx.font = `400 12.5px ${SANS}`;
      for (const n of want) {
        const [x, y] = s.pos.get(n.id)!; const a = A(n.id); const t = short(n.label, 14);
        const bx = x + vr(n, zs) + 6, tw = ctx.measureText(t).width;
        if (!put([bx, y - 8, bx + tw, y + 8])) continue;
        ctx.fillStyle = rgba(P.memText, a); ctx.strokeText(t, bx, y); ctx.fillText(t, bx, y);
      }
    }
    return fading;
  }

  /* camera: fit everything, the focused cluster, or the selected node with its neighbours; glide between them */
  const padKey = (pad ?? []).join(",");
  const target = useMemo(() => {
    if (!box.w) return null;
    const pd = pad ?? (compact ? [24, 24, 24, 24] : [40, 40, 40, 40]);
    const anchor = focus ?? (compact ? null : selected);
    if (anchor && g.byId.has(anchor)) { const ids = new Set([anchor, ...(g.adj.get(anchor) ?? [])]); return fitCam(g.nodes.filter((n) => ids.has(n.id)), box.w, box.h, pd, focus ? 3.2 : 2.6); }
    return fitCam(g.nodes, box.w, box.h, pd, compact ? 2.8 : 2.4);
  }, [focus, selected, box.w, box.h, g, compact, padKey, resetKey]);
  useEffect(() => {
    const s = S.current; if (!target) return;
    if (s.first || reduce) { s.first = false; s.cam = target; s.glide = null; }
    else s.glide = { from: { ...s.cam }, to: target, t0: performance.now(), dur: 900 };
    s.dirty = true; s.kick();
  }, [target]);

  const zoomAt = (f: number, px = 0, py = 0, dur = 0) => {
    const s = S.current; const c = s.glide ? s.glide.to : s.cam;
    const k2 = clamp(c.k * f, 0.25, 5), r = k2 / c.k;
    const to = { k: k2, x: px - (px - c.x) * r, y: py - (py - c.y) * r };
    if (dur && !reduce) s.glide = { from: { ...s.cam }, to, t0: performance.now(), dur }; else { s.glide = null; s.cam = to; }
    s.dirty = true; s.kick();
  };
  if (zoomRef) zoomRef.current = (f) => zoomAt(f, 0, 0, 320);

  useEffect(() => {
    const el = cv.current; if (!el || compact) return;
    const f = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); };
    el.addEventListener("wheel", f, { passive: false }); return () => el.removeEventListener("wheel", f);
  }, [compact]);

  /* hit test in screen space: the nearest visible node within a generous radius */
  const hit = (mx: number, my: number) => {
    const l = L.current, s = S.current, zs = clamp(Math.sqrt(s.cam.k), 0.85, 1.3);
    let best: string | null = null, bd = Infinity;
    for (const n of l.g.nodes) {
      if (l.pass && !l.pass(n)) continue; const q = s.pos.get(n.id); if (!q) continue;
      const d = Math.hypot(q[0] - mx, q[1] - my), lim = Math.max(10, vr(n, zs) + 6);
      if (d < lim && d < bd) { bd = d; best = n.id; }
    }
    return best;
  };
  const local = (e: React.PointerEvent | React.MouseEvent) => { const r = cv.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };

  const hovered = hover ? g.byId.get(hover) : null;
  const hp = hovered ? S.current.pos.get(hovered.id) : null;
  return (
    <div ref={wrap} className={cn("night relative overflow-hidden select-none", className)}>
      <div className="night-dust pointer-events-none absolute inset-0 opacity-60" />
      <canvas ref={cv} style={{ width: box.w, height: box.h }} className={cn("absolute inset-0", !compact && "touch-none")} role="img" aria-label="记忆星图"
        onPointerDown={(e) => { S.current.moved = false; if (compact) return; S.current.drag = { x: e.clientX, y: e.clientY }; (e.target as Element).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          const s = S.current, d = s.drag;
          if (d) {
            const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) + Math.abs(dy) > 2) s.moved = true;
            if (s.moved) { d.x = e.clientX; d.y = e.clientY; s.glide = null; s.cam = { ...s.cam, x: s.cam.x + dx, y: s.cam.y + dy }; s.dirty = true; s.kick(); cv.current!.style.cursor = "grabbing"; return; }
          }
          const id = hit(...local(e)); if (id !== hover) setHover(id);
          cv.current!.style.cursor = id ? "pointer" : compact ? "default" : "grab";
        }}
        onPointerUp={() => { S.current.drag = null; }}
        onPointerLeave={() => { S.current.drag = null; setHover(null); }}
        onClick={(e) => { if (S.current.moved) return; const id = hit(...local(e)); if (id) onSelect?.(id); else if (!compact) onSelect?.(null); }} />
      {hovered && hovered.kind === "mem" && hp && (
        <div className="pointer-events-none absolute z-10 w-[260px] rounded-xl border bg-popover p-3 text-popover-foreground shadow-[0_18px_40px_-14px_rgba(20,30,50,.3)] dark:shadow-[0_18px_40px_-12px_rgba(0,0,0,.7)]"
          style={{ left: clamp(hp[0] + 16, 8, box.w - 268), top: clamp(hp[1] - 14, 8, box.h - 120) }}>
          <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className="size-2 rounded-full" style={{ background: tone(hovered.color, dark) }} />{hovered.group} · {kindLabel(hovered.m!.kind)} · {memDate(hovered.m!).slice(0, 10)}</div>
          <div className="mt-1 font-serif text-[14.5px] leading-snug">{short(hovered.label, 48)}</div>
          <div className="mt-1.5 text-[12px] text-muted-foreground">{IMP_NAMES[hovered.imp]}{hovered.pinned ? " · 常驻" : ""}{hovered.sleeping ? ` · ${TEMPORAL.expired}` : ""} · {compact ? "点击在星图中打开" : "点击查看详情"}</div>
        </div>
      )}
    </div>
  );
}
