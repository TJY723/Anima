import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, Cpu, ScanSearch } from "lucide-react";
import { api, type SoulProfile } from "../api";
import { appRoute, appShort, modelWords, searchWords, splitBoard, type Board, type BoardApp } from "../lib/board";
import { troubleWords } from "../lib/backups";
import { dayWords, daysAgo, stampOf } from "../lib/time";
import { Callout } from "../bits";
import { useApp } from "../store";
import { AppTile } from "../components/AppTile";
import "./board.css";
import "./underway.css";

const when = (iso: string) => stampOf(iso) + (daysAgo(iso) === 0 ? " " : "");

// The last answer, so coming back shows it at once while a fresh one is on its way.
let seen: Board | undefined;
addEventListener("anima-lock", () => { seen = undefined; });

/* What is connected and whether it answers. The home page and the connections page both read this, so they never disagree. */
export function useBoard() {
  const { overview } = useApp();
  const [board, setBoard] = useState(seen);
  const [failed, setFailed] = useState(false);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await api.get<Board>("/board");
      if (mine === turn.current) { seen = next; setBoard(next); setFailed(false); }
    } catch { /* The rest of the page still works, and the next look asks again. */ if (mine === turn.current) setFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    const look = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(look, 30000);
    window.addEventListener("focus", look);
    return () => { ++turn.current; window.clearInterval(timer); window.removeEventListener("focus", look); };
  }, [load, overview]);
  return { board, failed, load };
}

/* A damaged library cannot wait further down the page. */
export function LibraryAlarm() {
  const trouble = useBoard().board?.backup;
  return trouble?.kind === "broken" ? <Callout tone="red" className="mt-6">{troubleWords(trouble, dayWords)}。<a className="text-link" href="#/settings/data">去处理</a></Callout> : null;
}

/* Where the companion is, and whether the models answer. The words come first, the dot only repeats them. */
export function StatusBoard({ soul }: { soul: SoulProfile }) {
  const { board, failed, load } = useBoard();
  if (!board && failed) return <section className="board tray-box" aria-label="连接状态"><header><h2>连接状态</h2></header>
    <div className="sheet"><p>这会儿读不到。<button type="button" className="text-link" onClick={() => void load()}>再试一次</button></p></div></section>;
  if (!board) return <section className="board tray-box" aria-hidden="true"/>;
  const { shown, more, off } = splitBoard(board.apps, 4), { talk, search } = board.models;
  const bad = talk.state === "missing" || talk.state === "error";
  const trouble = board.apps.filter(a => (a.state === "fix" || a.state === "wait") && a.note);
  const item = (a: BoardApp) => <li key={a.id}><a href={appRoute(a.id)} data-state={a.state} title={a.soul && a.soul.id !== soul.id ? (a.soul.name === a.name ? "没带伙伴" : "那边是" + a.soul.name) : undefined}>
    <AppTile id={a.id} name={a.name}/><strong>{a.name}</strong><span>{appShort(a, when)}</span></a></li>;
  return <section className="board tray-box" aria-label="连接状态">
    <header><h2>连接状态</h2><a className="text-link" href="#/vessels">{more > 0 ? "还有 " + more + " 个" : off.length > 0 ? "还能接 " + off.length + " 个" : "管理"}<ChevronRight/></a></header>
    <div className="sheet"><ul>
      {shown.map(item)}
      {!shown.length && <li><a href="#/vessels" data-state="more"><span>还没接应用，去接一个</span></a></li>}
      <li className="board-model"><a href="#/settings" data-state={bad ? "fix" : talk.state === "ok" ? "on" : "new"} title={talk.model || undefined}><Cpu/><strong>对话模型</strong><span>{modelWords(talk, when)}</span></a></li>
      <li><a href="#/settings" data-state={search.state === "error" ? "fix" : search.state === "missing" ? "off" : search.state === "ok" ? "on" : "new"} title={search.model || undefined}><ScanSearch/><strong>找记忆</strong><span>{searchWords(search, when)}</span></a></li>
    </ul>
    {trouble.map(a => <p key={a.id}>{a.name}：{a.note}。<a className="text-link" href={appRoute(a.id)}>去处理</a></p>)}
    {board.backup?.kind === "failed" && <p>{troubleWords(board.backup, dayWords)}。<a className="text-link" href="#/settings/data">去看看</a></p>}
    {board.paused && <p>后台整理已暂停。<a className="text-link" href="#/settings/rules">去打开</a></p>}
    </div>
  </section>;
}
