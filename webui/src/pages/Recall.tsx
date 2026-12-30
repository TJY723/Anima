import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type Memory, type RecallResponse } from "../api";
import { Callout, ErrorNote, Page, useAction } from "../bits";
import { fmtTime, platformLabel } from "../labels";
import { ALWAYS, NO_FILTER, addCues, cueIdeas, cueText, cuesOf, isAlways, sift, spaceName } from "../lib/memories";
import { useApp } from "../store";
import { MemoryRow } from "./MemoryRow";
import { useMemoryEdit } from "./useMemoryEdit";
import "./memories.css";
import { asYou } from "../lib/personal";

type Blocked = Pick<Memory, "id" | "namespace_id" | "namespace_title" | "content">;
type Result = { who: string; said: string; data: RecallResponse; blocked: Blocked[] };

/* Say something and see what would come to mind. Nothing is answered and nothing is saved, but every line can be put right. */
export default function Recall() {
  const { chars, agents, overview, currentSoul, nsById, mems, setPeek, go } = useApp();
  const [who, setWho] = useState<string>(currentSoul?.id ?? chars[0]?.id ?? agents[0]?.id ?? overview.owner_id);
  const [deep, setDeep] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Result>();
  const act = useAction();
  const name = chars.find(c => c.id === who)?.name ?? agents.find(a => a.id === who)?.name ?? "我";
  const run = async () => {
    const said = q.trim();
    if (!said || act.busy) return;
    const r = await act.run(async () => {
      const { blocked = [], ...data } = await api.post<RecallResponse & { blocked?: Blocked[] }>("/recall", {
        compare_permissions: who !== overview.owner_id, as_principal_id: who, query: said, mode: deep ? "deep" : "eco", limit: 8, include_knowledge: true, include_history: true });
      return { who, said, data, blocked };
    });
    if (r) setRes(r);
  };
  const now = useMemo(() => new Map(mems.map(m => [m.id, m])), [mems]);
  const data = res?.data, sums = data && [data.summaries.global?.summary, data.summaries.own?.summary].filter(Boolean);

  return <Page title="会想起什么" desc="说一句平时会说的话，看 TA 会想起哪几条。这里不会回复，也不会存进聊天，是用来检查和修正记忆的。">
    <form className="mem-write" onSubmit={e => { e.preventDefault(); void run(); }}>
      <textarea rows={1} autoFocus aria-label="说一句话" placeholder="例如，周末去河边走走吧" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void run(); } }}/>
      <div>
        <select aria-label="看谁会想起" value={who} onChange={e => { setWho(e.target.value); setRes(undefined); }}>
          {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          <option value={overview.owner_id}>全部记忆</option></select>
        <label className="mem-deep"><input type="checkbox" checked={deep} onChange={e => setDeep(e.target.checked)}/>想仔细一点<small>也翻资料、聊天原文和淡忘的事，可能调用模型</small></label>
        <Button size="sm" type="submit" disabled={!q.trim() || act.busy}>{act.busy ? "正在想…" : "想一想"}</Button>
      </div>
    </form>
    <ErrorNote error={act.error}/>
    {res && data && <div className="mem-recall">
      {data.meta.notes.map(n => <Callout key={n} tone="yellow" className="mt-4">{n}</Callout>)}
      <section className="mem-lines" aria-label="想起的记忆">
        <h3>{name}会想起<small>{data.memories.length}</small><span>{data.meta.embedding_used ? "按意思找的" : "按字面找的"}，用了 {data.meta.latency_ms} 毫秒</span></h3>
        {data.memories.length ? <ul>{data.memories.map(h => { const m = now.get(h.id); return m && <MemoryRow key={h.id} m={m} place why={why(h)}/>; })}</ul>
          : <p className="empty-line">什么也没想起来。</p>}
      </section>
      <Missing key={res.said + res.who} said={res.said} have={data.memories.map(h => h.id)} spaces={data.readable_namespaces}/>
      {!!sums?.length && <section className="mem-lines"><h3>每次都会带上的概括</h3>{sums.map(s => <p className="mem-sum" key={s}>{asYou(s ?? "")}</p>)}</section>}
      {data.knowledge.length > 0 && <section className="mem-lines"><h3>翻到的资料<small>{data.knowledge.length}</small></h3>
        {data.knowledge.map(k => <div className="mem-found" key={k.id}><p>{k.content}</p><small>{k.collection_title}，{k.document_title}</small></div>)}</section>}
      {data.history.length > 0 && <section className="mem-lines"><h3>翻到的聊天原文<small>{data.history.length}</small></h3>
        {data.history.map(h => <div className="mem-found" key={h.event_id}><p>{h.snippet}</p><small>{platformLabel(h.source_platform)}，{fmtTime(h.occurred_at)}
          <button type="button" className="text-link" onClick={() => go("timeline/" + h.session_id + "/" + h.event_id)}>看整段<ChevronRight/></button></small></div>)}</section>}
      {res.blocked.length > 0 && <section className="mem-lines"><h3>有关，但{name}看不到<small>{res.blocked.length}</small><span>只有你能看见这一段</span></h3>
        {res.blocked.map(b => { const n = nsById.get(b.namespace_id); return <div className="mem-found" key={b.id}><button type="button" onClick={() => setPeek(b.id)}>{asYou(b.content)}</button><small>在「{spaceName(n?.kind, n?.title ?? b.namespace_title)}」里</small></div>; })}</section>}
    </div>}
  </Page>;
}

const why = (h: Memory & { cue?: string }) => h.cue === ALWAYS ? "每次都带着" : h.cue ? "因为说到了「" + h.cue + "」" : h.woken_from_dormant ? "快淡忘的，这次又想起来了" : "";

/* What should have come up and did not. Tying it to the words of the sentence makes sure of it next time. */
function Missing({ said, have, spaces }: { said: string; have: string[]; spaces: string[] }) {
  const { mems } = useApp();
  const edit = useMemoryEdit();
  const [find, setFind] = useState("");
  const [own, setOwn] = useState("");
  const [picked, setPicked] = useState<string[]>(() => cueIdeas(said).slice(0, 1));
  const words = [...new Set([...cueIdeas(said), ...picked])];
  const list = find.trim() ? sift(mems.filter(m => !have.includes(m.id) && (!spaces.length || spaces.includes(m.namespace_id))), { ...NO_FILTER, q: find }).slice(0, 6) : [];
  const tie = async (m: Memory) => {
    const next = addCues(cuesOf(m), picked.join("、")).next;
    await edit.change(m, { cues: cueText(next, isAlways(m)) }, "以后说到" + picked.join("、") + "，就会想起这一条");
  };
  return <section className="mem-lines mem-missing"><h3>该想起的没想起来？</h3>
    <label className="mem-search"><input type="search" aria-label="找那一条" placeholder="找到那一条，把它和这句话连起来" value={find} onChange={e => setFind(e.target.value)}/></label>
    {find.trim() && <>
      <div className="chips"><span>以后说到</span>{words.map(w => <button type="button" key={w} aria-pressed={picked.includes(w)} onClick={() => setPicked(p => p.includes(w) ? p.filter(x => x !== w) : [...p, w])}>{w}</button>)}
        <input aria-label="自己写一个词" placeholder="自己写一个词" maxLength={24} value={own} onChange={e => setOwn(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && own.trim()) { e.preventDefault(); setPicked(addCues(picked, own).next); setOwn(""); } }}/></div>
      {list.length ? list.map(m => { const tied = picked.length > 0 && picked.every(w => cuesOf(m).includes(w)); return <div className="mem-found" key={m.id}><p>{asYou(m.content)}</p>
        <Button size="sm" variant="outline" disabled={!picked.length || tied} onClick={() => void tie(m)}>{tied ? "已经连上了" : "就想起这条"}</Button></div>; })
        : <p className="empty-line">没有找到。是不是还没记下来？</p>}
    </>}
  </section>;
}
