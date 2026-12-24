import { useEffect, useSyncExternalStore } from "react";
import { api } from "../api";
import { due, type UpdateState } from "../lib/updates";

/* One answer for the sidebar and the help page. */
let known: UpdateState | undefined, asked = false;
const listeners = new Set<() => void>();
const keep = (s: UpdateState) => { known = s; for (const tell of listeners) tell(); return s; };
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

export const checkUpdates = () => api.post<UpdateState>("/updates/check").then(keep);
export const watchUpdates = (watch: boolean) => api.patch<UpdateState>("/updates", { watch }).then(keep);

export function useUpdates() {
  const state = useSyncExternalStore(listen, () => known);
  useEffect(() => {
    if (asked) return;
    asked = true;
    const look = async () => {
      try { if (due(keep(await api.get<UpdateState>("/updates")))) await checkUpdates(); }
      catch { /* No network is no news. The help page says so when asked. */ }
    };
    void look();
    // Anima stays open for days, so the question comes up again while it runs.
    window.setInterval(() => { if (!document.hidden) void look(); }, 6 * 60 * 60 * 1000);
  }, []);
  return state;
}
