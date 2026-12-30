import { ask } from "@/components/Ask";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Copy, MessagesSquare, PencilLine, Plus, Square, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, type SoulProfile } from "../../api";
import { ErrorNote, Frame, Loading, Page, useAction, useFrameSlot } from "../../bits";
import { SoulAvatar } from "../../components/SoulAvatar";
import { among, pauseBefore } from "../../lib/talk";
import { goOn, idsOf, lastSaid, tableName, type TableLine, type Tables } from "../../lib/together";
import { useApp } from "../../store";
import { Presence, useFeelings } from "../chat/Presence";
import { TellingWords } from "../chat/Telling";
import { Listen } from "../Listen";
import { hush, useSpeech } from "../voice";
import { Guests } from "./Guests";
import { tableAt, useTable } from "./table";
import "../chat/chat.css";
import "./together.css";
import { asYou } from "../../lib/personal";

const STARTERS = ["今天过得怎么样，一个一个说", "帮我出个主意，你们可以不同意对方", "说一件你们最近觉得有意思的事"];
const touch = () => matchMedia("(pointer: coarse)").matches;
type Speech = ReturnType<typeof useSpeech>;

/* One companion at the table: the same flame as on their own page. It rises when they speak. */
function Seat({ soul, state, chosen, large, pick, disabled }: {
  soul: SoulProfile; state?: "thinking" | "speaking" | "quiet"; chosen: boolean; large: boolean; pick: () => void; disabled: boolean;
}) {
  const { feelings } = useFeelings(soul);
  const lit = state === "thinking" || state === "speaking";
  return <button type="button" className="seat" data-state={state} data-large={large || undefined} aria-pressed={chosen} disabled={disabled} onClick={pick}
    title={chosen ? "改成对大家说" : "只对" + soul.name + "说"} aria-label={"只对" + soul.name + "说"}>
    {feelings ? <Presence soul={soul} feelings={feelings} thinking={lit} kick={state === "speaking" ? 1 : 0}/> : <SoulAvatar id={soul.id} name={soul.name} size={large ? 60 : 32}/>}
    <span>{soul.name}</span></button>;
}

/* Each companion has a voice of their own. */
function Voice({ soul, tell }: { soul: SoulProfile; tell: (id: string, speech: Speech) => void }) {
  const speech = useSpeech(soul);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => tell(soul.id, speech), [soul.id, speech.can, speech.page, speech.speaking, tell]);
  return null;
}

function Said({ line, name, speech, fresh, busy, erase, tell }: {
  line: TableLine; name: string; speech?: Speech; fresh: boolean; busy: boolean; erase: () => void; tell: (problem: string) => void;
}) {
  const { setPeek } = useApp();
  const first = line.memories[0], recalled = Array.from(asYou(first?.content ?? ""));
  return <div className="table-line" data-new={fresh || undefined}>
    <SoulAvatar id={line.soul_id!} name={name} size={32}/>
    <div><small>{name}</small>
      <div className="told">{line.text.split(/\n{2,}/).map((part, i) => <p key={i}>{part}</p>)}</div>
      <footer>
        {first && <button type="button" className="table-memory" onClick={() => setPeek(first.id)}>想起了「{recalled.slice(0, 18).join("")}{recalled.length > 18 && "…"}」{line.memories.length > 1 && "等 " + line.memories.length + " 件事"}</button>}
        <span className="line-tools">
          {speech && <Listen speech={speech} label={false} line={{ key: line.id, text: line.text }} tell={tell}/>}
          <button type="button" aria-label="复制这句" title="复制" onClick={() => void navigator.clipboard.writeText(line.text).then(() => toast("已复制"), () => toast("没能复制，请手动选中"))}><Copy/></button>
          <button type="button" aria-label="删掉这句" title="删掉这句，在场的伙伴也会忘掉" disabled={busy} onClick={erase}><Trash2/></button>
        </span>
      </footer>
    </div>
  </div>;
}

function Talk({ id, all, refresh }: { id: string; all: Tables; refresh: () => Promise<void> }) {
  const { souls, go } = useApp();
  const at = useMemo(() => tableAt(id), [id]);
  const state = useTable(at);
  const { page, draft, to, busy, who, telling, quiet, missed } = state;
  const [problem, setProblem] = useState("");
  const [voices, setVoices] = useState<Record<string, Speech>>({});
  const [editing, edit] = useState(false);
  const slot = useFrameSlot();
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const hear = useCallback((soul: string, speech: Speech) => setVoices(v => ({ ...v, [soul]: speech })), []);

  useEffect(() => { at.load().catch(e => setProblem((e as Error).message)); return hush; }, [at]);
  // A round started elsewhere, or before this window was reloaded.
  const elsewhere = busy && !at.cell.run;
  useEffect(() => {
    if (!elsewhere) return;
    const timer = window.setInterval(() => { if (!document.hidden) at.load().catch(() => undefined); }, 1500);
    return () => window.clearInterval(timer);
  }, [elsewhere, at]);

  const lines = page?.lines ?? [], last = lines.at(-1);
  const follow = useRef(true), height = useRef(0);
  const scroller = () => box.current?.closest("main");
  const first = lines[0]?.id, top = useRef(first);
  useLayoutEffect(() => {
    const main = scroller();
    if (!main) return;
    if (top.current && first !== top.current && !follow.current) main.scrollTop += main.scrollHeight - height.current;
    else if (follow.current) main.scrollTop = main.scrollHeight;
    top.current = first; height.current = main.scrollHeight;
  }, [first, last?.id, who, busy, quiet.length, !!missed, !!page]);
  useEffect(() => {
    const main = scroller();
    if (!main) return;
    const look = () => { if (main.scrollHeight === height.current) follow.current = main.scrollHeight - main.scrollTop - main.clientHeight < 80; };
    const watch = new ResizeObserver(() => { if (follow.current) main.scrollTop = main.scrollHeight; height.current = main.scrollHeight; });
    if (box.current) watch.observe(box.current);
    main.addEventListener("scroll", look, { passive: true });
    return () => { watch.disconnect(); main.removeEventListener("scroll", look); };
  }, []);

  const members = page?.table.members ?? [];
  const seated = members.map(m => souls.find(s => s.id === m.id)).filter((s): s is SoulProfile => !!s);
  const nameOf = (soul: string) => members.find(m => m.id === soul)?.name ?? page?.names[soul] ?? "";
  const chosen = members.filter(m => to.includes(m.id));
  const send = (message: string) => {
    if (!all.model || busy || !members.length) return;
    setProblem(""); hush(); follow.current = true;
    void at.round(all.model.key, { message: message.trim(), to: chosen.map(m => m.id) }).then(refresh);
  };
  const again = () => { if (missed && all.model) { follow.current = true; void at.round(all.model.key, { turn: missed.turn, message: missed.message, to: missed.to }).then(refresh); } };
  const erase = (ids: string[]) => at.withdraw(ids).then(() => { setProblem(""); return true; }, e => { setProblem((e as Error).message); return false; });
  const fill = (words: string) => { at.change({ draft: words }); field.current?.focus(); };
  const mine = !busy ? lastSaid(lines) : undefined;
  const reword = async () => { if (mine && await erase(idsOf(lines, mine.turn))) fill(mine.text); };
  const remove = async () => {
    if (!await ask({ title: "散了这一桌？", note: "说过的话会全部删除，在场的伙伴也会忘掉，无法恢复。", yes: "散了", danger: true })) return;
    try { await api.del("/together/" + id); await refresh(); go("together"); } catch (e) { setProblem((e as Error).message); }
  };
  const blank = !!page && !lines.length && !busy;
  const state_ = (soul: string) => who === soul ? telling ? "speaking" as const : "thinking" as const : quiet.includes(soul) ? "quiet" as const : undefined;
  const words = who ? nameOf(who) + (telling ? "在说…" : "在想…") : busy ? "正在坐近一点…" : quiet.length ? quiet.map(nameOf).join("和") + "听着，没有插话" : "";

  return <div className="chat together" ref={box}>
    {seated.map(s => <Voice key={s.id} soul={s} tell={hear}/>)}
    {slot && page && createPortal(<button type="button" className="receipt-open" aria-haspopup="dialog" onClick={() => edit(true)}><Users/><span>这一桌</span></button>, slot)}
    <div className="chat-log" role="log" aria-label="一起聊的话" aria-busy={busy}>
      {page?.more && <button type="button" className="text-link chat-older" onClick={() => { follow.current = false; void at.older().catch(e => setProblem((e as Error).message)); }}>更早的话</button>}
      {blank && <div className="chat-blank">
        <p>{members.length > 1 ? "都坐下了。想从哪里聊起？" : "这一桌的人不齐了。"}</p>
        <div className="chips">{STARTERS.map(line => <button type="button" key={line} onClick={() => fill(line)}>{line}</button>)}</div>
      </div>}
      {lines.map((line, i) => {
        const pause = pauseBefore(line, lines[i - 1]);
        return <article key={line.id} data-by={line.soul_id ? "ta" : "me"}>
          {pause && <time dateTime={line.at}>{pause}</time>}
          {line.soul_id ? <Said line={line} name={nameOf(line.soul_id)} speech={voices[line.soul_id]} fresh={state.fresh.has(line.id)} busy={busy}
            erase={() => void erase([line.id])} tell={setProblem}/>
            : <div className="said">{line.text.split(/\n{2,}/).map((part, n) => <p key={n}>{part}</p>)}</div>}
        </article>;
      })}
      {telling && who && <article data-by="ta"><div className="table-line"><SoulAvatar id={who} name={nameOf(who)} size={32}/><div><small>{nameOf(who)}</small><TellingWords of={telling}/></div></div></article>}
      {missed && <div className="chat-failed" role="alert"><p>{nameOf(missed.who)}没接上话。{missed.why}{missed.why && !/[。！？]$/.test(missed.why) && "。"}</p>
        <button type="button" className="text-link" disabled={busy || !all.model} onClick={again}>再试一次</button></div>}
      {mine && !missed && <div className="turn-tools"><button type="button" title="收回这句和后面的回答，改好再发" onClick={() => void reword()}><PencilLine/>改一改再说</button></div>}
    </div>
    <form className="chat-dock" onSubmit={e => { e.preventDefault(); send(draft); }}>
      <div className="hearth" data-large={blank || undefined}>
        <div role="group" aria-label="对谁说">{seated.map(s => <Seat key={s.id} soul={s} state={state_(s.id)} chosen={to.includes(s.id)} large={blank} disabled={busy}
          pick={() => { at.change({ to: to.includes(s.id) ? to.filter(t => t !== s.id) : [...to, s.id] }); field.current?.focus(); }}/>)}</div>
        <p role="status">{words || (chosen.length ? "只对" + chosen.map(m => m.name).join("和") + "说" : "")}</p>
      </div>
      {(problem || state.note) && <p role="alert" className="chat-note">{problem || state.note}</p>}
      {!all.model && <p className="chat-note">还没有接上对话模型，伙伴们开不了口。<button type="button" className="text-link" onClick={() => go("settings")}>去接上</button></p>}
      <div className="chat-field">
        <textarea ref={field} rows={1} aria-label="对大家说" value={draft} maxLength={8000} enterKeyHint={touch() ? "enter" : "send"}
          placeholder={chosen.length ? "对" + chosen.map(m => m.name).join("和") + "说" : "对大家说"} onChange={e => at.change({ draft: e.target.value })}
          onKeyDown={e => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || touch() && !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault(); if (draft.trim()) send(draft);
          }}/>
        {busy ? <Button key="stop" type="button" size="icon" variant="outline" aria-label="停下，先不说了" title="停下，先不说了" onClick={() => void at.stop()}><Square/></Button>
          : draft.trim() ? <Button key="send" type="submit" size="icon" disabled={!all.model || !page} aria-label="发送" title="发送"><ArrowUp/></Button>
          : <Button key="go" type="submit" variant="outline" className="go-on" disabled={!all.model || !members.length} title="你不说话，听 TA 们聊一轮"><MessagesSquare/>{goOn(lines.length > 0, chosen)}</Button>}
      </div>
      <div className="chat-terms"><span>在场的伙伴都听得到，也只有 TA 们会记得</span>
        {all.model && <span title={all.model.provider_name + " / " + all.model.model + "，" + all.model.base_url}>由{among(all.model.provider_name)}回复，每人开口用一次</span>}</div>
    </form>
    <Dialog open={editing} onOpenChange={edit}><DialogContent className="table-dialog">
      <DialogTitle>这一桌</DialogTitle>
      <DialogDescription>后来坐下的伙伴，听不到之前说过的话。</DialogDescription>
      {page && <Guests all={all} table={page.table} submit="就这样" done={() => { edit(false); at.change({ to: [] }); void at.load(); void refresh(); }}/>}
      <button type="button" className="text-link table-end" onClick={() => void remove()}><Trash2/>散了这一桌</button>
    </DialogContent></Dialog>
  </div>;
}

export default function Together({ id }: { id?: string }) {
  const { go } = useApp();
  const [all, setAll] = useState<Tables>();
  const { run, error } = useAction();
  const refresh = useCallback(async () => { const next = await run(() => api.get<Tables>("/together")); if (next) setAll(next); }, [run]);
  useEffect(() => { void refresh(); }, [refresh]);
  // The tabs keep their places while people talk. The page without an address opens the latest table.
  const tabs = useMemo(() => [...all?.tables ?? []].sort((a, b) => a.id < b.id ? -1 : 1), [all]);
  const table = id === "new" ? undefined : id ? all?.tables.find(t => t.id === id) : all?.tables[0];
  if (!all) return <Page title="一起聊">{error ? <ErrorNote error={error}/> : <Loading/>}</Page>;
  if (!table) return <Page title={id && id !== "new" ? "这一桌已经散了" : "叫几个伙伴一起聊"} desc="你和 TA 们坐在一起说话，每个人都听得到，也会接对方的话。">
    {all.people.length < 2 ? <div className="notice"><p><strong>还差一位</strong><br/>再有一个伙伴，就能坐成一桌。</p><Button onClick={() => go("new-soul")}>新建伙伴</Button></div>
      : <div className="table-new"><Guests all={all} submit="坐下来聊" done={t => { void refresh().then(() => go("together/" + t.id)); }}/>
        <ul className="table-rules">
          <li>你单独告诉过谁的事，TA 不会在这里提。只有你设成可以分享的回忆才会被说起。</li>
          <li>这里说的话，只有在场的伙伴记得。单独聊天时问起，TA 能想起来。</li>
          <li>这里的话不会整理成长期记忆，也不改变 TA 们的心情。</li>
        </ul></div>}
  </Page>;
  return <Frame title={tableName(table)} lead={<span className="table-faces">{table.members.map(m => <SoulAvatar key={m.id} id={m.id} name={m.name} size={44}/>)}</span>}
    tabs={tabs.map(t => ({ key: t.id, label: tableName(t), icon: <MessagesSquare/>, to: "together/" + t.id }))}
    tools={[{ key: "new", label: "再约一桌", icon: <Plus/>, to: "together/new" }]} active={table.id}>
    <Talk key={table.id} id={table.id} all={all} refresh={refresh}/>
  </Frame>;
}
