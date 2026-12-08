import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { tone, type SoulField, type SoulNode } from "./model";
import { IMP_NAMES, TEMPORAL, kindLabel, memDate, platformLabel } from "../labels";
import { useApp } from "../store";

/* Anima Soul Field (灵息场):
   An organic, softly breathing bioluminescent sanctuary instead of an astronomical star map.
   - Centre: morphing luminous Soul Core with gentle breath ripples
   - Characters: warm translucent pearl cocoons (光茧)
   - Tools / Agents: serene four-point crystalline lantern wisps (灵灯)
   - Memories: gently drifting luminous embers (灵尘), connected by flowing silk filaments */

type Cam = { k: number; x: number; y: number };
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeGlide = (t: number) => 1 - Math.pow(1 - t, 4);
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };
export const short = (t: string, n: number) => (t.length > n ? t.slice(0, n) + "…" : t);
const GROW = 1600;
const TAU = Math.PI * 2;
const SANS = `"Inter Variable", "Microsoft YaHei UI", "PingFang SC", sans-serif`;
const SERIF = `"Georgia", "Songti SC", "STSong", "Noto Serif SC", serif`;

const rgbCache = new Map<string, string>();
const rgb = (hex: string) => {
  let v = rgbCache.get(hex);
  if (!v) { const n = parseInt(hex.slice(1), 16); v = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; rgbCache.set(hex, v); }
  return v;
};
const rgba = (hex: string, a: number) => `rgba(${rgb(hex)},${clamp(a, 0, 1).toFixed(3)})`;

/* Soft organic aura bloom sprites */
const sprites = new Map<string, HTMLCanvasElement>();
function auraSprite(hex: string) {
  let c = sprites.get(hex); if (c) return c;
  c = document.createElement("canvas"); c.width = c.height = 96;
  const x = c.getContext("2d")!; const g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, rgba(hex, 0.88));
  g.addColorStop(0.24, rgba(hex, 0.36));
  g.addColorStop(0.58, rgba(hex, 0.09));
  g.addColorStop(1, rgba(hex, 0));
  x.fillStyle = g; x.fillRect(0, 0, 96, 96); sprites.set(hex, c); return c;
}

const NIGHT = {
  ink: "#eceae4", halo: "#070a11", coreA: "#7fd6ca", coreB: "#9ebeff", warm: "#e6c286",
  silk: "#9ad6cf", silkVessel: "#b6cbe6", hitText: "#b8f2e8", beam: "#88ddd1", spark: "#f5e3be",
  glow: "lighter" as GlobalCompositeOperation, glowK: 1, dim: 0.16, hide: 0.06,
};
const DAY = {
  ink: "#191b22", halo: "#f6f4ef", coreA: "#246e75", coreB: "#4e73b8", warm: "#c78d42",
  silk: "#4a8488", silkVessel: "#5c6f8a", hitText: "#18595e", beam: "#246e75", spark: "#c78d42",
  glow: "source-over" as GlobalCompositeOperation, glowK: 0.42, dim: 0.30, hide: 0.10,
};

const vr = (n: SoulNode, zs: number) =>
  (n.kind === "mem" ? 1.8 + n.imp * 0.45 : n.kind === "soul" ? 15 : n.kind === "char" ? 9 : 8.5) * zs;

function drawOrganicBlob(ctx: CanvasRenderingContext2D, x: number, y: number, baseR: number, t: number, seed: number, wobble = 0.12) {
  const steps = 40;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * TAU;
    const mod =
      1 +
      wobble * Math.sin(ang * 3 + t * 0.9 + seed * 6) +
      wobble * 0.55 * Math.cos(ang * 5 - t * 0.65 + seed * 11);
    const rr = baseR * mod;
    const px = x + Math.cos(ang) * rr;
    const py = y + Math.sin(ang) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawLanternWisp(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  /* Smooth four-point soul lantern (organic diamond with curved inward waist) */
  const w = r * 1.15;
  const c = r * 0.36;
  ctx.beginPath();
  ctx.moveTo(x, y - w);
  ctx.quadraticCurveTo(x + c, y - c, x + w, y);
  ctx.quadraticCurveTo(x + c, y + c, x, y + w);
  ctx.quadraticCurveTo(x - c, y + c, x - w, y);
  ctx.quadraticCurveTo(x - c, y - c, x, y - w);
  ctx.closePath();
}

function fitCam(nodes: SoulNode[], w: number, h: number, pad: number[], max: number): Cam {
  if (!nodes.length) return { k: 1, x: 0, y: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x - 26); x1 = Math.max(x1, n.x + 26); y0 = Math.min(y0, n.y - 26); y1 = Math.max(y1, n.y + 34); }
  const aw = Math.max(80, w - pad[0] - pad[2]), ah = Math.max(80, h - pad[1] - pad[3]);
  const k = Math.min(max, aw / (x1 - x0), ah / (y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { k, x: pad[0] + aw / 2 - w / 2 - cx * k, y: pad[1] + ah / 2 - h / 2 - cy * k };
}

export type SoulCanvasProps = {
  g: SoulField; compact?: boolean; className?: string;
  selected?: string | null; onSelect?: (id: string | null) => void;
  focus?: string | null; pass?: (n: SoulNode) => boolean;
  pad?: number[]; resetKey?: number; zoomRef?: React.MutableRefObject<((f: number) => void) | null>;
  hits?: string[]; hitFrom?: string | null;
};

type Live = { dark: boolean; g: SoulField; compact: boolean; selected: string | null; focus: string | null; pass?: (n: SoulNode) => boolean; hover: string | null; reduce: boolean; w: number; h: number; hits?: string[]; hitFrom?: string | null };

export function SoulCanvas({ g, compact = false, className, selected = null, onSelect, focus = null, pass, pad, resetKey = 0, zoomRef, hits, hitFrom = null }: SoulCanvasProps) {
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
    const P = l.dark ? NIGHT : DAY, C = (hex: string) => tone(hex, l.dark);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const p = l.reduce ? 1 : clamp((now - s.t0) / GROW); s.p = p;
    const sec = l.reduce ? 0 : now / 1000;
    const { k } = s.cam, ox = w / 2 + s.cam.x, oy = h / 2 + s.cam.y, zs = clamp(Math.sqrt(k), 0.85, 1.3);

    /* Gently breathing organic positions */
    for (const n of g.nodes) {
      const u = hash(n.id);
      let x = n.x, y = n.y;
      if (!l.reduce && n.kind === "mem") {
        x += Math.sin(sec * 0.55 + u * TAU) * 3.2;
        y += Math.cos(sec * 0.45 + u * TAU * 1.3) * 3.2;
      } else if (!l.reduce && (n.kind === "char" || n.kind === "agent")) {
        y += Math.sin(sec * 0.65 + u * TAU) * 2.4;
      }
      if (p < 1 && n.kind !== "soul") {
        const hub = g.byId.get(n.hub), self = !hub || hub === n;
        const ht = self ? 0 : easeOut(clamp((p - hub!.d * 0.5) / 0.5)), hx = self ? 0 : hub!.x * ht, hy = self ? 0 : hub!.y * ht;
        const t = easeOut(clamp((p - n.d * 0.55) / 0.45)); x = hx + (x - hx) * t; y = hy + (y - hy) * t;
      }
      s.pos.set(n.id, [ox + x * k, oy + y * k]);
    }

    const shown = (n: SoulNode) => (l.pass ? l.pass(n) : true);
    const hitSet = l.hits && l.hits.length && !l.hover && !l.selected ? new Set(l.hits) : null;
    const active = l.hover ?? l.selected ?? l.focus ?? (hitSet ? l.hitFrom ?? null : null);
    const lit = hitSet ? new Set([...(l.hitFrom ? [l.hitFrom] : []), ...hitSet]) : active ? new Set([active, ...(g.adj.get(active) ?? [])]) : null;

    let fading = false;
    for (const n of g.nodes) {
      const t = !shown(n) ? P.hide : lit && !lit.has(n.id) ? P.dim : 1;
      const cur = s.alpha.get(n.id) ?? (p < 1 ? t : 1);
      const a = l.reduce ? t : cur + (t - cur) * 0.18;
      if (Math.abs(a - t) > 0.01) fading = true;
      s.alpha.set(n.id, Math.abs(a - t) > 0.01 ? a : t);
    }
    const A = (id: string) => s.alpha.get(id) ?? 1;
    const grow = (n: SoulNode) => (p >= 1 ? 1 : clamp((p - n.d * 0.55) / 0.3));

    /* 1. Soft flowing silk filaments (灵息光丝) */
    ctx.lineCap = "round";
    for (const ln of g.links) {
      const a = g.byId.get(ln.a)!, b = g.byId.get(ln.b)!;
      const [x1, y1] = s.pos.get(ln.a)!, [x2, y2] = s.pos.get(ln.b)!;
      const on = lit !== null && lit.has(ln.a) && lit.has(ln.b) && (ln.a === active || ln.b === active);
      const vis = Math.min(A(ln.a), A(ln.b)) * (lit && !on ? 0.42 : 1) * Math.min(grow(a), grow(b));
      if (vis < 0.02) continue;
      const sway = l.reduce ? 0.12 : 0.12 + 0.03 * Math.sin(sec * 0.7 + hash(ln.a + ln.b) * TAU);
      const mx = (x1 + x2) / 2 + (y2 - y1) * sway, my = (y1 + y2) / 2 - (x2 - x1) * sway;
      const col = ln.kind === "vessel" ? P.silkVessel : P.silk;
      const baseAlpha = ln.kind === "vessel" ? (l.dark ? 0.24 : 0.30) : ln.kind === "own" ? (l.dark ? 0.10 : 0.15) : 0.22;

      /* Gossamer aura + inner silk strand */
      ctx.setLineDash(ln.kind === "grant" ? [3, 5] : []);
      if (ln.kind === "vessel" || on) {
        ctx.strokeStyle = rgba(col, (on ? 0.22 : baseAlpha * 0.45) * vis);
        ctx.lineWidth = on ? 4.2 : 3.0;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
      }
      ctx.strokeStyle = rgba(col, (on ? 0.72 : baseAlpha) * vis);
      ctx.lineWidth = on ? 1.25 : ln.kind === "vessel" ? 0.95 : 0.65;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();

      /* Soft floating light motes along active or vessel filaments */
      if (!l.reduce && (on || (ln.kind === "vessel" && !lit))) {
        const count = on ? 2 : 1;
        ctx.fillStyle = rgba(on ? P.warm : P.coreA, (on ? 0.85 : 0.45) * vis);
        for (let j = 0; j < count; j++) {
          let t = (sec * 0.22 + j / count + hash(ln.a + ln.b)) % 1;
          if (on && ln.b === active) t = 1 - t;
          const u = 1 - t;
          const px = u * u * x1 + 2 * u * t * mx + t * t * x2;
          const py = u * u * y1 + 2 * u * t * my + t * t * y2;
          ctx.beginPath(); ctx.arc(px, py, on ? 1.8 : 1.3, 0, TAU); ctx.fill();
        }
      }
    }
    ctx.setLineDash([]);

    /* 2. Recall awakening wave (灵息唤醒) */
    if (hitSet) {
      const from = s.pos.get(l.hitFrom ?? "soul");
      l.hits!.forEach((id, i) => {
        const q = s.pos.get(id); if (!from || !q) return;
        const [x1, y1] = from, [x2, y2] = q, mx = (x1 + x2) / 2 + (y2 - y1) * 0.16, my = (y1 + y2) / 2 - (x2 - x1) * 0.16;
        ctx.strokeStyle = rgba(P.beam, 0.24); ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
        ctx.strokeStyle = rgba(P.beam, 0.82 - i * 0.14); ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2); ctx.stroke();
        if (!l.reduce) {
          ctx.fillStyle = rgba(P.spark, 0.95);
          for (let j = 0; j < 2; j++) {
            const t = (sec * 0.55 + j * 0.5 + i * 0.18) % 1, u = 1 - t;
            ctx.beginPath(); ctx.arc(u * u * x1 + 2 * u * t * mx + t * t * x2, u * u * y1 + 2 * u * t * my + t * t * y2, 2.0, 0, TAU); ctx.fill();
          }
        }
      });
    }

    /* 3. Ambient bioluminescent mist glow */
    ctx.globalCompositeOperation = P.glow;
    for (const n of g.nodes) {
      if (n.sleeping) continue;
      const a = A(n.id) * grow(n); if (a < 0.04) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs), u = hash(n.id);
      const breath = l.reduce ? 1 : 0.80 + 0.20 * Math.sin(sec * (0.9 + u * 0.4) + u * TAU);
      if (n.kind === "soul") {
        const gr = r * 6.8 * breath;
        ctx.globalAlpha = 0.58 * a * P.glowK; ctx.drawImage(auraSprite(P.coreA), x - gr, y - gr, gr * 2, gr * 2);
        const gr2 = r * 4.4 * (1.05 - (breath - 0.8) * 0.4);
        ctx.globalAlpha = 0.42 * a * P.glowK; ctx.drawImage(auraSprite(P.coreB), x - gr2 + 6, y - gr2 - 5, gr2 * 2, gr2 * 2);
      } else {
        const ga = hitSet?.has(n.id) ? 0.82 : n.kind === "mem" ? (n.pinned ? 0.34 : 0.14 + n.s * 0.14) : 0.38;
        const gr = n.kind === "mem" ? r * (n.pinned ? 6.2 : 4.8) : r * 4.4;
        ctx.globalAlpha = ga * a * breath * P.glowK;
        ctx.drawImage(auraSprite(n.pinned && n.kind === "mem" ? P.warm : C(n.color)), x - gr, y - gr, gr * 2, gr * 2);
      }
    }
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;

    /* 4. Organic Soul Core, Character Cocoons, Tool Lanterns & Memory Embers */
    for (const n of g.nodes) {
      const a = A(n.id) * grow(n); if (a < 0.02) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs), u = hash(n.id);
      const on = n.id === l.selected || n.id === l.hover || !!hitSet?.has(n.id);

      if (n.kind === "soul") {
        /* Expanding breath ripple */
        if (!l.reduce) {
          const wave = (sec * 0.18) % 1;
          ctx.strokeStyle = rgba(P.coreA, (1 - wave) * 0.28 * a);
          ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.arc(x, y, r * (1.2 + wave * 2.6), 0, TAU); ctx.stroke();
        }
        /* Layered morphing luminous soul flame */
        ctx.fillStyle = rgba(P.coreB, (l.dark ? 0.24 : 0.18) * a);
        drawOrganicBlob(ctx, x, y, r * 1.48, sec, 0.3, 0.14); ctx.fill();

        ctx.fillStyle = rgba(P.coreA, (l.dark ? 0.42 : 0.32) * a);
        drawOrganicBlob(ctx, x, y, r * 1.12, sec * 1.15, 1.7, 0.11); ctx.fill();

        const coreGrad = ctx.createRadialGradient(x - r * 0.2, y - r * 0.2, 0, x, y, r * 0.85);
        coreGrad.addColorStop(0, rgba("#ffffff", 0.96 * a));
        coreGrad.addColorStop(0.55, rgba(P.coreA, 0.90 * a));
        coreGrad.addColorStop(1, rgba(P.coreB, 0.15 * a));
        ctx.fillStyle = coreGrad;
        drawOrganicBlob(ctx, x, y, r * 0.82, sec * 0.8, 3.1, 0.08); ctx.fill();
      } else if (n.kind === "char") {
        /* Character vessel: warm translucent pearl cocoon */
        const col = C(n.color);
        ctx.fillStyle = rgba(col, (l.dark ? 0.18 : 0.16) * a);
        drawOrganicBlob(ctx, x, y, r * 1.55, sec * 0.7, u * 5, 0.09); ctx.fill();
        ctx.strokeStyle = rgba(col, (on ? 0.95 : 0.65) * a); ctx.lineWidth = on ? 1.6 : 1.1;
        drawOrganicBlob(ctx, x, y, r * 1.05, sec * 0.8, u * 5, 0.06); ctx.stroke();
        const pg = ctx.createRadialGradient(x, y, 0, x, y, r * 0.95);
        pg.addColorStop(0, rgba("#ffffff", 0.92 * a));
        pg.addColorStop(0.6, rgba(col, 0.72 * a));
        pg.addColorStop(1, rgba(col, 0.08 * a));
        ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(x, y, r * 0.85, 0, TAU); ctx.fill();
      } else if (n.kind === "agent") {
        /* Tool / Agent vessel: serene four-point luminous lantern */
        const col = C(n.color);
        ctx.strokeStyle = rgba(col, (l.dark ? 0.26 : 0.34) * a); ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.arc(x, y, r * 1.62, 0, TAU); ctx.stroke();
        ctx.fillStyle = rgba(col, (l.dark ? 0.24 : 0.20) * a);
        drawLanternWisp(ctx, x, y, r * 1.25); ctx.fill();
        ctx.fillStyle = rgba(col, 0.90 * a);
        ctx.strokeStyle = rgba("#ffffff", (l.dark ? 0.7 : 0.85) * a);
        ctx.lineWidth = on ? 1.4 : 0.8;
        drawLanternWisp(ctx, x, y, r * 0.88); ctx.fill(); ctx.stroke();
        ctx.fillStyle = rgba("#ffffff", 0.92 * a);
        ctx.beginPath(); ctx.arc(x, y, r * 0.24, 0, TAU); ctx.fill();
      } else if (n.sleeping) {
        ctx.strokeStyle = rgba(C(n.color), 0.42 * a); ctx.lineWidth = 0.85; ctx.setLineDash([1.5, 2]);
        ctx.beginPath(); ctx.arc(x, y, r * 0.9, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      } else {
        /* Memory ember (灵尘) */
        const col = n.pinned ? P.warm : C(n.color);
        const tw = l.reduce ? 1 : 0.86 + 0.14 * Math.sin(sec * 1.4 + u * TAU);
        ctx.fillStyle = rgba(col, (0.58 + 0.42 * n.s) * a * tw);
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        if (n.pinned) {
          ctx.fillStyle = rgba("#ffffff", 0.92 * a);
          ctx.beginPath(); ctx.arc(x, y, r * 0.42, 0, TAU); ctx.fill();
        }
      }

      if (on && n.kind !== "soul") {
        ctx.strokeStyle = rgba(P.ink, 0.72 * a); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, r + (n.kind === "mem" ? 4.5 : 7), 0, TAU); ctx.stroke();
      }
    }

    /* 5. Quiet labels */
    ctx.lineJoin = "round"; ctx.textBaseline = "middle"; ctx.strokeStyle = P.halo; ctx.lineWidth = 4;
    const boxes: number[][] = [];
    const put = (b: number[]) => { if (boxes.some((o) => !(b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]))) return false; boxes.push(b); return true; };
    ctx.textAlign = "center";
    for (const n of g.nodes) {
      if (n.kind === "mem") continue;
      const a = A(n.id) * grow(n); if (a < 0.1) continue;
      const [x, y] = s.pos.get(n.id)!; const r = vr(n, zs);
      const yy = y + r + (n.kind === "soul" ? 18 : 16);
      ctx.font = n.kind === "soul" ? `500 13.5px ${SERIF}` : `500 12.5px ${SANS}`;
      const tw = ctx.measureText(n.label).width; boxes.push([x - tw / 2, yy - 8, x + tw / 2, yy + 8]);
      ctx.fillStyle = rgba(P.ink, a);
      ctx.strokeText(n.label, x, yy); ctx.fillText(n.label, x, yy);
    }
    if (hitSet) {
      ctx.textAlign = "left"; ctx.font = `500 12px ${SANS}`;
      l.hits!.forEach((id, i) => {
        const n = g.byId.get(id), q = s.pos.get(id); if (!n || !q) return;
        const t = `${i + 1} · ${short(n.label, 12)}`, bx = q[0] + vr(n, zs) + 9;
        if (!put([bx, q[1] - 8, bx + ctx.measureText(t).width, q[1] + 8])) return;
        ctx.fillStyle = P.hitText; ctx.strokeText(t, bx, q[1]); ctx.fillText(t, bx, q[1]);
      });
    }
    if (!l.compact && !hitSet) {
      const activeKind = active ? g.byId.get(active)?.kind : undefined;
      const want = g.nodes.filter((n) => n.kind === "mem" && n.id !== l.hover && shown(n) &&
        ((lit !== null && lit.has(n.id) && (l.selected !== null || l.focus !== null || activeKind === "mem")) || (lit === null && k > 2.5 && n.imp >= 5)))
        .sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : b.imp - a.imp));
      ctx.textAlign = "left"; ctx.font = `400 12px ${SANS}`;
      for (const n of want.slice(0, 14)) {
        const q = s.pos.get(n.id)!; const t = short(n.label, 14), bx = q[0] + vr(n, zs) + 8;
        if (!put([bx, q[1] - 8, bx + ctx.measureText(t).width, q[1] + 8])) continue;
        ctx.fillStyle = rgba(P.ink, 0.85 * A(n.id)); ctx.strokeText(t, bx, q[1]); ctx.fillText(t, bx, q[1]);
      }
    }
    return fading;
  }

  /* Camera fit & glide */
  const padKey = (pad ?? []).join(",");
  useEffect(() => {
    if (!box.w) return;
    const s = S.current;
    const list = focus
      ? g.nodes.filter((n) => n.id === focus || n.hub === focus)
      : g.nodes;
    const to = fitCam(list, box.w, box.h, pad ?? [64, 72, 64, 72], focus ? 2.4 : compact ? 1.45 : 1.75);
    if (s.first) { s.cam = to; s.first = false; }
    else s.glide = { from: { ...s.cam }, to, t0: performance.now(), dur: 520 };
    s.dirty = true; s.kick();
  }, [box.w, box.h, focus, g, compact, padKey, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!zoomRef) return;
    zoomRef.current = (f: number) => {
      const s = S.current; const k = clamp(s.cam.k * f, 0.35, 5);
      const ratio = k / s.cam.k;
      s.glide = { from: { ...s.cam }, to: { k, x: s.cam.x * ratio, y: s.cam.y * ratio }, t0: performance.now(), dur: 240 };
      s.dirty = true; s.kick();
    };
    return () => { zoomRef.current = null; };
  }, [zoomRef]);

  /* Pointer hit-testing, pan & wheel zoom */
  const hitAt = (cx: number, cy: number): string | null => {
    const s = S.current, l = L.current;
    const zs = clamp(Math.sqrt(s.cam.k), 0.85, 1.3);
    let best: string | null = null, bestD = Infinity;
    for (const n of g.nodes) {
      if (l.pass && !l.pass(n)) continue;
      const q = s.pos.get(n.id); if (!q) continue;
      const d = Math.hypot(q[0] - cx, q[1] - cy);
      const hitR = Math.max(12, vr(n, zs) + 7);
      if (d <= hitR && d < bestD) { best = n.id; bestD = d; }
    }
    return best;
  };

  const hovNode = useMemo(() => (hover ? g.byId.get(hover) : null), [hover, g]);
  const hovPos = hover ? S.current.pos.get(hover) : null;

  return (
    <div ref={wrap} className={cn("relative select-none overflow-hidden", className)}>
      <canvas
        ref={cv}
        className="block size-full cursor-grab active:cursor-grabbing"
        onWheel={(e) => {
          e.preventDefault();
          const s = S.current; const rect = cv.current!.getBoundingClientRect();
          const mx = e.clientX - rect.left - box.w / 2, my = e.clientY - rect.top - box.h / 2;
          const f = Math.exp(-e.deltaY * 0.0014);
          const k = clamp(s.cam.k * f, 0.35, 5); const r = k / s.cam.k;
          s.glide = null;
          s.cam = { k, x: mx - (mx - s.cam.x) * r, y: my - (my - s.cam.y) * r };
          s.dirty = true; s.kick();
        }}
        onPointerDown={(e) => {
          const s = S.current; s.drag = { x: e.clientX, y: e.clientY }; s.moved = false; s.glide = null;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const s = S.current; const rect = cv.current!.getBoundingClientRect();
          if (s.drag) {
            const dx = e.clientX - s.drag.x, dy = e.clientY - s.drag.y;
            if (Math.hypot(dx, dy) > 3) s.moved = true;
            s.cam = { ...s.cam, x: s.cam.x + dx, y: s.cam.y + dy };
            s.drag = { x: e.clientX, y: e.clientY };
            s.dirty = true; s.kick();
          } else {
            const h = hitAt(e.clientX - rect.left, e.clientY - rect.top);
            if (h !== hover) setHover(h);
          }
        }}
        onPointerUp={(e) => {
          const s = S.current; const moved = s.moved; s.drag = null;
          if (!moved) {
            const rect = cv.current!.getBoundingClientRect();
            const h = hitAt(e.clientX - rect.left, e.clientY - rect.top);
            onSelect?.(h);
          }
        }}
        onPointerLeave={() => { S.current.drag = null; setHover(null); }}
      />
      {hovNode && hovPos && hovNode.kind === "mem" && hovNode.m && (
        <div
          className="pointer-events-none absolute z-30 max-w-[290px] rounded-xl border bg-popover/95 px-3 py-2 text-[12.5px] text-popover-foreground shadow-lg backdrop-blur-md"
          style={{ left: clamp(hovPos[0] + 14, 12, Math.max(12, box.w - 304)), top: clamp(hovPos[1] - 18, 12, Math.max(12, box.h - 96)) }}
        >
          <p className="line-clamp-3 leading-relaxed">{hovNode.m.content}</p>
          <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
            <span>{hovNode.m.namespace_title ?? hovNode.group}</span>
            <span>· {platformLabel(hovNode.m.source_platform)}</span>
            <span>· {kindLabel(hovNode.m.kind)}</span>
            <span>· {TEMPORAL[hovNode.m.temporal] ?? hovNode.m.temporal}</span>
            <span>· {IMP_NAMES[hovNode.imp]}</span>
            <span>· {memDate(hovNode.m).slice(0, 10)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
