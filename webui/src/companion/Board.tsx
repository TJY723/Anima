import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api, type SoulProfile } from "../api";
import { appRoute, appShort, modelWords, searchWords, splitBoard, type Board, type BoardApp } from "../lib/board";
import { troubleWords } from "../lib/backups";
import { dayWords, daysAgo, stampOf } from "../lib/time";
import { Callout } from "../bits";
import { useApp } from "../store";
import "./board.css";

const when = (iso: string) => stampOf(iso) + (daysAgo(iso) === 0 ? " " : "");

// The last answer, so coming back shows it at once while a fresh one is on its way.
let seen: Board | undefined;
addEventListener("anima-lock", () => { seen = undefined; });

/* What is connected and whether it answers. The home page and the connections page both read this, so they never disagree. */
export function useBoard() {
  const { overview } = useApp();
  const [board, setBoard] = useState(seen);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await api.get<Board>("/board");
      if (mine === turn.current) { seen = next; setBoard(next); }
    } catch { /* The rest of the page still works, and the next look asks again. */ }
  }, []);
  useEffect(() => {
    void load();
    const look = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(look, 30000);
    window.addEventListener("focus", look);
    return () => { ++turn.current; window.clearInterval(timer); window.removeEventListener("focus", look); };
  }, [load, overview]);
  return { board, load };
}

/* A damaged library cannot wait further down the page. */
export function LibraryAlarm() {
  const trouble = useBoard().board?.backup;
  return trouble?.kind === "broken" ? <Callout tone="red" className="mt-6">{troubleWords(trouble, dayWords)}。<a className="text-link" href="#/settings/data">去处理</a></Callout> : null;
}

/* One line on the home page: where the companion is, and whether the models answer. Only trouble takes more room. */
export function StatusBoard({ soul }: { soul: SoulProfile }) {
  const { board } = useBoard();
  if (!board) return <section className="board" aria-hidden="true"/>;
  const { shown, more, off } = splitBoard(board.apps, 6), { talk, search } = board.models;
  const bad = talk.state === "missing" || talk.state === "error";
  const trouble = board.apps.filter(a => (a.state === "fix" || a.state === "wait") && a.note);
  const item = (a: BoardApp) => <li key={a.id}><a href={appRoute(a.id)} data-state={a.state} title={a.soul && a.soul.id !== soul.id ? (a.soul.name === a.name ? "没带伙伴" : "那边是" + a.soul.name) : undefined}>
    <strong>{a.name}</strong><span>{appShort(a, when)}</span></a></li>;
  return <section className="board" aria-label="连接状态">
    <h2><a href="#/vessels">连接状态<ChevronRight/></a></h2>
    <ul>
      {shown.map(item)}
      {(more > 0 || off.length > 0) && <li><a href="#/vessels" data-state="more"><span>{more > 0 ? "还有 " + more + " 个" : shown.length ? "还能接 " + off.length + " 个" : "还没接应用，去接一个"}</span></a></li>}
      <li className="board-model"><a href="#/settings" data-state={bad ? "fix" : talk.state === "ok" ? "on" : "new"} title={talk.model || undefined}><strong>对话模型</strong><span>{modelWords(talk, when)}</span></a></li>
      <li><a href="#/settings" data-state={search.state === "error" ? "fix" : search.state === "missing" ? "off" : search.state === "ok" ? "on" : "new"} title={search.model || undefined}><strong>找记忆</strong><span>{searchWords(search, when)}</span></a></li>
    </ul>
    {trouble.map(a => <p key={a.id}>{a.name}：{a.note}。<a className="text-link" href={appRoute(a.id)}>去处理</a></p>)}
    {board.backup?.kind === "failed" && <p>{troubleWords(board.backup, dayWords)}。<a className="text-link" href="#/settings/data">去看看</a></p>}
    {board.paused && <p>后台整理已暂停。<a className="text-link" href="#/settings/rules">去打开</a></p>}
  </section>;
}
