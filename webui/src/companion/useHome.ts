import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { zone, type Home } from "../lib/time";
import { useApp } from "../store";

// The last answer per companion, so coming back shows it at once while a fresh one is on its way.
const seen = new Map<string, Home>();
addEventListener("anima-lock", () => seen.clear());

/* When you met, the days to come and the places in use. Read again whenever anything was saved. */
export function useHome(id = "") {
  const { overview, souls } = useApp();
  // A first word can arrive while the page is open, and the hours of the day move on.
  const waiting = !!souls.find(s => s.id === id)?.waiting;
  const [home, setHome] = useState(() => seen.get(id));
  const [keeping, keep] = useState(false);
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    if (!id) return;
    const mine = ++turn.current;
    try {
      const next = await api.get<Home>("/souls/" + id + "/home", { tz: zone() });
      if (mine === turn.current) { seen.set(id, next); setHome(next); }
    } catch { /* The rest of the page still works, and the next change asks again. */ }
  }, [id]);
  useEffect(() => { void refresh(); return () => { ++turn.current; }; }, [refresh, overview, waiting]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 300000);
    return () => clearInterval(timer);
  }, [refresh]);
  return { home, refresh, keeping, keep };
}
export type HomeState = ReturnType<typeof useHome>;
