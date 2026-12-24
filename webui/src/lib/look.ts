/* A companion's colour, scenery and picture. Without a choice, the name decides. */

export const tones = ["mist", "fern", "clay", "rose", "tide", "dune"] as const;
export type SoulTone = typeof tones[number];
export type Appearance = { tone: SoulTone | null; scene: SoulTone | null; avatar: string | null; portrait: string | null };
export type Look = { tone: SoulTone; scene: SoulTone; avatar: string | null };

export const SCENES: { key: SoulTone; name: string; colour: string }[] = [
  { key: "tide", name: "潮汐海岸", colour: "海蓝" },
  { key: "mist", name: "远山晨雾", colour: "雾紫" },
  { key: "fern", name: "林间绿意", colour: "苔绿" },
  { key: "rose", name: "花枝", colour: "蔷薇" },
  { key: "clay", name: "暖陶日落", colour: "陶红" },
  { key: "dune", name: "沙丘", colour: "沙金" },
];

export function toneOf(name: string): SoulTone {
  let hash = 0;
  for (const char of name.normalize()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return tones[hash % tones.length];
}

/* A chosen scene brings its own colour until a colour is chosen as well. */
export function lookOf(soul?: { name: string; appearance?: Partial<Appearance> }): Look {
  const own = toneOf(soul?.name ?? "");
  const { tone, scene, avatar } = soul?.appearance ?? {};
  return { tone: tone ?? scene ?? own, scene: scene ?? own, avatar: avatar ?? null };
}

/* The largest 3:4 piece of a picture. A tall one loses more at the bottom than above the head. */
export function cropPortrait(width: number, height: number) {
  const w = Math.min(width, height * 3 / 4), h = w * 4 / 3;
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) * .2), width: Math.round(w), height: Math.round(h) };
}

/* The centre square of a picture, in source pixels. */
export function cropSquare(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), side };
}
