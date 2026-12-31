import type { LocalModel } from "./modelFolder";

/* Display choices are independent of the fictional chat scene, which has different saving rules. */
export const SCENERY = { morning: "晨光", sunset: "晚霞", rain: "雨窗", plain: "素色" } as const;
export type Scenery = keyof typeof SCENERY;
export type StageChoice = { scene: Scenery; photo?: string; paused?: boolean; model?: LocalModel };
type StorageLike = Pick<Storage, "getItem" | "setItem">;
const key = (soul: string) => "anima.scenery." + soul;

export function stageChoices(storage: () => StorageLike, revoke = (url: string) => URL.revokeObjectURL(url)) {
  const current = new Map<string, StageChoice>(), listeners = new Set<() => void>();
  function get(soul: string) {
    const known = current.get(soul);
    if (known) return known;
    let scene: Scenery = "morning";
    try {
      const value = storage().getItem(key(soul));
      if (value && Object.hasOwn(SCENERY, value)) scene = value as Scenery;
    } catch { /* This window can still change the view. */ }
    const initial: StageChoice = { scene };
    current.set(soul, initial);
    return initial;
  }
  function update(soul: string, patch: Partial<StageChoice>) {
    const before = get(soul), next = { ...before, ...patch };
    if (patch.scene) {
      next.photo = undefined;
      try { storage().setItem(key(soul), patch.scene); } catch { /* Memory only. */ }
    }
    if (before.photo && before.photo !== next.photo) revoke(before.photo);
    current.set(soul, next);
    listeners.forEach(notify => notify());
  }
  function clear() {
    current.forEach(s => { if (s.photo) revoke(s.photo); });
    current.clear();
    listeners.forEach(notify => notify());
  }
  function pending(soul: string) {
    const at = get(soul);
    return () => current.get(soul) === at;
  }
  function listen(notify: () => void) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  }
  return { get, update, listen, pending, clear };
}

export function safeBackdrop(file: Pick<File, "size" | "type">) {
  return file.size > 0 && file.size <= 12 * 1024 * 1024 && ["image/png", "image/jpeg", "image/webp"].includes(file.type);
}

export function isSpeaking(now: { soul?: string; phase: string } | null, soul: string) {
  return now?.soul === soul && now.phase === "playing";
}

const EVENTS = ["ready", "loaded", "exit", "hit", "missing", "unsupported", "lost", "invalid"] as const;
type ViewerEvent = typeof EVENTS[number];

export function viewerMessage(event: MessageEvent, frame: Window | null, origin: string): ViewerEvent | undefined {
  if (!frame || event.source !== frame || event.origin !== origin || event.data?.scope !== "anima-stage") return;
  if (EVENTS.includes(event.data.type)) return event.data.type;
}
