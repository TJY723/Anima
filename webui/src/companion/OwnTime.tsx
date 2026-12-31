import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronRight, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { askAbout, askNow, hourLight, nearHours, offerPrompt, type Note, type Today } from "../lib/life";
import type { Look } from "../lib/outside";
import { stampOf, zone } from "../lib/time";
import { useApp } from "../store";
import { useRoom } from "./chat/room";
import { Listen } from "./Listen";
import { Sky } from "./Outside";
import { RawWords } from "./RawWords";
import { hush, useSpeech } from "./voice";
import type { HomeState } from "./useHome";
import "./life.css";

/* What a companion wanted to say first. It always shows why, and it can be turned down for good. */
export function FirstWord({ soul, note, refresh, arrive }: { soul: SoulProfile; note: Note; refresh: () => Promise<void>; arrive: () => void }) {
  const { go, reload } = useApp();
  const act = useAction();
  const [raw, showRaw] = useState(false);
  const speech = useSpeech(soul);
  const [quiet, tell] = useState("");
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    const stop = () => { live.current = false; hush(); };
    addEventListener("anima-lock", stop);
    return () => { removeEventListener("anima-lock", stop); stop(); };
  }, [soul.id, note.id]);
  const path = "/souls/" + soul.id + "/care/" + note.id;
  async function answer() {
    const result = await act.run(() => api.post(path + "/answer"));
    if (!live.current) return;
    if (!result) { await refresh(); return; }
    arrive();
    // The chat reads its lines when it opens, and this one is now among them.
    go("workbench/" + soul.id + "/playground");
    void reload();
  }
  async function put(never: boolean) {
    const result = await act.run(() => api.post(path + "/dismiss" + (never ? "?never=true" : "")));
    if (!live.current) return;
    if (!result) { await refresh(); return; }
    if (never) toast("以后不再主动提这类事，可以在「个性」里改回来");
    await Promise.all([refresh(), reload()]);
  }
  return <section className="first-word" aria-label={soul.name + "想跟你说"}>
    {note.topic === "interest" && <small className="interest-label">来自 TA 的想象日常</small>}
    <blockquote>{note.text}</blockquote>
    <p className="time-from"><span>{soul.name}，{stampOf(note.written_at)}</span><span>因为{/^\d/.test(note.reason) && " "}{note.reason}</span>
      {note.origin && <button type="button" aria-expanded={raw} onClick={() => showRaw(!raw)}>{raw ? "收起原话" : "看原话"}</button>}</p>
    {raw && note.origin && <RawWords origin={note.origin}/>}
    <div>
      <Button disabled={act.busy} onClick={() => void answer()}>回一句</Button>
      <Button variant="outline" disabled={act.busy} onClick={() => void put(false)}>知道了</Button>
      <Button variant="ghost" disabled={act.busy} onClick={() => void put(true)}>这类事别再提</Button>
      <Listen speech={speech} line={{ key: note.id, text: note.text }} tell={tell}/>
    </div>
    <ErrorNote error={act.error || quiet || null}/>
  </section>;
}

function Day({ soul, today, sky, refresh }: { soul: SoulProfile; today: Today; sky: Look | null; refresh: () => Promise<void> }) {
  const { go } = useApp();
  const { change, now } = useRoom(soul.id + ":dm");
  function ask(question: string) {
    if (now().draft.trim()) toast("已保留你上次没发出的草稿");
    change(room => ({ draft: offerPrompt(room.draft, question), focus: true }));
    go("workbench/" + soul.id + "/playground");
  }
  const act = useAction();
  const [whole, showWhole] = useState(false);
  const near = nearHours(today.hours);
  const current = today.now;
  const invite = (doing: string) => <button type="button" className="text-link" onClick={() => ask(askNow(doing))}>聊聊这件事</button>;
  const again = async () => { if (await act.run(() => api.post("/souls/" + soul.id + "/today?tz=" + zone()))) await refresh(); };
  return <section className="own-day" aria-label={soul.name + "的一天"}>
    <header><h2>TA 的一天</h2><span title="由模型按设定想象，不会记成你们的经历">想象出来的日常</span>
      <button type="button" className="quiet-icon" disabled={act.busy} aria-label="重写今天" title="重写今天，会调用一次模型" data-busy={act.busy || undefined}
        onClick={() => void again()}><RefreshCw/></button></header>
    {sky && <Sky look={sky}/>}
    {current && !today.hours.some(h => h.when === "now") && <div className="own-now">
      <span>此刻</span><strong>{current.doing}</strong>{invite(current.doing)}
    </div>}
    <ol data-whole={whole || undefined}>{today.hours.map(h =>
      <li key={h.at} data-when={h.when} data-far={!near.has(h.at) || undefined} aria-current={h.when === "now" ? "time" : undefined}
        style={{ "--hour": hourLight(h.at) } as CSSProperties}>
        <time>{h.at}{h.when === "now" && <span>此刻</span>}</time><p>{h.doing}</p>
        {h.when === "now" && <small>{h.energy && "精力" + h.energy}{invite(h.doing)}</small>}
      </li>)}</ol>
    {today.hours.length > near.size && <button type="button" className="text-link own-day-more" aria-expanded={whole} onClick={() => showWhole(!whole)}>{whole ? "收起" : "看一整天"}</button>}
    {today.topic && <p className="own-topic">今天惦记着：{today.topic}
      <button type="button" className="text-link" onClick={() => ask(askAbout(today.topic))}>问问 TA</button></p>}
    <ErrorNote error={act.error}/>
  </section>;
}

const HINT = "anima.lifeHint";
const hinted = () => { try { return localStorage.getItem(HINT) === "off"; } catch { return false; } };

/* The part of the home page that belongs to the companion alone. */
export function OwnTime({ soul, at: { home, refresh, error } }: { soul: SoulProfile; at: HomeState }) {
  const act = useAction();
  const [closed, close] = useState(hinted);
  if (!home) return error ? <section className="own-day own-empty"><ErrorNote error={error}/>
    <button type="button" className="text-link" onClick={() => void refresh()}>重新读取安排</button></section> : null;
  const { life, today } = home;
  if (today) return <Day soul={soul} today={today} sky={home.outside.weather} refresh={refresh}/>;
  if (life.day) return <section className="own-day own-empty"><p>{soul.name}今天的安排还没写好。</p>
    <button type="button" className="text-link" disabled={act.busy} onClick={async () => {
      if (await act.run(() => api.post("/souls/" + soul.id + "/today?tz=" + zone()))) await refresh();
    }}>{act.busy ? "正在写…" : "现在写"}</button><ErrorNote error={act.error}/></section>;
  if (closed || life.journal || life.care) return null;
  return <section className="own-day own-empty"><p>{soul.name}也可以有自己的作息和日记，偶尔先开口说句话。现在都关着。</p>
    <a className="text-link" href={"#/workbench/" + soul.id + "/life"}>看看怎么开<ChevronRight/></a>
    <button type="button" className="quiet-icon" aria-label="不再提示" title="不再提示" onClick={() => {
      try { localStorage.setItem(HINT, "off"); } catch { /* Closed for this visit only. */ }
      close(true);
    }}><X/></button></section>;
}
