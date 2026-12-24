import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api, type Memory } from "../api";
import { useApp } from "../store";

type Line = { id: string; content: string; mine: boolean; speaker: string };

/* A saved memory first has to be asked where it came from. */
export function MemoryWords({ id }: { id: string }) {
  const [origin, setOrigin] = useState<{ session_id: string; event_id: string } | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.get<Memory>("/memories/" + id)
      .then(m => { const first = m.source_events?.[0]; if (active) setOrigin(first ? { session_id: first.session_id, event_id: first.id } : null); })
      .catch(e => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [id]);
  if (origin) return <RawWords origin={origin}/>;
  return <div className="raw"><p role={error ? "alert" : undefined}>{error || (origin === null ? "这条没有对应的聊天原话，是直接写下的。" : "正在找原话…")}</p></div>;
}

/* The original lines around one sentence, read from the chat only when someone asks for them. */
export function RawWords({ origin }: { origin: { session_id: string; event_id: string } }) {
  const { go } = useApp();
  const [lines, setLines] = useState<Line[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.get<{ events: Line[] }>("/sessions/" + encodeURIComponent(origin.session_id) + "/window", { anchor: origin.event_id, limit: 5 })
      .then(page => { if (active) setLines(page.events); })
      .catch(e => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [origin.session_id, origin.event_id]);
  return <div className="raw" aria-live="polite">
    {error ? <p role="alert">{error}</p> : !lines ? <p className="late">正在找原话…</p> : lines.map(l =>
      <div key={l.id} data-here={l.id === origin.event_id || undefined}><span>{l.mine ? "你" : l.speaker}</span><p>{l.content}</p></div>)}
    <button type="button" className="text-link" onClick={() => go("timeline/" + origin.session_id + "/" + origin.event_id)}>打开整段对话<ArrowUpRight/></button>
  </div>;
}
