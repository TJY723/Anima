import { Waves, Haze, Leaf, Sunset, Flower2, Mountain } from "lucide-react";

// Derive the accent from the display name, without persisting a preference or exposing an ID.
const tones = ["mist", "fern", "clay", "rose", "tide", "dune"] as const;
export type SoulTone = typeof tones[number];
const toneIcons = { mist: Haze, fern: Leaf, clay: Sunset, rose: Flower2, tide: Waves, dune: Mountain };
export function toneOf(name: string) {
  let hash = 0;
  for (const char of name.normalize()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return tones[hash % tones.length];
}

export function SoulAvatar({ name }: { name: string }) {
  const tone = toneOf(name);
  const Icon = toneIcons[tone];
  return <span className="soul-avatar" aria-hidden="true" data-tone={tone}><Icon /></span>;
}
