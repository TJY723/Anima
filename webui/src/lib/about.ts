/* The owner's card groups what they wrote by what it is for, not by database kind. */
const parts = [
  { title: "平时的我", kinds: ["fact", "profile", "habit", "address"] },
  { title: "喜好与相处", kinds: ["preference", "relationship", "agreement"] },
] as const;

export function aboutGroups<T extends { kind: string; pinned?: unknown }>(items: T[]) {
  const known = parts.map(p => ({ title: p.title as string, items: items.filter(m => (p.kinds as readonly string[]).includes(m.kind)) }));
  const seen = new Set(known.flatMap(g => g.items));
  const rest = items.filter(m => !seen.has(m));
  return [...known, { title: "经历与打算", items: rest }].filter(g => g.items.length)
    .map(g => ({ ...g, items: [...g.items].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)) }));
}

export const starters = [
  { label: "我的作息", text: "我平时的作息是", kind: "habit" },
  { label: "在忙的事", text: "我最近在忙", kind: "fact" },
  { label: "喜欢什么", text: "我喜欢", kind: "preference" },
  { label: "不喜欢什么", text: "我不喜欢", kind: "preference" },
  { label: "心情不好时", text: "我心情不好的时候，希望你", kind: "preference" },
];
