import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api } from "../../api";
import { RANG } from "../../lib/reminders";
import { ConversationReads, extendBack } from "../../lib/resumeChat";
import { mergeTurns, savedLines, turnsOf, type SavedPage } from "../../lib/talk";
import type { useRoom } from "./room";

type Context = Pick<ReturnType<typeof useRoom>, "now" | "change"> & {
  id: string; alone: boolean; idle: boolean; follow: RefObject<boolean>;
};

export function useConversation({ id, alone, idle, now, change, follow }: Context) {
  const url = "/souls/" + id + "/conversation";
  const [missed, setMissed] = useState(false);
  const [paging, setPaging] = useState(false);
  const reads = useMemo(() => new ConversationReads(), [now]);
  const canRefresh = useRef(false);
  canRefresh.current = idle && !paging;
  const latest = useCallback(async (background = false) => {
    const eligible = () => !document.hidden && canRefresh.current && follow.current;
    if (!alone || (background && !eligible())) return;
    const current = reads.start();
    const base = now().turns;
    try {
      // The server owns the whole visible tail. Never keep a stale first line
      // just because its timestamp predates the new first line.
      const page = await api.get<SavedPage>(url, { limit: Math.min(100, Math.max(40, savedLines(base))) });
      if (!current() || (background && !eligible())) return;
      if (base !== now().turns) {
        if (!now().read) change({ read: true });
        return;
      }
      setMissed(false);
      change({ read: true, turns: mergeTurns(turnsOf(page.lines), base, true), more: page.more });
    } catch {
      if (current()) { change({ read: true }); setMissed(true); }
    }
  }, [alone, change, now, reads, follow, url]);

  useEffect(() => {
    setMissed(false);
    setPaging(false);
    if (!alone) { change({ read: true }); return; }
    void latest();
    const wake = () => {
      if (!document.hidden && follow.current && canRefresh.current) reads.schedule(() => void latest(true));
    };
    const rang = (e: Event) => {
      if ((e as CustomEvent<string[]>).detail.includes(id)) wake();
    };
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    window.addEventListener(RANG, rang);
    document.addEventListener("visibilitychange", wake);
    return () => {
      reads.cancel();
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener(RANG, rang);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [alone, change, follow, id, latest, reads]);

  const older = useCallback(async () => {
    if (!alone || paging) return;
    const current = reads.start();
    const base = now().turns;
    setPaging(true);
    try {
      const page = await api.get<SavedPage>(url, { limit: 41, before: Math.max(0, savedLines(base) - 1) });
      if (!current() || base !== now().turns) return;
      const turns = extendBack(page, base);
      if (!turns) {
        change({ note: "记录在别处变动了，请先更新对话再往前翻。" });
        setMissed(true);
        return;
      }
      follow.current = false;
      setMissed(false);
      change({ turns, more: page.more });
    } catch {
      if (current()) change({ note: "更早的对话没能载入，稍后可以重试。" });
    } finally { if (current()) setPaging(false); }
  }, [alone, change, follow, now, paging, reads, url]);

  const refresh = useCallback(() => {
    setPaging(false);
    follow.current = true;
    change({ note: "" });
    void latest();
  }, [change, follow, latest]);
  return { missed, refresh, paging, older };
}
