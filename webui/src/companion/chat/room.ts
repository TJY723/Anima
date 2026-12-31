import { useCallback, useSyncExternalStore } from "react";
import type { Held, Turn } from "../../lib/talk";

export type Room = { turns: Turn[]; read: boolean; more: boolean; draft: string; saving: boolean; note: string; scene: string; tray: Held[];
  /* Whoever came here to go on talking can type at once. */
  focus: boolean };
const empty: Room = { turns: [], read: false, more: false, draft: "", saving: true, note: "", scene: "", tray: [], focus: false };
type Cell = { room: Room; listeners: Set<() => void> };

// Leaving the page must not lose an answer that is still on its way, nor words that are kept nowhere else.
const rooms = new Map<string, Cell>();
addEventListener("anima-lock", () => rooms.clear());

export function useRoom(key: string) {
  let cell = rooms.get(key);
  if (!cell) rooms.set(key, cell = { room: empty, listeners: new Set() });
  const here = cell;
  const listen = useCallback((tell: () => void) => { here.listeners.add(tell); return () => { here.listeners.delete(tell); }; }, [here]);
  const room = useSyncExternalStore(listen, () => here.room);
  const change = useCallback((next: Partial<Room> | ((room: Room) => Partial<Room>)) => {
    here.room = { ...here.room, ...(typeof next === "function" ? next(here.room) : next) };
    here.listeners.forEach(tell => tell());
  }, [here]);
  const edit = useCallback((turn: string, next: Partial<Turn> | null) => change(r => ({
    turns: next ? r.turns.map(t => t.key === turn ? { ...t, ...next } : t) : r.turns.filter(t => t.key !== turn),
  })), [change]);
  return { room, change, edit, now: useCallback(() => here.room, [here]) };
}
