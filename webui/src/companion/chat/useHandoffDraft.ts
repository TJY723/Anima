import { useEffect } from "react";
import { api } from "../../api";
import { liveHandoffDraft, watchHandoffs, type Thread } from "../../lib/handoff";
import type { Room, useRoom } from "./room";

/* An untouched suggestion is temporary. Once the user edits it, it belongs to their own draft. */
export function useHandoffDraft(soul: string, room: Room, change: ReturnType<typeof useRoom>["change"]) {
  const draft = room.handoffDraft;
  useEffect(() => {
    if (!draft) return;
    let generation = 0;
    const clear = () => {
      ++generation;
      change(r => r.handoffDraft === draft && r.draft === draft.text ? { draft: "", handoffDraft: undefined } : {});
    };
    const delay = Date.parse(draft.expires_at) - Date.now();
    if (!(delay > 0)) { clear(); return; }
    const check = async () => {
      const request = ++generation;
      const threads = await api.get<Thread[]>("/souls/" + soul + "/continuity").catch(() => []);
      if (request === generation && !liveHandoffDraft(draft, threads)) clear();
    };
    void check();
    const stop = watchHandoffs(check);
    const timer = window.setTimeout(clear, delay);
    return () => { ++generation; stop(); clearTimeout(timer); };
  }, [change, draft, soul]);
}
