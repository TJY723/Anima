import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BookHeart, ChevronLeft, ChevronRight, PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type SoulProfile } from "../api";
import { ErrorNote, Loading } from "../bits";
import { useGlide } from "../feel";
import { fmtTime, kindLabel, platformLabel } from "../labels";
import { moodHue } from "../lib/aura";
import { asYou } from "../lib/personal";
import { watchAlbum } from "../lib/photoWall";
import { latestBook, moodLabel, profileParts } from "../lib/soulHome";
import { groupTime, LEVEL, lunarDay, monthAfter, monthCursor, monthOf, withinMonth, zone, type Row, type TimePage, type View } from "../lib/time";
import type { Chapter } from "../pages/Memoirs";
import { useApp } from "../store";
import { DiaryEntry, WriteDiary } from "./Diary";
import { MemoryWords, RawWords } from "./RawWords";
import { MonthDates } from "./Days";
import { PhotoWall } from "./PhotoWall";
import type { HomeState } from "./useHome";

const PAGE = 12;
type AxisView = View | "photos";
const views: Record<AxisView, string> = { all: "全部", photos: "照片墙", key: "重要节点", diary: "日记", mood: "情绪轨迹" };

const said = (text: string) => "「" + text + (Array.from(text).length >= 140 ? "…" : "") + "」";

function Entry({ row, view, soul, changed }: { row: Row; view: View; soul: SoulProfile; changed: () => void }) {
  const { setPeek } = useApp();
  const [raw, showRaw] = useState(false);
  const { item, stamp, again } = row;
  let title: ReactNode = item.title, text: ReactNode = item.text && "你说" + said(item.text);
  if (item.type === "diary") return <li className="time-item" data-mark="diary">
    <time dateTime={item.at} title={fmtTime(item.at, false)} data-again={again || undefined}>{stamp}</time>
    <DiaryEntry soul={soul} item={item} whole={view === "diary"} changed={changed}/>
  </li>;
  const from: ReactNode[] = [];
  const place = item.type === "memory" || item.platform ? platformLabel(item.platform) : "";
  switch (item.type) {
    case "memory":
      title = <button type="button" onClick={() => setPeek(item.id)}>{asYou(item.title)}</button>;
      text = item.text && asYou(item.text);
      from.push(item.level === "core" || item.level === "milestone" ? LEVEL[item.level] : kindLabel(item.kind));
      if (item.mood) from.push("那时" + moodLabel(item.mood));
      from.push(item.guessed ? "推测" : !item.origin && place === "手动" ? "你写下的" : place);
      break;
    case "moment":
      title = view !== "key" && item.from ? "从" + moodLabel(item.from) + "到" + moodLabel(item.mood) : item.title;
      if (item.topic) from.push(item.topic);
      from.push(place);
      if (item.guessed) from.push("推测");
      break;
    case "talk": from.push("私聊", place, "这天你说了 " + item.said + " 句"); break;
    case "scene": text = item.text; from.push("小世界 · 想象场景", item.with.length > 0 && "和" + item.with.join("、")); break;
    case "met": title = item.origin ? "第一次说话" : "你们认识了"; from.push("相识", place); break;
  }
  const small = item.type === "memory" && (item.level === "habit" || item.level === "daily");
  const mark = small ? "small" : item.type === "met" || item.type === "memory" ? "key" : item.type;
  const hue = item.type === "moment" ? { "--dot": `hsl(${moodHue(item.mood)} 46% 56%)` } as CSSProperties : undefined;
  return <li className="time-item" data-mark={mark} style={hue}>
    <time dateTime={item.at} title={fmtTime(item.at, item.at.length > 10)} data-again={again || undefined}>{stamp}</time>
    <div>
      {title && <h4>{title}</h4>}
      {text && <p className={title ? undefined : "time-said"}>{text}</p>}
      <p className="time-from">
        {from.filter(Boolean).map((f, i) => <span key={i}>{f}</span>)}
        {(item.origin || view === "key" && item.type === "memory") && <button type="button" aria-expanded={raw}
          onClick={() => showRaw(!raw)}>{view === "key" ? raw ? "收起依据" : "查看依据" : raw ? "收起原话" : "看原话"}</button>}
        {item.type === "scene" && <a href={"#/world/" + soul.id}>看这一幕</a>}
      </p>
      {raw && (item.origin ? <RawWords origin={item.origin}/> : item.type === "memory" && <MemoryWords id={item.id}/>)}
    </div>
  </li>;
}

function BookLink({ id }: { id: string }) {
  const { overview } = useApp();
  const [book, setBook] = useState<Chapter>();
  const path = "/people/" + overview.owner_id + "/relationships/" + id + "/stories";
  useEffect(() => {
    let active = true;
    api.get<{ chapters: Chapter[] }>(path, { topic: "", offset: 0 })
      .then(({ chapters }) => { if (active) setBook(latestBook(chapters)); })
      .catch(() => { if (active) setBook(undefined); });
    return () => { active = false; };
  }, [path, overview]);
  if (!book) return null;
  return <a className="book-link" href={"#/shared/" + id + "/book/" + book.id}>
    <BookHeart/><span><small>最近写成的长篇回忆</small>{book.title}</span><ChevronRight/>
  </a>;
}

/* Everything you lived through together, newest first. Each entry leads back to where it came from. */
type TimeProps = { soul: SoulProfile; home: HomeState["home"]; initialView?: AxisView };

export function TimeAxis(props: TimeProps) {
  return <Axis key={props.soul.id} {...props}/>;
}

function Axis({ soul, home, initialView = "all" }: TimeProps) {
  const parts = profileParts(soul.modules);
  const [chosen, choose] = useState<AxisView>(initialView);
  const [month, select] = useState("");
  const feels = parts.affect && soul.affect_enabled !== false;
  const view = chosen === "mood" && !feels || chosen === "diary" && parts.simple ? "all" : chosen;
  const bar = useRef<HTMLDivElement>(null);
  useGlide("time/" + soul.id, bar, view, "::after");
  const now = new Date(), outside = home?.outside;
  // Browsers begin a few lunar months a day late, so the server has the first word.
  const lunar = [outside?.lunar || lunarDay(now), ...(outside?.today ?? [])].filter(Boolean).join("，");
  return <section className="time" aria-label="时光">
    <header>
      <h2>时光<small>{now.getMonth() + 1}月{now.getDate()}日{lunar && "，" + lunar}</small></h2>
      <div ref={bar} className="time-views" role="group" aria-label="看什么">
        {(Object.keys(views) as AxisView[]).filter(v => v === "mood" ? feels : v !== "diary" || !parts.simple).map(v =>
          <button key={v} type="button" aria-pressed={v === view} onClick={() => choose(v)}>{views[v]}</button>)}
      </div>
    </header>
    {view === "photos" ? <PhotoWall soul={soul} initialMonth={month} onMonth={select} dates={home?.dates}/> : <>
      <div className="time-month">
        <button type="button" aria-label="上个月" disabled={!!month && month <= "1900-01"} onClick={() => select(monthAfter(month || monthOf(now), -1))}><ChevronLeft/></button>
        <input type="month" aria-label="筛选时光月份" value={month} min="1900-01" max={monthOf(now)} onChange={e => {
          if (!e.target.value || e.target.validity.valid) select(e.target.value);
        }}/>
        <button type="button" aria-label="下个月" disabled={!month || month >= monthOf(now)} onClick={() => select(monthAfter(month, 1))}><ChevronRight/></button>
        <button className="text-link" type="button" onClick={() => select(month ? "" : monthOf(now))}>{month ? "全部月份" : "本月"}</button>
      </div>
      <MonthDates month={month} dates={home?.dates}/>
      <Timeline key={view + month} soul={soul} home={home} view={view} month={month}/>
    </>}
  </section>;
}

function Timeline({ soul, home, view, month }: TimeProps & { view: View; month: string }) {
  const { overview } = useApp();
  const [writing, write] = useState(false);
  const [page, keep] = useState<TimePage>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const shown = useRef(PAGE);
  const load = useCallback(async (before = "") => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const cursor = before || monthCursor(month);
      const next = withinMonth(await api.get<TimePage>("/souls/" + soul.id + "/timeline",
        { view, before: cursor, tz: zone(), limit: before ? PAGE : Math.min(60, shown.current) }), month);
      if (mine !== turn.current) return;
      if (next.next && next.next === cursor) throw new Error("无法继续读取，请刷新后重试。");
      shown.current = Math.max(PAGE, (before ? shown.current : 0) + next.items.length);
      keep(old => before && old ? { items: [...old.items, ...next.items], next: next.next } : next);
      setError("");
    } catch (e) {
      if (mine !== turn.current) return;
      if (!before) keep(undefined);
      setError((e as Error).message);
    } finally { if (mine === turn.current) setBusy(false); }
  }, [month, soul.id, view]);
  useEffect(() => {
    const clear = () => { ++turn.current; keep(undefined); write(false); };
    const stop = watchAlbum(() => { keep(undefined); void load(); });
    addEventListener("anima-lock", clear);
    void load();
    return () => { ++turn.current; stop(); removeEventListener("anima-lock", clear); };
  }, [load, overview]);
  const now = new Date();
  const quiet = page && !month && view !== "diary" && page.items.every(i => i.type === "met" && !i.origin);
  return <>
    {error && <><ErrorNote error={error}/><Button variant="outline" disabled={busy} onClick={() => void load(page?.next ?? "")}>重新读取时光</Button></>}
    {view === "diary" && page && <div className="diary-bar">
      <p>{month && !page.items.length ? "这个月还没有日记。" : page.items.length ? home?.life.journal ? "聊过的日子，TA 会自己写一篇。" : "只有你请 TA 写的时候才会写。"
        : home?.life.journal ? "还没有日记。聊过的日子，TA 会在夜里写一篇。" : "还没有日记。可以挑一天请 TA 写，也可以让 TA 每天自己写。"}
        <a className="text-link" href={"#/workbench/" + soul.id + "/life"}>{home?.life.journal ? "调整" : "让 TA 自己写"}</a></p>
      <Button size="sm" variant="outline" onClick={() => write(true)}><PenLine/>请 TA 写一篇</Button>
    </div>}
    {writing && <WriteDiary soul={soul} close={() => write(false)} saved={() => void load()}/>}
    {!page ? !error && <Loading/> : <>
      {groupTime(page.items, now).map(({ span, rows }) => <div key={span}>
        <h3>{span}</h3>
        <ol>{rows.map(row => <Entry key={row.item.key} row={row} view={view} soul={soul} changed={() => void load()}/>)}</ol>
      </div>)}
      {!page.items.length && month && view !== "diary" && !page.next && <p className="empty-line">这个月还没有这类记录，可以切换月份或查看全部月份。</p>}
      {!page.items.length && !month && view === "mood" && <p className="empty-line">还没有读出明显的心情。私聊得多一些，变化会出现在这里。</p>}
      {quiet && <p className="empty-line">你们说的第一句话会出现在这里。</p>}
      {page.next && !error && <Button variant="outline" disabled={busy} onClick={() => void load(page.next!)}>{busy ? "正在读取…" : "再往前看"}</Button>}
    </>}
    {!month && !profileParts(soul.modules).simple && view === "all" && <BookLink id={soul.id}/>}
  </>;
}
