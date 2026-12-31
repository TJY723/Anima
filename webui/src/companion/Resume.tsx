import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpenText, Cpu, Feather, MessageCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { handoffChanged, leadOf, leftWords, liveThreads, pickUp, placeOf, threadWords, watchHandoffs, type Thread } from "../lib/handoff";
import { ownWords } from "../lib/pictures";
import type { SavedLine, SavedPage } from "../lib/talk";
import { stampOf } from "../lib/time";
import { useApp } from "../store";
import { useRoom } from "./chat/room";
import "./resume.css";
import { FirstWord } from "./OwnTime";
import { ThreadDetails } from "./ThreadDetails";
import type { HomeState } from "./useHome";

/* Topics that can still be picked up. Nothing of this is kept anywhere but on the page that shows it. */
export function useThreads(id: string) {
  const { overview } = useApp();
  const [threads, set] = useState<Thread[]>();
  const [failed, fail] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    try {
      const list = await api.get<Thread[]>("/souls/" + id + "/continuity");
      if (request === generation.current) { set(liveThreads(list)); fail(false); }
    } catch (err) {
      // Old servers have no continuity endpoint. Connectivity errors can be retried.
      if (request === generation.current) { set([]); fail(!(err instanceof ApiError && err.status === 404)); }
    }
  }, [id]);
  useEffect(() => {
    void load();
    const look = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(look, 60000);
    const stop = watchHandoffs(load, () => { set([]); void load(); });
    const reset = () => { ++generation.current; clearInterval(timer); stop(); };
    const lock = () => { reset(); set([]); };
    window.addEventListener("anima-lock", lock);
    return () => { reset(); window.removeEventListener("anima-lock", lock); };
  }, [load, overview]);
  useEffect(() => {
    if (!threads?.length) return;
    const expiry = Math.min(...threads.map(thread => Date.parse(thread.expires_at)));
    const timer = window.setTimeout(() => set(current => current && liveThreads(current)), expiry - Date.now());
    return () => clearTimeout(timer);
  }, [threads]);
  return { threads: threads ?? [], ready: !!threads, failed, load };
}

const brief = (text: string) => { const line = [...text.trim().replace(/\s+/g, " ")]; return line.length > 60 ? line.slice(0, 60).join("") + "…" : line.join(""); };

/* The first thing on the home page: what is waiting for an answer, or how to go on. */
export function Resume({ soul, at }: { soul: SoulProfile; at: HomeState }) {
  return <Opening key={soul.id} soul={soul} at={at}/>;
}

function Opening({ soul, at }: { soul: SoulProfile; at: HomeState }) {
  const { go, overview, setCreating } = useApp();
  const { change, room } = useRoom(soul.id + ":dm");
  const { threads, ready, failed, load } = useThreads(soul.id);
  const [picked, choose] = useState("");
  const [expanded, expand] = useState("");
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
  const talk = (thread?: Thread) => {
    // Keep an automatic hint out of tab drafts until the user actually edits it.
    const draft = thread && pickUp(thread);
    change(r => ({ focus: true, ...(thread && draft && !r.draft.trim() && {
      draft, handoffDraft: { text: draft, item_id: thread.item_id, expires_at: thread.expires_at },
    }) }));
    go("workbench/" + soul.id + "/playground");
  };
  if (last === undefined || !ready) return <section className="resume" aria-label="正在读取上次的话题" aria-busy="true"/>;
  if (!at.home && !lost) return <section className="resume" aria-label="正在读取伙伴状态">
    <p className="late">正在读取伙伴状态…</p>
    <div><Button variant="ghost" onClick={() => void at.refresh()}><RotateCcw/>重新读取</Button>
      <Button onClick={() => talk()}><MessageCircle/>去聊天</Button></div>
  </section>;
  const unavailable = failed && <p className="resume-retry" role="status">暂时没读到续聊线索。<button type="button" className="text-link" onClick={() => void load()}>重试</button></p>;
  const lead = leadOf({ note: at.home?.note, threads, last: last ?? undefined, model: at.home?.steps?.model ?? true });
  if (lead.kind === "letter") return <FirstWord key={lead.note.id} soul={soul} note={lead.note} refresh={at.refresh} arrive={() => change({ focus: true })}/>;
  if (lead.kind === "thread") {
    const thread = threads.find(t => t.item_id === picked && leftWords(t.expires_at)) ?? lead.thread;
    const open = expanded === thread.item_id;
    const duplicate = threads.some(t => t.source === thread.source && t.title === thread.title && t.item_id !== thread.item_id);
    return <section className="resume" aria-label="接着上次的话题">
      <h2>{threadWords(thread)}</h2>
      <p>在{thread.source === "qq" ? " QQ " : placeOf(thread.source)}聊的，{stampOf(thread.created_at)}。{leftWords(thread.expires_at)}</p>
      {threads.length > 1 && <label className="resume-switch">换个话题
        <select value={thread.item_id} disabled={act.busy} onChange={e => { choose(e.target.value); expand(""); act.setError(null); }}>
          {threads.map((t, i) => <option key={t.item_id} value={t.item_id}>{i + 1}. {placeOf(t.source)} · {t.title} · {stampOf(t.created_at)}</option>)}
        </select>
      </label>}
      {duplicate && <p>有同名话题，接续前请先查看线索，清掉不再需要的那条。</p>}
      {room.draft.trim() && <p>输入框里有草稿，继续聊会保留原文。</p>}
      <div>
        <Button disabled={act.busy} onClick={() => {
          if (!leftWords(thread.expires_at)) { void load(); return; }
          talk(thread);
        }}><MessageCircle/>继续聊</Button>
        <Button variant="ghost" aria-expanded={open} onClick={() => expand(open ? "" : thread.item_id)}>{open ? "收起线索" : "查看和清除线索"}</Button>
      </div>
      {open && <aside className="resume-detail" aria-label="两端可见的内容">
        <ThreadDetails soul={soul.id} from={thread} preview/>
        <p>只清除这次线索，已保存的聊天仍保留。</p>
        <Button variant="outline" disabled={act.busy} onClick={() => void act.run(async () => {
          await api.del("/souls/" + soul.id + "/continuity/" + thread.item_id);
          expand(""); choose(""); handoffChanged(); await load();
        })}>清掉这次线索</Button>
        <ErrorNote error={act.error}/>
      </aside>}
    </section>;
  }
  if (lead.kind === "talk") return <section className="resume" aria-label="上次聊到这里">
    <blockquote>{brief(ownWords(lead.text, last?.pictures)) || "（图片）"}</blockquote>
    <p>{lead.mine ? "你" : soul.name}上次说的，{stampOf(lead.at)}</p>
    {unavailable}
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
    {unavailable}
    <div><Button onClick={() => talk()}><MessageCircle/>聊第一句</Button>
      <Button variant="ghost" onClick={() => go("import")}><BookOpenText/>带入以前的回忆</Button></div>
  </section>;
}
