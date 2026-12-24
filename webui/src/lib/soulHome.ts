// Keep a single observed mood. Events such as a disagreement do not establish anger.
export function moodLabel(mood: string) {
  if (mood === "愉悦") return "开心";
  return mood || "尚未判断";
}

export function bondPercent(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? Math.round(value * 100) : null;
}

export function profileParts(modules: Record<string, boolean>) {
  const identity = !!modules.values_self;
  const voice = !!modules.persona_facets;
  const affect = !!modules.affect;
  const will = identity && !!modules.will;
  return { identity, voice, affect, will, simple: !identity && !voice && !affect };
}

export function latestBook<T extends { count: number; end: string }>(chapters: T[]) {
  let newest: T | undefined;
  let time = -Infinity;
  for (const chapter of chapters) {
    if (chapter.count < 2) continue;
    const at = Date.parse(chapter.end);
    if (!newest || at > time) {
      newest = chapter;
      time = Number.isFinite(at) ? at : -Infinity;
    }
  }
  return newest;
}
