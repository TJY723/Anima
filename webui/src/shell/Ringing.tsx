import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "../api";
import { SoulAvatar } from "../components/SoulAvatar";
import { askIn, CHANGED, RANG, type Call, type Ringing as State } from "../lib/reminders";
import { stampOf } from "../lib/time";
import "../companion/reminders.css";

function note(call: Call) {
  try {
    const shown = new Notification(call.name, { body: call.text, tag: call.id });
    shown.onclick = () => { window.focus(); shown.close(); };
  } catch { /* Some phones only allow this from a service worker. The card is still there. */ }
}

/* Whatever page is open, a reminder that is due lies on top of it until someone says so. */
export function Ringing() {
  const [calls, setCalls] = useState<Call[]>([]);
  const [busy, work] = useState("");
  const seen = useRef(new Set<string>());
  const timer = useRef(0);
  const take = useCallback((state: State) => {
    const fresh = state.calls.filter(c => !seen.current.has(c.id));
    for (const call of fresh) {
      seen.current.add(call.id);
      if (!state.tray && document.hidden && "Notification" in window && Notification.permission === "granted") note(call);
    }
    setCalls(state.calls);
    if (fresh.length) { dispatchEvent(new CustomEvent(RANG, { detail: fresh.map(c => c.soul_id) })); dispatchEvent(new Event(CHANGED)); }
  }, []);
  const look = useCallback(async () => {
    window.clearTimeout(timer.current);
    let wait = 30000;
    try {
      const state = await api.get<State>("/reminders/now");
      wait = askIn(state.next);
      take(state);
    } catch { /* The service may be restarting. */ }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void look(), wait);
  }, [take]);
  useEffect(() => {
    void look();
    // Cards that were just taken must not make this ask itself again at once.
    let soon = 0;
    const again = () => { window.clearTimeout(soon); soon = window.setTimeout(() => void look(), 300); };
    addEventListener(CHANGED, again); addEventListener("focus", again);
    return () => { window.clearTimeout(timer.current); window.clearTimeout(soon); removeEventListener(CHANGED, again); removeEventListener("focus", again); };
  }, [look]);
  async function answer(call: Call, later?: number) {
    work(call.id);
    try {
      take(await api.post<State>("/reminders/calls/" + call.id, later ? { later } : {}));
      dispatchEvent(new Event(CHANGED));
    } catch { void look(); } finally { work(""); }
  }
  if (!calls.length) return null;
  return <section className="ringing" aria-label="提醒" aria-live="assertive">
    {calls.slice(0, 3).map(call => <article key={call.id}>
      <SoulAvatar id={call.soul_id} name={call.name}/>
      <header><span>{call.name}</span><time dateTime={call.due_at}>{stampOf(call.due_at)}</time></header>
      <p>{call.text}</p>
      <footer>
        <Button size="sm" disabled={busy === call.id} onClick={() => void answer(call)}>知道了</Button>
        <Button size="sm" variant="ghost" disabled={busy === call.id} onClick={() => void answer(call, 10)}>10 分钟后再说</Button>
      </footer>
    </article>)}
    {calls.length > 3 && <small>还有 {calls.length - 3} 条</small>}
  </section>;
}
