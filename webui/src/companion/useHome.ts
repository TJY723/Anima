import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { noteTime } from "../lib/life";
import { zone, type Home } from "../lib/time";
import { useApp } from "../store";

/* The first word, current activity and their sources belong to the live, unlocked page only. */
export function useHome(id = "") {
  const { overview, souls } = useApp();
  const waiting = !!souls.find(s => s.id === id)?.waiting;
  const [snapshot, show] = useState<{ id: string; home: Home }>();
  const [keeping, keep] = useState(false);
  const [error, fail] = useState("");
  const turn = useRef(0);
  const current = useRef("");
  const expires = useRef<number | undefined>(undefined);
  const home = snapshot?.id === id ? snapshot.home : undefined;

  const refresh = useCallback(async (): Promise<void> => {
    if (!id || current.current !== id || document.hidden) return;
    const mine = ++turn.current, start = performance.now();
    try {
      const next = await api.get<Home>("/souls/" + id + "/home", { tz: zone() });
      if (mine !== turn.current || current.current !== id || document.hidden) return;
      clearTimeout(expires.current);
      const remaining = next.note ? noteTime(next.note, start, performance.now()) : 0;
      show({ id, home: remaining ? next : { ...next, note: null } });
      fail("");
      if (remaining) expires.current = window.setTimeout(() => {
        show(last => last?.id === id ? { id, home: { ...last.home, note: null } } : last);
        void refresh();
      }, remaining);
    } catch (reason) {
      if (mine !== turn.current) return;
      show(undefined);
      fail(reason instanceof Error ? reason.message : "暂时读不到今天的安排");
    }
  }, [id]);

  useEffect(() => {
    const clear = () => { ++turn.current; clearTimeout(expires.current); show(undefined); fail(""); };
    const lock = () => { current.current = ""; clear(); };
    const visibility = () => { if (document.hidden) clear(); else void refresh(); };
    const focus = () => { void refresh(); };
    clear();
    keep(false);
    current.current = id;
    addEventListener("anima-lock", lock);
    addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      ++turn.current;
      current.current = "";
      clearTimeout(expires.current);
      removeEventListener("anima-lock", lock);
      removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [id, refresh]);
  useEffect(() => { void refresh(); }, [refresh, overview, waiting]);
  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), home?.note ? 60000 : 300000);
    return () => clearInterval(timer);
  }, [refresh, home?.note?.id]);
  return { home, refresh, keeping, keep, error };
}
export type HomeState = ReturnType<typeof useHome>;
