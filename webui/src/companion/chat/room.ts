import { useCallback, useSyncExternalStore } from "react";
import type { HandoffDraft } from "../../lib/handoff";
import type { Held, Turn } from "../../lib/talk";
import { drafts } from "../../lib/resumeChat";

export type Room = { turns: Turn[]; read: boolean; more: boolean; draft: string; saving: boolean; note: string; scene: string; tray: Held[];
  /* Whoever came here to go on talking can type at once. */
  focus: boolean; handoffDraft?: HandoffDraft };
const empty: Room = { turns: [], read: false, more: false, draft: "", saving: true, note: "", scene: "", tray: [], focus: false };
type Cell = { room: Room; listeners: Set<() => void> };

// Leaving the page must not lose an answer that is still on its way, nor words that are kept nowhere else.
const rooms = new Map<string, Cell>();
addEventListener("anima-lock", () => { rooms.clear(); drafts.clear(); });

export function useRoom(key: string) {
  let cell = rooms.get(key);
  if (!cell) rooms.set(key, cell = { room: { ...empty, draft: drafts.read(key) }, listeners: new Set() });
  const here = cell;
  const listen = useCallback((tell: () => void) => { here.listeners.add(tell); return () => { here.listeners.delete(tell); }; }, [here]);
  const room = useSyncExternalStore(listen, () => here.room);
  const change = useCallback((next: Partial<Room> | ((room: Room) => Partial<Room>)) => {
    if (rooms.get(key) !== here) return;
    const patch = typeof next === "function" ? next(here.room) : next;
    const nextRoom = { ...here.room, ...patch };
    if (nextRoom.handoffDraft && nextRoom.handoffDraft.text !== nextRoom.draft) nextRoom.handoffDraft = undefined;
    here.room = nextRoom;
    if ("draft" in patch || "scene" in patch || "saving" in patch) {
      const r = here.room;
      drafts.save(key, r.saving && !r.scene && !r.handoffDraft ? r.draft : "");
    }
    here.listeners.forEach(tell => tell());
  }, [here, key]);
  const edit = useCallback((turn: string, next: Partial<Turn> | null) => change(r => ({
    turns: next ? r.turns.map(t => t.key === turn ? { ...t, ...next } : t) : r.turns.filter(t => t.key !== turn),
  })), [change]);
  return { room, change, edit, now: useCallback(() => here.room, [here]) };
}
