import type { AuraState, gestureFor } from "./aura";

/* The flame is drawn, not replayed: every outline is a function of the current
   reading and the clock. `level` is the server's strength, so a faint feeling
   burns low and slow, and a strong one stands tall, splits and throws sparks. */
export type Look = {
  height: number; width: number; lean: number; split: number; sway: number;
  flicker: number; speed: number; licks: number; sparks: number; glow: number;
};

type Family = Pick<Look, "width" | "lean" | "split" | "flicker"> & { low: number; high: number };
const families: Record<"open" | "shelter" | "fold" | "low" | "clear" | "rest", Family> = {
  open: { low: 108, high: 172, width: 47, lean: .02, split: 1, flicker: .8 },
  shelter: { low: 106, high: 156, width: 50, lean: -.17, split: .55, flicker: .45 },
  fold: { low: 104, high: 154, width: 43, lean: .1, split: .8, flicker: 1 },
  low: { low: 88, high: 118, width: 54, lean: -.12, split: .7, flicker: .9 },
  clear: { low: 114, high: 172, width: 35, lean: 0, split: .3, flicker: .3 },
  rest: { low: 104, high: 104, width: 38, lean: 0, split: .35, flicker: .3 },
};

export function lookFor(aura: AuraState, gesture: ReturnType<typeof gestureFor>): Look {
  const { form, level } = aura;
  const f = families[form === "fixed" || form === "off" || form === "unsure" ? "rest" : form];
  return {
    height: f.low + (f.high - f.low) * level,
    width: f.width * (.86 + .3 * level),
    lean: f.lean,
    split: f.split * (.45 + .55 * level),
    sway: .035 + gesture.angle * .014 + level * .035,
    flicker: f.flicker * (.3 + .7 * level),
    speed: 9 / gesture.seconds * (.75 + .55 * level),
    licks: Math.max(0, level - .35) / .65,
    sparks: aura.moving ? 2 + level * 14 : 0,
    glow: .3 + .7 * level,
  };
}

export function blend(from: Look, to: Look, k: number): Look {
  const next = { ...to };
  for (const key of Object.keys(to) as (keyof Look)[]) next[key] = from[key] + (to[key] - from[key]) * k;
  return next;
}

const noise = (t: number, seed: number) =>
  (Math.sin(t * 1.7 + seed) + .6 * Math.sin(t * 2.9 + seed * 1.7) + .35 * Math.sin(t * 5.3 + seed * 2.3)) / 1.95;
const n = (v: number) => v.toFixed(1);
export const BASE = 63;
const STEPS = [0, .02, .07, .15, .26, .39, .53, .67, .8, .91];

/* One tongue of fire: rooted near the centre, bellied low, drawn to a thin tip.
   It leans out, curls back, and the bend travels upward, as heat does. */
function tongue(look: Look, t: number, seed: number, x: number, height: number, width: number, lean: number, curl = .05) {
  if (height < 2) return "";
  const at = (u: number) => {
    const wave = noise(t * look.speed - u * 2.4, seed);
    const half = width * Math.pow(u, .56) * Math.pow(1 - u, 1.32) / .3425
      * (1 + .16 * look.flicker * noise(t * look.speed * 1.6 - u * 4, seed + 9));
    return { x: x + height * (lean * u * (1.7 - .7 * u) + curl * Math.sin(u * 4.4) + look.sway * Math.pow(u, 1.25) * wave), y: BASE - height * u, half };
  };
  const tip = at(1);
  const side = STEPS.map(at);
  const pts = [
    ...side.map(p => [p.x - p.half, p.y]), [tip.x, tip.y],
    ...side.slice(1).reverse().map(p => [p.x + p.half, p.y]),
  ];
  // Catmull-Rom through the samples, with a sharp tip.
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

export const LAYERS = ["back", "left", "right", "lickLeft", "lickRight", "main", "inner"] as const;
export type Layer = typeof LAYERS[number];

export function flameAt(look: Look, t: number): Record<Layer, string> {
  // The whole fire breathes a little, more when the feeling is strong.
  const h = look.height * (1 + .055 * look.flicker * noise(t * look.speed * .8, 3));
  const w = look.width, s = look.split;
  return {
    back: tongue(look, t, 1, 3, h * .84, w * 1.12, look.lean + .07, -.07),
    left: tongue(look, t, 5, -w * .12, h * (.5 + .3 * s), w * .7, look.lean - .16 - .2 * s, .08),
    right: tongue(look, t, 8, w * .14, h * (.42 + .28 * s), w * .66, look.lean + .2 + .22 * s, -.08),
    lickLeft: tongue(look, t * 1.25, 13, -w * .2, h * .6 * look.licks, w * .34, look.lean - .5, .1),
    lickRight: tongue(look, t * 1.2, 17, w * .22, h * .52 * look.licks, w * .32, look.lean + .58, -.1),
    main: tongue(look, t, 0, 0, h, w * .92, look.lean, .055),
    inner: tongue(look, t * 1.15, 2, 0, h * .66, w * .54, look.lean * .8, .045),
  };
}

export const SPARKS = 16;
/* Sparks rise with the heat and die before the ring. Unlit ones stay hidden. */
export function sparkAt(look: Look, t: number, i: number) {
  const lit = Math.max(0, Math.min(1, look.sparks - i));
  const seed = i * 2.399;
  const life = (t * look.speed * (.07 + .03 * Math.sin(seed)) + i * .618) % 1;
  return {
    x: Math.sin(seed * 3.1) * look.width * (.5 + life * .9) + 9 * noise(t * .7, seed),
    y: BASE - 30 - life * look.height * 1.02,
    size: 1.6 + 1.9 * Math.abs(Math.sin(seed * 5)) * (.5 + look.glow * .5),
    opacity: lit * Math.sin(Math.PI * life) * .95,
  };
}
