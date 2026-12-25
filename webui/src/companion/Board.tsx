import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api, type SoulProfile } from "../api";
import { appRoute, appWords, modelWords, searchWords, splitBoard, type Board, type BoardApp } from "../lib/board";
import { daysAgo, stampOf } from "../lib/time";
import { useApp } from "../store";
import "./board.css";

const when = (iso: string) => stampOf(iso) + (daysAgo(iso) === 0 ? " " : "");

// The last answer, so coming back shows it at once while a fresh one is on its way.
let seen: Board | undefined;
addEventListener("anima-lock", () => { seen = undefined; });

/* Which apps the companion is in right now, and whether the models behind it answer. */
export function StatusBoard({ soul }: { soul: SoulProfile }) {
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
  if (!board) return <section className="board" aria-hidden="true"/>;
  const { shown, more, off } = splitBoard(board.apps), { talk, search } = board.models;
  const bad = talk.state === "missing" || talk.state === "error";
  const row = (a: BoardApp) => <li key={a.id}><a href={appRoute(a.id)} data-state={a.state} title={a.note || undefined}>
    <strong>{a.name}</strong><span>{appWords(a, when)}</span>
    {a.soul && a.soul.id !== soul.id && <small>{a.soul.name === a.name ? "TA 还没去那边" : "那边是" + a.soul.name}</small>}</a></li>;
  return <section className="board" aria-label="连接状态">
    <header><h2>连接状态</h2><a className="text-link" href="#/vessels">管理连接<ChevronRight/></a></header>
    <div className="board-parts">
      <div>
        <h3>应用</h3>
        {shown.length ? <ul>{shown.map(row)}</ul> : <p className="board-none">还没有接上应用。接上以后，TA 在那边也认得你，这里会显示通没通、刚才有没有用到。</p>}
        {more > 0 && <a className="text-link" href="#/vessels">还有 {more} 个</a>}
        {off.length > 0 && <p className="board-off">还能接　{off.map(a => <a key={a.id} href={appRoute(a.id)}>{a.name}</a>)}</p>}
      </div>
      <div>
        <h3>模型</h3>
        <ul>
          <li><a href="#/settings" data-state={bad ? "fix" : talk.state === "ok" ? "on" : "new"} title={talk.error || undefined}>
            <strong>对话</strong><span>{modelWords(talk, when)}</span>{talk.model && <small>{talk.model}</small>}</a></li>
          <li><a href="#/settings" data-state={search.state === "error" ? "fix" : search.state === "missing" ? "off" : search.state === "ok" ? "on" : "new"} title={search.error || undefined}>
            <strong>找记忆</strong><span>{searchWords(search, when)}</span>{search.model && <small>{search.model}</small>}</a></li>
        </ul>
        {board.paused && <p className="board-off">后台整理已暂停。<a href="#/settings/rules">去打开</a></p>}
      </div>
    </div>
  </section>;
}
