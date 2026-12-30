export type Weight = "nod" | "known" | "dear";
export type CirclePerson = { id: string; name: string; weight: Weight; chosen: boolean; intro: string; how: string; days: number; last_at: string | null; notes: number; latest: string };
export type PersonNote = { id: string; text: string; origin: "you" | "heard"; updated_at: string; source: { event_id: string; session_id: string } | null };
export type CircleCard = Omit<CirclePerson, "notes" | "latest"> & {
  revision: number; listen: boolean; stale: boolean; unread: number; notes: PersonNote[];
  model: { key: string; provider_name: string; model: string } | null; kept?: number;
};

export const WEIGHTS: { key: Weight; label: string; line: string }[] = [
  { key: "dear", label: "重要的人", line: "多一点耐心和惦记" },
  { key: "known", label: "熟人", line: "接着以前的话题聊" },
  { key: "nod", label: "点头之交", line: "客气自然，不装熟" },
];

/* The list in the order of closeness, without empty headings. */
export function circleGroups(people: CirclePerson[], query = "") {
  const wanted = query.trim().toLowerCase();
  const found = people.filter(p => !wanted || [p.name, p.intro, p.latest].some(t => t.toLowerCase().includes(wanted)));
  return WEIGHTS.map(w => ({ ...w, people: found.filter(p => p.weight === w.key) })).filter(g => g.people.length);
}

export function knownFor(p: { days: number; last_at: string | null }, now = new Date()) {
  if (!p.days || !p.last_at) return "还没有私下说过话";
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((start(now) - start(new Date(p.last_at))) / 86400000);
  return "聊过 " + p.days + " 天，" + (ago <= 0 ? "今天" : ago === 1 ? "昨天" : ago + " 天前") + "还说过话";
}

export function keptWords(kept: number) {
  return kept ? "记下了 " + kept + " 件事" : "这次没有值得记的";
}
