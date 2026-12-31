import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpenText, Cpu, Feather, MessageCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { handoffChanged, leadOf, leftWords, pickUp, placeOf, threadWords, watchHandoffs, type Thread } from "../lib/handoff";
import { ownWords } from "../lib/pictures";
import type { SavedLine, SavedPage } from "../lib/talk";
import { stampOf } from "../lib/time";
import { useApp } from "../store";
import { useRoom } from "./chat/room";
import "./resume.css";
import { FirstWord } from "./OwnTime";
import type { HomeState } from "./useHome";

/* Topics that can still be picked up. Nothing of this is kept anywhere but on the page that shows it. */
export function useThreads(id: string) {
  const { overview } = useApp();
  const [threads, set] = useState<Thread[]>([]);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    const list = await api.get<Thread[]>("/souls/" + id + "/continuity").catch(() => []);
    if (request === generation.current) set(list);
  }, [id]);
  useEffect(() => {
    void load();
    const look = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(look, 60000);
    const stop = watchHandoffs(load);
    return () => { ++generation.current; clearInterval(timer); stop(); };
  }, [load, overview]);
  return { threads, load };
}

const brief = (text: string) => { const line = [...text.trim().replace(/\s+/g, " ")]; return line.length > 60 ? line.slice(0, 60).join("") + "…" : line.join(""); };

/* The first thing on the home page: what is waiting for an answer, or how to go on. */
export function Resume({ soul, at }: { soul: SoulProfile; at: HomeState }) {
  const { go, overview, setCreating } = useApp();
  const { change } = useRoom(soul.id + ":dm");
  const { threads, load } = useThreads(soul.id);
  const [last, setLast] = useState<SavedLine | null>();
  // Not being able to look is something else than never having talked.
  const [lost, setLost] = useState(false);
  const [tries, again] = useState(0);
  const act = useAction();
  useEffect(() => {
    let active = true;
    api.get<SavedPage>("/souls/" + soul.id + "/conversation", { limit: 2 })
      .then(page => { if (active) { setLast(page.lines.at(-1) ?? null); setLost(false); } }).catch(() => { if (active) { setLast(l => l ?? null); setLost(true); } });
    return () => { active = false; };
  }, [soul.id, overview, tries]);
  const talk = (draft = "") => { change(r => ({ focus: true, ...(draft && !r.draft.trim() && { draft }) })); go("workbench/" + soul.id + "/playground"); };
  if (!at.home || last === undefined) return <section className="resume" aria-hidden="true"/>;
  const lead = leadOf({ note: at.home.note, threads, last: last ?? undefined, model: at.home.steps?.model ?? true });
  if (lead.kind === "letter") return <FirstWord key={lead.note.id} soul={soul} note={lead.note} refresh={at.refresh} arrive={() => change({ focus: true })}/>;
  if (lead.kind === "thread") {
    const { thread } = lead;
    return <section className="resume" aria-label="接着上次的话题">
      <h2>{threadWords(thread)}</h2>
      <p>在{thread.source === "qq" ? " QQ " : placeOf(thread.source)}聊的，{stampOf(thread.created_at)}。{leftWords(thread.expires_at)}</p>
      <div>
        <Button onClick={() => talk(pickUp(thread))}><MessageCircle/>继续聊</Button>
        <Button variant="ghost" disabled={act.busy} title="只清掉这次的线索，聊过的原话还在" onClick={() => void act.run(async () => {
          await api.del("/souls/" + soul.id + "/continuity/" + thread.item_id);
          handoffChanged(); await load();
        })}>清掉这次线索</Button>
      </div>
      <ErrorNote error={act.error}/>
    </section>;
  }
  if (lead.kind === "talk") return <section className="resume" aria-label="上次聊到这里">
    <blockquote>{brief(ownWords(lead.text, last?.pictures)) || "（图片）"}</blockquote>
    <p>{lead.mine ? "你" : soul.name}上次说的，{stampOf(lead.at)}</p>
    <div><Button onClick={() => talk()}><MessageCircle/>继续聊</Button></div>
  </section>;
  if (lead.kind === "model") return <section className="resume" aria-label="先接上模型">
    <h2>现在可以记事和查找</h2>
    <p>接上模型以后，就能和{soul.name}说话了。</p>
    <div><Button onClick={() => go("settings")}><Cpu/>接上模型</Button>
      <Button variant="ghost" onClick={() => setCreating(true)}><Feather/>先记一件事</Button></div>
  </section>;
  if (lost) return <section className="resume" aria-label="上次的聊天">
    <h2>没读到上次的聊天</h2>
    <p>聊过的话还在，只是这会儿没有读出来。</p>
    <div><Button onClick={() => again(n => n + 1)}><RotateCcw/>再试一次</Button><Button variant="ghost" onClick={() => talk()}><MessageCircle/>去聊天</Button></div>
  </section>;
  const opening = typeof soul.persona?.first_mes === "string" ? soul.persona.first_mes.trim() : "";
  return <section className="resume" aria-label="说上第一句">
    {opening ? <blockquote>{brief(opening)}</blockquote> : <h2>还没说过话</h2>}
    <p>随便聊点什么都行。</p>
    <div><Button onClick={() => talk()}><MessageCircle/>聊第一句</Button>
      <Button variant="ghost" onClick={() => go("import")}><BookOpenText/>带入以前的回忆</Button></div>
  </section>;
}
