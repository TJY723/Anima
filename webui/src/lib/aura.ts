import type { Feelings, Tint } from "./feelings";

const families = {
  open: ["joy", "thanks", "warm", "repair", "relief", "kept", "boundary", "return"],
  shelter: ["care", "loss", "miss"],
  fold: ["apology", "tentative", "mixed", "uncertain"],
  low: ["distance", "delay", "letdown", "friction"],
  clear: ["focus", "resume", "plan"],
};

const hues = { open: 262, shelter: 198, fold: 235, low: 218, clear: 207, rest: 226, fixed: 240, off: 214, unsure: 215 };
type Form = keyof typeof hues;
type Reading = Pick<Feelings, "enabled" | "locked" | "inferred" | "current" | "strength" | "felt">;
const tints: Record<Tint, { form: keyof typeof families; hue: number }> = {
  warm: { form: "open", hue: 16 }, bright: { form: "open", hue: 36 }, soft: { form: "shelter", hue: 330 },
  still: { form: "clear", hue: 178 }, cool: { form: "clear", hue: 208 }, low: { form: "low", hue: 249 }, fierce: { form: "fold", hue: 6 },
};

function formFor(f: Reading): Form {
  if (!f.enabled) return "off";
  if (f.locked) return "fixed";
  if (f.inferred) return "unsure";
  if (f.felt) return tints[f.felt.tint]?.form ?? "clear";
  for (const form of Object.keys(families) as (keyof typeof families)[]) {
    if (families[form].includes(f.current)) return form;
  }
  return "rest";
}

// Render the server's reading without inventing a second decay clock. Pausing
// learning stops new observations; it does not lock an existing mood.
export function auraFor(f: Reading) {
  const form = formFor(f);
  const moving = form !== "fixed" && form !== "off" && form !== "unsure";
  const known = moving && form !== "rest";
  const level = known && Number.isFinite(f.strength) ? Math.max(0, Math.min(f.strength, 1)) : 0;
  return {
    form, moving, level, hue: hues[form],
    seconds: (form === "open" ? 7 : 9) - level * 3,
    bars: !known ? 0 : level >= .7 ? 3 : level >= .35 ? 2 : 1,
  };
}

export type AuraState = ReturnType<typeof auraFor>;

// Use the same palette for today's feeling and its points in the recent timeline.
const moodHues: Record<string, number> = {
  愉悦: 34, 开心: 34, 高兴: 34, 欣慰: 42, 期待: 28,
  温暖: 16, 安心: 162, 释然: 162, 专注: 204,
  失落: 246, 低落: 249, 难过: 249, 委屈: 258, 愧疚: 268,
  挂念: 196, 心疼: 326, 动容: 234, 感慨: 288, 在意: 222,
  生气: 8, 烦躁: 8, 不满: 8, 平静: 178, 克制: 208, 体谅: 169,
};
export function moodHue(mood: string, fallback = 216, tint?: Tint) {
  return Object.hasOwn(moodHues, mood) ? moodHues[mood] : tint && tints[tint]?.hue || fallback;
}

// Fire gets lighter toward the tip. Warm moods go from red to gold; cool ones
// from violet to ice. A single hue offset would turn orange pink and teal green.
export function flameHues(hue: number) {
  if (hue < 70 || hue > 320) return { tip: 14, side: -18, root: -14 };
  return hue < 215 ? { tip: -10, side: 26, root: 12 } : { tip: -45, side: 22, root: 7 };
}

/* Everything one flame needs, wherever it burns. */
export function flameOf(f: Reading & Pick<Feelings, "mood" | "disposition">) {
  const aura = auraFor(f), gesture = gestureFor(f.disposition, aura);
  const hue = f.enabled && !f.locked && !f.inferred ? moodHue(f.mood, aura.hue, f.felt?.tint) : aura.hue;
  const shift = flameHues(hue);
  return { aura, gesture, hue, colors: {
    "--soul-hue": hue, "--strength": aura.level, "--cycle": gesture.seconds + "s",
    "--tip": shift.tip, "--side": shift.side, "--root": shift.root,
  } };
}

// Temperament sets the gesture. Only the server's reading sets the intensity.
export function gestureFor(style: Feelings["disposition"], aura: AuraState) {
  const [pace, sway, lift] = {
    gentle: [1.13, 3.5, 6], frank: [.97, 1.1, 5], calm: [1.24, 1.6, 4],
    playful: [.83, 4.4, 9], balanced: [1, 2.3, 6],
  }[style];
  const energy = aura.moving ? (.62 + aura.level * .55) * (aura.form === "low" ? .67 : 1) : 0;
  return { seconds: Math.max(4, aura.seconds * pace), angle: sway * energy, lift: lift * energy };
}
