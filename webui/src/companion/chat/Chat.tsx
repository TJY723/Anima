import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Brush, ChevronDown, Clapperboard, Copy, PencilLine, RefreshCw, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, ApiError, type Audience, type ModelsConfig, type SimulateResult, type SoulProfile } from "../../api";
import { useFrameSlot } from "../../bits";
import { adviceForTurn, modelDestinations, type RecallMode } from "../../lib/playground";
import { profileParts, moodLabel } from "../../lib/soulHome";
import { among, greetingAt, groundWords, mended, moodRead, newKey, pastOf, pauseBefore, plainly, problemOf, recalledIn, turnsOf, unknownIn, type Held, type RetrySource, type SavedPage, type Turn, type UndoEdit } from "../../lib/talk";
import { zone } from "../../lib/time";
import { asYou } from "../../lib/personal";
import { useApp } from "../../store";
import { placeOf } from "../../lib/handoff";
import { Reconsider, UndoAfterReply } from "./Ground";
import { moodNow, Presence, useFeelings } from "./Presence";
import { PLACES, Receipt } from "./Receipt";
import { joined } from "../../lib/speech";
import { Remember } from "../Remember";
import { Listen } from "../Listen";
import { KeptReminders } from "../Reminders";
import { SentSticker } from "../Stickers";
import { hush, useSpeech } from "../voice";
import { canRecord, MicButton, MicHint, Recording } from "./Mic";
import { Call } from "./Call";
import { pictureForChat } from "../../lib/avatar";
import { imagesIn, MOST, ownWords, type Drawn, type Shot } from "../../lib/pictures";
import { CHANGED } from "../../lib/reminders";
import type { Sent } from "../../lib/stickers";
import { fetchPicture, pasted, pastedUrl, rename, useDrawing } from "./album";
import { AddPicture, Shots, Sketching, Tray } from "./Pictures";
import { add, begin, end, finish, tellingOf, TellingWords } from "./Telling";
import { useRoom } from "./room";
import { useHandoffDraft } from "./useHandoffDraft";
import { useConversation } from "./useConversation";
import "./chat.css";
import { StageFigure, StageTools } from "./StageTools";

const STARTERS = ["今天过得有点累", "还记得我们上次聊到哪儿了吗？", "先听我说完，不用给建议"];
const COMPANY_STARTERS = ["跟大家打个招呼", "最近在忙些什么？", "推荐一样你喜欢的东西"];
const PLAIN_STARTERS = ["我之前说过哪些偏好？", "最近有什么要记得的事？"];
/* A phone keyboard has no other way to begin a new line. */
const touch = () => matchMedia("(pointer: coarse)").matches;

function Words({ text, who }: { text: string; who: "me" | "ta" }) {
  return <div className={who === "me" ? "said" : "told"}>{text.split(/\n{2,}/).map((part, i) => <p key={i}>{part}</p>)}</div>;
}

/* What would come to mind, without asking any model and without keeping the sentence. */
function Glimpse({ turn }: { turn: Turn }) {
  const items = recalledIn(turn);
  const advice = adviceForTurn(turn.result?.compiled_context.sections ?? []);
  return <div className="glimpse">
    <p className="glimpse-lead">{items.length ? "听到这句话，TA 会想起：" : "听到这句话，TA 没有想起以前的事。"}</p>
    {items.slice(0, 5).map(m => <p key={m.id}>{asYou(m.content)}</p>)}
    {advice.length > 0 && <p className="glimpse-lead">会这样接：{advice.map(a => /[。！？]$/.test(a) ? a : a + "。").join("")}</p>}
  </div>;
}

export default function Chat({ soul }: { soul: SoulProfile }) {
  const { go, reload } = useApp();
  const [audience, setAudience] = useState<Audience>("dm");
  const [mode, setMode] = useState<RecallMode>("auto");
  const { room, change, edit, now } = useRoom(soul.id + ":" + audience);
  useHandoffDraft(soul.id, room, change);
  const { turns, draft, tray } = room;
  const [config, setConfig] = useState<ModelsConfig>();
  const [problem, setProblem] = useState("");
  const [glance, setGlance] = useState(false);
  const [receipt, open] = useState<string | true>();
  const [undo, offerUndo] = useState<{ key: string; audience: Audience; edit: UndoEdit }>();
  const { feelings, ask } = useFeelings(soul);
  const speech = useSpeech(soul);
  const [recording, record] = useState(false);
  const [calling, setCalling] = useState(false);
  const onCall = useRef(false);
  const voiceTurn = useRef<string | undefined>(undefined);
  const setCall = (active: boolean) => { onCall.current = active; setCalling(active); };
  const [keeping, keep] = useState(false);
  const art = useDrawing(soul);
  const [blind, setBlind] = useState(false);
  const slot = useFrameSlot();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const url = "/souls/" + soul.id;
  const alone = audience === "dm";
  const [immersive, immerse] = useState(false);
  const targets = useMemo(() => modelDestinations(config?.roles || {}, mode), [config, mode]);
  const replyTarget = config?.reply_target;
  const voice = targets[0];
  const look = glance || !!config && !voice;
  const { scene } = room;
  useEffect(() => {
    if (!room.focus || !room.read) return;
    change({ focus: false });
    const el = field.current;
    el?.focus({ preventScroll: true }); el?.setSelectionRange(el.value.length, el.value.length);
  }, [room.focus, room.read, change]);
  const saving = alone && room.saving && !look && !scene;
  const [setting, set] = useState<string>();
  const busy = turns.some(t => t.state === "waiting");
  const simple = profileParts(soul.modules).simple;

  /* Whoever leaves the page does not hear the rest of it. */
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; hush(); }; }, []);
  const aloud = (key: string, text: string | null | undefined, event?: string | null, byCall = false) => {
    if (here.current && text && speech.can && (byCall ? onCall.current : speech.page?.auto)) {
      void speech.say({ key, text, event: event ?? "" }).then(p => { if (p && here.current) setProblem(p); });
    }
  };
  useEffect(() => {
    let active = true;
    api.get<ModelsConfig>("/models/config").then(c => { if (active) setConfig(c); }).catch(e => { if (active) setProblem((e as Error).message); });
    return () => { active = false; };
  }, []);
  /* Stay at the newest words, unless someone scrolled up to read older ones. */
  const scroller = () => box.current?.closest("main");
  const follow = useRef(true);
  const { missed, paging, refresh, older } = useConversation({
    id: soul.id, alone, now, change, follow, idle: !busy && !recording && !calling && !turns.some(t => t.drawing === "busy"),
  });
  const fresh = useRef(new Set<string>());
  const [first, last] = [turns[0]?.key, turns.at(-1)];
  const held = useRef<{ first?: string; height: number }>({ height: 0 });
  const anchor = useRef<{ node: Element; delta: number } | null>(null);
  const readingTop = () => Math.max(scroller()?.querySelector(".frame-bar")?.getBoundingClientRect().bottom ?? 0,
    matchMedia("(max-width: 760px)").matches ? box.current?.querySelector(".stage-figure")?.getBoundingClientRect().bottom ?? 0 : 0);
  function toggleStage() {
    const top = readingTop();
    const node = !follow.current && Array.from(box.current?.querySelectorAll(".chat-log article") ?? [])
      .find(row => row.getBoundingClientRect().bottom > top);
    anchor.current = node ? { node, delta: node.getBoundingClientRect().top - top } : null;
    immerse(active => !active);
  }
  useLayoutEffect(() => {
    const main = scroller(), place = anchor.current;
    if (!main) return;
    anchor.current = null;
    if (place?.node.isConnected) main.scrollTop += place.node.getBoundingClientRect().top - readingTop() - place.delta;
    else if (follow.current) main.scrollTop = main.scrollHeight;
    held.current.height = main.scrollHeight;
    if (!immersive || !window.visualViewport) return;
    const screen = window.visualViewport;
    const size = () => {
      main.style.setProperty("--available-height", screen.height + "px");
      if (follow.current) main.scrollTop = main.scrollHeight;
    };
    size(); screen.addEventListener("resize", size);
    return () => { screen.removeEventListener("resize", size); main.style.removeProperty("--available-height"); };
  }, [immersive]);
  useLayoutEffect(() => {
    const main = scroller();
    if (!main) return;
    const older = held.current.first && first !== held.current.first && !follow.current;
    if (older) main.scrollTop += main.scrollHeight - held.current.height;
    else if (follow.current) main.scrollTop = main.scrollHeight;
    held.current = { first, height: main.scrollHeight };
  }, [first, last?.key, last?.state, last?.mood, last?.drawing, turns.length, room.read, feelings?.mood, room.note, audience, tray.length]);
  const felt = feelings?.felt;
  useEffect(() => {
    if (felt && last?.was) change(r => ({ turns: r.turns.map((t, i) => i === r.turns.length - 1 ? moodRead(t, felt) : t) }));
  }, [felt?.id, last?.was]);
  useEffect(() => {
    const main = scroller();
    if (!main) return;
    // A picture that just loaded moves the page as well. Only a page that kept its size was moved by hand.
    const look = () => { if (main.scrollHeight === held.current.height) follow.current = main.scrollHeight - main.scrollTop - main.clientHeight < 80; };
    const watch = new ResizeObserver(() => { if (follow.current) main.scrollTop = main.scrollHeight; held.current.height = main.scrollHeight; });
    if (box.current) watch.observe(box.current);
    main.addEventListener("scroll", look, { passive: true });
    return () => { watch.disconnect(); main.removeEventListener("scroll", look); };
  }, []);

  /* The line went dead. The server may well have finished, so it is asked before anything is sent a second time. */
  async function settle(turn: Turn, run: ReturnType<typeof begin>) {
    edit(turn.key, { checking: true, speaking: undefined });
    let answered = false;
    for (const wait of [800, 2500, 6000, 12000]) {
      await new Promise(next => window.setTimeout(next, wait));
      if (run.dropped) return true;
      const page = await api.get<SavedPage>(url + "/conversation", { limit: 40 }).catch(() => undefined);
      if (run.dropped) return true;
      if (!page) continue;
      answered = true;
      const kept = turnsOf(page.lines).find(t => t.key === turn.key);
      if (kept?.reply) { edit(turn.key, { ...kept, checking: undefined, held: undefined, unseen: undefined }); void reload(); void ask(); dispatchEvent(new Event(CHANGED)); return true; }
    }
    edit(turn.key, { state: "failed", checking: undefined, problem: answered ? "核对过了，这句还没有回复。再试一次不会重复记下" : "连不上 Anima，还不知道这句有没有回复。确认它在运行后再试一次，不会重复记下" });
    return true;
  }

  async function send(words: string, again?: Turn, byCall = false) {
    if (byCall && (!onCall.current || !here.current || document.hidden || look || !alone || scene)) return;
    const said = words.trim(), picked = again ? again.held : byCall ? [] : tray;
    if (!said && !picked?.length && !again?.unseen?.length || !config || now().turns.some(t => t.state === "waiting")) return;
    const turn: Turn = again ? { ...again, state: "waiting", problem: undefined }
      : { key: newKey(), at: new Date().toISOString(), said, state: "waiting", saved: saving,
        ...(picked?.length && { held: picked, shots: picked.map(h => ({ id: h.key, alt: "" })) }) };
    if (byCall) voiceTurn.current = turn.key;
    fresh.current.add(turn.key); hush();
    const run = begin(turn.key);
    const history = pastOf(now().turns.filter(t => t.key !== turn.key), turn.saved);
    follow.current = true;
    change(r => ({ note: "", ...(again ? { turns: r.turns.map(t => t.key === turn.key ? turn : t) }
      : { turns: [...r.turns, turn], ...(!byCall && { draft: "", tray: [] }) }) }));
    const put = (next: Partial<Turn>) => { if (!run.dropped) edit(turn.key, next); };
    try {
      if (!look) {
        // Never switch to another service silently when the settings changed in the meantime.
        const fresh = await api.get<ModelsConfig>("/models/config");
        const next = modelDestinations(fresh.roles, mode);
        if (fresh.reply_target !== replyTarget || JSON.stringify(next) !== JSON.stringify(targets)) {
          setConfig(fresh);
          if (run.dropped) return;
          if (again || byCall) put({ state: "failed", problem: "模型设置刚刚变过，请看一眼下面由谁回复，再试一次" });
          else change(r => ({ turns: r.turns.filter(t => t.key !== turn.key), draft: r.draft || said, tray: r.tray.length ? r.tray : picked ?? [],
            note: next[0] ? "回复的模型换成了" + among(next[0].name) + "（" + next[0].model + "）。再发一次，就由新的模型回复。" : "对话模型刚刚被移除了，这句话还没有发出去。" }));
          return;
        }
      }
      if (run.dropped) return;
      const before = feelings?.mood, was = before ? { mood: before, felt: feelings?.felt?.id } : undefined;
      let unseen = turn.unseen ?? [];
      if (turn.held?.length) {
        const stored = await Promise.all(turn.held.map(h => api.sendBytes<{ id: string }>(url + "/pictures", h.blob)));
        turn.held.forEach((h, i) => rename(h.key, stored[i].id));
        unseen = stored.map(s => s.id);
        put({ held: undefined, unseen, shots: unseen.map(id => ({ id, alt: "" })) });
        if (run.dropped) return;
      }
      const r = await api.live<SimulateResult>(url + "/simulate/stream", {
        message: said, audience, mode, use_llm: !look, commit_turn: turn.saved, history, turn: turn.key, tz: zone(), scene: alone ? scene : "",
        pictures: unseen, eyes: art.page?.eyes?.key ?? "", reply_target: look ? undefined : replyTarget,
      }, piece => { if (run.dropped) return; if (!run.text) put({ speaking: true }); add(run, piece); }, run.halt.signal);
      if (run.dropped) return;
      if (r.generated_by === "local") {
        change(s => ({ turns: s.turns.filter(t => t.key !== turn.key), note: r.reply }));
        return;
      }
      if (look) { put({ state: "look", result: r }); return; }
      const kept = { result: r, receipt: r.receipt, mine: r.saved?.mine ?? undefined, answer: r.saved?.answer ?? undefined,
        said: r.said, unseen: undefined, reminders: r.reminders,
        continuity: r.continuity?.used ? r.continuity : undefined, correction: r.correction ?? undefined, ...(unseen.length && { shots: r.pictures }) };
      // Whoever watches the clock should know about it, also when words took some away or moved them.
      if (turn.saved && alone) dispatchEvent(new Event(CHANGED));
      if (r.generated_by !== "llm") { put({ ...kept, state: "failed", problem: problemOf(r) }); return; }
      aloud(turn.key, r.reply, r.saved?.answer, byCall);
      if (!byCall) {
        put({ speaking: true });
        await finish(run, r.reply);
      }
      if (run.dropped) return;
      put({ ...kept, state: "done", speaking: undefined, reply: r.reply, was });
      if (r.draw) void paint(turn.key);
      if (r.sticker) void react(turn.key);
      if (!turn.saved) return;
      void reload();
      const next = await ask();
      if (next?.enabled && !next.inferred && before && next.mood !== before) put({ mood: { from: before, to: next.mood } });
    } catch (e) {
      if (run.dropped) return;
      if (turn.saved && alone && e instanceof ApiError && e.status === 0) { await settle(turn, run); return; }
      put({ state: "failed", speaking: undefined, problem: plainly((e as Error).message) });
      void art.load().catch(() => undefined);
    } finally { end(turn.key, run); }
  }

  /* Most answers stay without one. When none comes, nothing is said about it. */
  async function react(key: string) {
    const turn = now().turns.find(t => t.key === key);
    if (!turn?.reply) return;
    const r = await api.post<{ sticker: Sent | null }>(url + "/stickers/pick", { said: turn.said ?? "", reply: turn.reply.slice(0, 8192), event_id: turn.answer ?? "" }).catch(() => undefined);
    // Another answer may have taken its place meanwhile.
    if (r?.sticker && now().turns.find(t => t.key === key)?.reply === turn.reply) edit(key, { sticker: r.sticker });
  }
  /* The picture follows the words, so nobody waits for it before reading on. */
  async function paint(key: string) {
    const turn = now().turns.find(t => t.key === key);
    if (!turn?.reply || turn.drawing === "busy") return;
    follow.current = true;
    edit(key, { drawing: "busy" });
    try {
      const r = await api.post<Drawn>(url + "/pictures/draw", { event_id: turn.answer ?? "", said: turn.said ?? "", reply: turn.reply, scene: turn.saved || !alone ? "" : scene });
      const id = r.id ?? "here-" + newKey();
      if (r.data) pastedUrl(id, r.data);
      edit(key, { drawing: undefined, drawn: [...now().turns.find(t => t.key === key)?.drawn ?? [], { id, alt: r.alt }] });
    } catch (e) { edit(key, { drawing: plainly((e as Error).message) }); }
    void art.load().catch(() => undefined);
  }
  async function erase(turn: Turn, shot: Shot) {
    try {
      if (!shot.id.startsWith("here-")) await api.del(url + "/pictures/" + shot.id);
      edit(turn.key, { drawn: turn.drawn?.filter(d => d.id !== shot.id) });
    } catch (e) { setProblem((e as Error).message); }
  }
  async function pick(files: File[]) {
    if (!files.length) return;
    setProblem("");
    if (!art.page?.eyes) { setBlind(true); return; }
    try {
      const room = MOST - now().tray.length;
      const held = await Promise.all(files.slice(0, Math.max(0, room)).map(async f => { const key = newKey(), blob = await pictureForChat(f); pasted(key, blob); return { key, blob }; }));
      change(r => ({ tray: [...r.tray, ...held].slice(0, MOST) }));
      if (files.length > room) setProblem("一次最多发 " + MOST + " 张图");
      field.current?.focus();
    } catch (e) { setProblem((e as Error).message); }
  }
  /* Pictures come back into the field together with the words they were sent with. */
  const takeBack = (turn: Turn) => Promise.all((turn.shots ?? []).map(async (s): Promise<Held | undefined> => {
    const blob = (await fetchPicture(soul.id, s.id).catch(() => undefined))?.blob;
    if (!blob) return;
    const key = newKey(); pasted(key, blob); return { key, blob };
  })).then(list => list.filter((h): h is Held => !!h));

  /* Another answer to the newest words. The old one stays until a new one is there. */
  async function retell(turn: Turn, source?: RetrySource) {
    if (busy || !turn.said) return;
    setProblem(""); hush(); follow.current = true; fresh.current.add(turn.key);
    const run = begin(turn.key, turn);
    edit(turn.key, { state: "waiting", reply: undefined, drawn: undefined, drawing: undefined, sticker: undefined, continuity: undefined });
    try {
      const current = await api.get<ModelsConfig>("/models/config");
      if (run.dropped) return;
      if (current.reply_target !== replyTarget || JSON.stringify(modelDestinations(current.roles, mode)) !== JSON.stringify(targets)) {
        setConfig(current);
        throw new Error("模型设置刚刚变过，请确认由谁回复，再试一次。");
      }
      const r = await api.live<SimulateResult>(url + "/simulate/stream", {
        message: turn.said, audience, mode, use_llm: true, commit_turn: turn.saved, again: true, turn: turn.key, tz: zone(),
        reply_target: replyTarget,
        history: source ? [] : pastOf(turns.filter(t => t.key !== turn.key), turn.saved), scene: turn.saved || !alone ? "" : scene,
        ...(source && { retry_without: source }),
      }, piece => { if (run.dropped) return; if (!run.text) edit(turn.key, { speaking: true }); add(run, piece); }, run.halt.signal);
      if (run.dropped) return;
      if (r.generated_by !== "llm") throw new Error(problemOf(r));
      aloud(turn.key, r.reply, r.saved?.answer);
      edit(turn.key, { speaking: true });
      await finish(run, r.reply);
      if (run.dropped) return;
      edit(turn.key, { state: "done", speaking: undefined, reply: r.reply, result: r, receipt: r.receipt, mine: r.saved?.mine ?? undefined, answer: r.saved?.answer ?? undefined,
        continuity: r.continuity?.used ? r.continuity : undefined });
      if (r.draw) void paint(turn.key);
      if (r.sticker) void react(turn.key);
    } catch (e) {
      if (run.dropped) return;
      edit(turn.key, { ...turn, speaking: undefined });
      setProblem("没能换个说法。" + plainly((e as Error).message));
    } finally { end(turn.key, run); }
  }
  /* Take the newest words back into the field, together with the answer to them. */
  async function reword(turn: Turn) {
    const ids = [turn.mine, turn.answer].filter((id): id is string => !!id);
    try {
      const back = await takeBack(turn);
      if (ids.length) await api.post(url + "/conversation/withdraw", { event_ids: ids });
      edit(turn.key, null); change({ tray: back }); fill(ownWords(turn.said, turn.shots));
      if (ids.length) { void ask(); void reload(); dispatchEvent(new Event(CHANGED)); }
    } catch (e) { setProblem((e as Error).message); }
  }
  function stop() {
    const turn = now().turns.find(t => t.state === "waiting");
    if (!turn) return;
    const run = tellingOf(turn.key), old = run?.old;
    // The other answer already took the place of the old one. All that is left to stop is the wait for its letters.
    if (old && run?.done) { hush(); run.seen.forEach(tell => tell()); return; }
    if (run) { run.dropped = true; run.halt.abort(); }
    hush();
    // The service ends the answer and takes back what it may have kept. Only then is the turn really gone.
    const over = api.post(url + "/conversation/stop", { turn: turn.key, again: !!old });
    if (old) {
      edit(turn.key, { ...old, speaking: undefined });
      void over.then(() => { if (here.current && turn.saved) refresh(); }).catch(() => setProblem("停止请求未能确认，请更新对话查看最新回复。"));
      return;
    }
    if (turn.saved) over.catch(() => setProblem("停下了，但没能确认这句话有没有记下。可以刷新后看一眼。"));
    else over.catch(() => undefined);
    edit(turn.key, null);
    if (voiceTurn.current !== turn.key) fill(now().draft || ownWords(turn.said, turn.shots));
    if (turn.shots?.length) void takeBack(turn).then(back => change(r => r.tray.length ? {} : { tray: back }));
  }
  function interrupt() {
    hush();
    if (now().turns.some(t => t.state === "waiting" && t.key === voiceTurn.current)) stop();
  }
  const copy = (words: string) => void navigator.clipboard.writeText(words).then(() => toast("已复制"), () => toast("没能复制，请手动选中"));

  async function withdraw(turn: Turn) {
    const ids = [turn.mine, turn.answer].filter((id): id is string => !!id);
    try {
      if (ids.length) await api.post(url + "/conversation/withdraw", { event_ids: ids });
      const list = now().turns, at = list.findIndex(t => t.key === turn.key);
      edit(turn.key, null);
      open(list[at - 1]?.key ?? list[at + 1]?.key ?? true);
      void ask(); void reload(); dispatchEvent(new Event(CHANGED));
      return undefined;
    } catch (e) { return (e as Error).message; }
  }
  /* A reminder may have been kept although no answer came. Giving the words up gives it up as well. */
  const drop = (turn: Turn) => {
    if (turn.mine) return void withdraw(turn).then(p => { open(undefined); if (p) setProblem(p); });
    edit(turn.key, null);
    if (turn.saved && alone) void api.post(url + "/conversation/stop", { turn: turn.key, again: false }).then(() => dispatchEvent(new Event(CHANGED)), () => undefined);
  };
  const fill = (words: string) => { change({ draft: words }); field.current?.focus(); };

  const opening = typeof soul.persona?.first_mes === "string" ? soul.persona.first_mes.trim() : "";
  const blank = room.read && !turns.length;
  const speaking = speech.speaking?.phase === "playing";
  const unread = turns.filter(t => t.state !== "waiting");
  return <div className="chat" ref={box} data-immersive={immersive || undefined}>
    {slot && createPortal(<StageTools id={soul.id} privateChat={alone} immersive={immersive} toggle={toggleStage}
      disabled={busy || paging || recording || calling} evidence={() => open(true)} refresh={refresh}/>, slot)}
    {immersive && <StageFigure soul={soul} feelings={feelings} onExit={toggleStage}/>}
    {!alone && <div className="chat-place" role="status">
      <p>正在看 TA 在{PLACES[audience].label}会怎么说。只用{audience === "group" ? "可以分享" : "公开"}的回忆，说过的话不保存。</p>
      <button type="button" className="text-link" onClick={() => setAudience("dm")}>回到私聊</button>
    </div>}
    <div className="chat-log" role="log" aria-label={"和" + soul.name + "的对话"} aria-busy={busy}>
      {room.more && <button type="button" disabled={paging || busy} className="text-link chat-older" onClick={() => void older()}>{paging ? "正在读取…" : "更早的对话"}</button>}
      {blank && <div className="chat-blank">
        <Presence soul={soul} feelings={feelings} large/>
        {opening && alone ? <Words who="ta" text={opening}/> : <p>{alone ? greetingAt(new Date().getHours()) : "在" + PLACES[audience].label + "里说一句试试。"}</p>}
        <div className="chips">{(!alone ? COMPANY_STARTERS : simple ? PLAIN_STARTERS : STARTERS).map(line => <button type="button" key={line} onClick={() => fill(line)}>{line}</button>)}</div>
      </div>}
      {turns.map((t, i) => {
        const before = turns[i - 1], pause = pauseBefore(t, before);
        const missing = t.state === "done" && alone && unknownIn(t);
        const items = t.state === "done" && !missing ? recalledIn(t) : [];
        return <article key={t.key} data-state={t.state} data-new={fresh.current.has(t.key) || undefined}>
          {pause && <time dateTime={t.at}>{pause}</time>}
          {alone && t.state !== "look" && (t.saved ? before && !before.saved && before.state !== "look" : !before || before.saved || before.state === "look") &&
            <p className="chat-mark">{t.saved ? "从这里起会保存" : "这一段不保存"}</p>}
          {!!t.shots?.length && <Shots soul={soul.id} shots={t.shots} by="me"/>}
          {ownWords(t.said, t.shots) && <Words who="me" text={ownWords(t.said, t.shots)}/>}
          {t.state === "waiting" && tellingOf(t.key) ? <TellingWords of={tellingOf(t.key)!}/> : t.reply && <Words who="ta" text={t.reply}/>}
          {t.sticker && t.reply && <SentSticker soul={soul.id} sent={t.sticker} changed={gone => { if (gone) edit(t.key, { sticker: null }); }}/>}
          {!!t.reminders?.length && t.state !== "waiting" && <KeptReminders soul={soul.id} items={t.reminders} changed={reminders => edit(t.key, { reminders })}/>}
          {!!t.drawn?.length && <Shots soul={soul.id} shots={t.drawn} by="ta" remove={s => erase(t, s)}/>}
          {t.drawing === "busy" ? <Sketching name={soul.name}/> : t.drawing && <div className="chat-failed" role="alert">
            <p>没画出来。{t.drawing}{!/[。！？]$/.test(t.drawing) && "。"}</p>
            {art.page?.ready && art.page.left > 0 && <button type="button" className="text-link" onClick={() => void paint(t.key)}>再画一次</button>}
            <button type="button" className="text-link" onClick={() => edit(t.key, { drawing: undefined })}>不画了</button>
          </div>}
          {t.state === "look" && <Glimpse turn={t}/>}
          {t.state === "failed" && <div className="chat-failed" role="alert">
            <p>没有等到回复。{t.problem}{t.problem && !/[。！？]$/.test(t.problem) && "。"}</p>
            <button type="button" className="text-link" disabled={busy || look} onClick={() => void send(t.said ?? "", t)}>再试一次</button>
            <button type="button" className="text-link" disabled={busy} onClick={() => drop(t)}>不说这句了</button>
          </div>}
          {t.correction && t.state === "done" && <Reconsider key={t.correction.candidate_id} soul={soul} change={t.correction} settled={() => edit(t.key, { correction: undefined })}/>}
          {undo?.key === t.key && undo.audience === audience && t.state === "done" &&
            <UndoAfterReply key={undo.edit.id + ":" + undo.edit.revision} edit={undo.edit} close={() => offerUndo(undefined)}
              saved={now => change(r => ({ turns: r.turns.map(mended(now)) }))}/>}
          {(items.length > 0 || t.continuity || missing || t.mood || t.reply && t !== last && speech.can) && <footer>
            {t.reply && t !== last && <Listen speech={speech} label={false} line={{ key: t.key, text: t.reply, event: t.answer }} tell={setProblem}/>}
            {t.continuity && t.state === "done" && <button type="button" onClick={() => open(t.key)}>接着{t.continuity.source === "qq" ? " QQ " : placeOf(t.continuity.source)}的话题</button>}
            {items.length > 0 && <button type="button" aria-label={groundWords(items.length) + "，看看这句话凭什么这么说"} onClick={() => open(t.key)}>{groundWords(items.length)}</button>}
            {missing && <button type="button" onClick={() => keep(true)}>没找到这件事，补一句？</button>}
            {t.mood && <button type="button" onClick={() => go("me/" + soul.id)}>心情从{moodLabel(t.mood.from)}变成了{moodLabel(t.mood.to)}</button>}
          </footer>}
          {t === last && t.state === "done" && t.reply && !busy && t.drawing !== "busy" && <div className="turn-tools">
            <Listen speech={speech} line={{ key: t.key, text: t.reply, event: t.answer }} tell={setProblem} label={false}/>
            {t.said && voice && !look && <button type="button" title="换个说法" onClick={() => void retell(t)}><RefreshCw/><span className="sr-only">换个说法</span></button>}
            {art.page?.ready && alone && !look && !t.drawing && <button type="button" disabled={!art.page.left} title={art.page.left ? "把这一刻画成一张图，今天还能画 " + art.page.left + " 张" : "今天画满了"} onClick={() => void paint(t.key)}><Brush/><span className="sr-only">{t.drawn?.length ? "再画一张" : "画出来"}</span></button>}
            {t.said && <button type="button" title="改一改再说：收回这句和 TA 的回答，改好再发" onClick={() => void reword(t)}><PencilLine/><span className="sr-only">改一改再说</span></button>}
            <button type="button" title="复制" onClick={() => copy(t.reply!)}><Copy/><span className="sr-only">复制</span></button>
          </div>}
        </article>;
      })}
      {(busy || speaking || !immersive && turns.length > 0 && feelings) && <div className="presence" role="status" data-busy={busy || undefined}>
        <Presence soul={soul} feelings={feelings} thinking={busy || speaking} kick={turns.filter(t => t.reply).length}/>
        <span>{busy ? turns.some(t => t.checking) ? "正在核对发送结果…" : look ? "正在想…" : soul.name + (turns.some(t => t.speaking) ? "在说…" : "在想…") : speaking ? soul.name + "在说话" : feelings && moodNow(feelings)}</span>
      </div>}
    </div>
    <form className="chat-dock" onSubmit={e => { e.preventDefault(); void send(draft); }}
      onDragOver={e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={e => { const files = imagesIn(e.dataTransfer.files); if (e.dataTransfer.files.length) e.preventDefault(); if (!look && !busy) void pick(files); }}>
      {blind && !art.page?.eyes && <p role="alert" className="chat-note">TA 还看不见图片，要先接上一个会看图的模型。<button type="button" className="text-link" onClick={() => go("settings")}>去接上</button></p>}
      {missed && alone && <p role="alert" className="chat-note">没能核对最新的对话。<button type="button" className="text-link" onClick={refresh} disabled={busy}>更新对话</button></p>}
      {(problem || room.note) && <p role="alert" className="chat-note">{problem || room.note}</p>}
      {config && !voice && <p className="chat-note">还没有给 TA 接上对话模型，现在只能看看 TA 会想起什么。<button type="button" className="text-link" onClick={() => go("settings")}>去接上</button></p>}
      {setting !== undefined ? <div className="scene-edit">
        <input autoFocus aria-label="想象一个场景" maxLength={200} value={setting} placeholder="例如，下着雨的旧车站，末班车还没来" onChange={e => set(e.target.value)}
          onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") set(undefined); if (e.key === "Enter") { e.preventDefault(); change({ scene: setting.trim() }); set(undefined); field.current?.focus(); } }}/>
        <Button type="button" size="sm" onClick={() => { change({ scene: setting.trim() }); set(undefined); field.current?.focus(); }}>就在这里</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => set(undefined)}>取消</Button>
      </div> : scene && alone && <div className="scene-now"><Clapperboard/><button type="button" title="改一改场景" onClick={() => set(scene)}>{scene}</button>
        <button type="button" className="quiet-icon" aria-label="离开这个场景" title="离开这个场景" onClick={() => change({ scene: "" })}><X/></button></div>}
      {recording && speech.page?.ear ? <Recording ear={speech.page.ear} heard={words => change(r => ({ draft: joined(r.draft, words) }))}
        close={p => { record(false); setProblem(p ?? ""); window.setTimeout(() => field.current?.focus()); }}/> : <div className="chat-field" data-tray={tray.length > 0 || undefined}>
        {tray.length > 0 && <Tray held={tray} drop={key => change(r => ({ tray: r.tray.filter(h => h.key !== key) }))}/>}
        {!look && <AddPicture add={files => void pick(files)} disabled={busy || !config || tray.length >= MOST}/>}
        <textarea ref={field} rows={1} aria-label={"对" + soul.name + "说"} value={draft} maxLength={8000} enterKeyHint={touch() ? "enter" : "send"}
          placeholder={look ? "写一句话，看看 TA 会想起什么" : "想说什么都可以"}
          onChange={e => change({ draft: e.target.value })}
          onPaste={e => { const files = imagesIn(e.clipboardData.files); if (files.length && !look && !busy) { e.preventDefault(); void pick(files); } }}
          onKeyDown={e => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || touch() && !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault(); e.currentTarget.form?.requestSubmit();
          }}/>
        {speech.page?.ear && canRecord() && <MicButton disabled={busy || !config || calling} start={() => record(true)}/>}
        {speech.page && !speech.page.ear && !!config && canRecord() && <MicHint/>}
        {busy ? <Button key="stop" type="button" size="icon" variant="outline" aria-label="停下，先不说了" title="停下，先不说了" onClick={stop}><Square/></Button>
          : <Button key="send" type="submit" size="icon" disabled={busy || !draft.trim() && !(tray.length && !look) || !config} aria-label={look ? "看看 TA 会想起什么" : "发送"} title={look ? "看看 TA 会想起什么" : "发送"}><ArrowUp/></Button>}
      </div>}
      {tray.length > 0 && art.page?.eyes && <p className="chat-note tray-note">图片会发给{among(art.page.eyes.name)}（{art.page.eyes.model}）看一眼，写成一句描述。照片里的地点和时间已经去掉。</p>}
      <div className="chat-terms">
        {look ? <span>只在本机想一想，这段不保存</span> : !alone ? <span>这段不保存</span> : <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button">{scene ? "想象里的话不保存" : room.saving ? "会保存" : "这段不保存"}<ChevronDown/></button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="chat-menu">
            <DropdownMenuRadioGroup value={room.saving ? "yes" : "no"} onValueChange={v => change({ saving: v === "yes" })}>
              <DropdownMenuRadioItem value="yes"><span>会保存<small>原话存在这台电脑上，TA 会慢慢了解你。开着自动整理时，整理模型也会读到。</small></span></DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="no"><span>这段不保存<small>接下来的话只留在这个窗口，刷新后就没有了，也接不到 QQ。对话模型还是会读到它。</small></span></DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator/>
            <DropdownMenuItem onSelect={() => window.setTimeout(() => set(scene))}><span>{scene ? "换一个场景" : "想象一个场景"}<small>一起演一段，TA 知道是假的，说的话都不会记下来。</small></span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        {alone && <Call key={JSON.stringify([targets, replyTarget])} soul={soul} speech={speech} enabled={!!voice && !look && !scene && setting === undefined}
          saving={saving} model={voice ? voice.name + " · " + voice.model : ""} busy={busy} recording={recording}
          active={calling} setActive={setCall} interrupt={interrupt} send={text => void send(text, undefined, true)} report={setProblem}/>}
        {voice && <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" title={voice.name + " / " + voice.model + "，" + voice.url}>{glance ? "没有请模型回复" : "由" + among(voice.name) + "回复"}<ChevronDown/></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="chat-menu">
            <DropdownMenuRadioGroup value={glance ? "look" : "reply"} onValueChange={v => setGlance(v === "look")}>
              <DropdownMenuRadioItem value="reply"><span>由{among(voice.name)}回复<small>{voice.model}。你的话和想起的事会发给它，可能产生费用。</small></span></DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="look"><span>只看 TA 会想起什么<small>不请模型回复，不发送，也不保存。</small></span></DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator/>
            <DropdownMenuItem onSelect={() => go("settings")}>换一个模型</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>
    </form>
    {keeping && <Remember soul={soul} close={() => keep(false)} saved={() => {}}/>}
    {receipt && <Receipt soul={soul} turns={unread} chosen={receipt === true ? undefined : receipt} choose={open} close={() => open(undefined)}
      audience={audience} setAudience={a => { if (a !== "dm") { immerse(false); hush(); } setAudience(a); open(true); }} mode={mode} setMode={setMode} targets={look ? [] : targets} busy={busy} withdraw={withdraw}
      again={last?.said && last.state === "done" && last.reply && voice && !look && !busy ? { key: last.key, go: (source, edit) => {
        if (edit) offerUndo({ key: last.key, audience, edit });
        open(undefined); void retell(last, source);
      } } : undefined}
      change={next => change(r => ({ turns: r.turns.map(next) }))}/>}
  </div>;
}
