import type { Feelings } from "./feelings";

const families = {
  open: ["joy", "thanks", "warm", "repair", "relief", "kept", "boundary", "return"],
  shelter: ["care", "loss", "miss"],
  fold: ["apology", "tentative", "mixed", "uncertain"],
  low: ["distance", "delay", "letdown", "friction"],
  clear: ["focus", "resume", "plan"],
};

const hues = { open: 262, shelter: 198, fold: 235, low: 218, clear: 207, rest: 226, fixed: 240, off: 214, unsure: 215 };
type Form = keyof typeof hues;
type Reading = Pick<Feelings, "enabled" | "locked" | "inferred" | "current" | "strength">;

function formFor(f: Reading): Form {
  if (!f.enabled) return "off";
  if (f.locked) return "fixed";
  if (f.inferred) return "unsure";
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
    height: (form === "low" ? .69 : .86) + level * .28,
    seconds: (form === "open" ? 7 : 9) - level * 3,
    bars: !known ? 0 : level >= .7 ? 3 : level >= .35 ? 2 : 1,
  };
}

export type AuraState = ReturnType<typeof auraFor>;
