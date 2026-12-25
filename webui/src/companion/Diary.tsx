import { ask } from "@/components/Ask";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, PenLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, type SoulProfile } from "../api";
import { ErrorNote, Loading, useAction } from "../bits";
import { fmtTime } from "../labels";
import { monthName, type Entry, type Life, type Shelf } from "../lib/life";
import { stampOf, zone, type TimeItem } from "../lib/time";
import { useApp } from "../store";
import "./life.css";

type Page = Extract<TimeItem, { type: "diary" }>;

/* The lines a page rests on. A look back at a month rests on that month's pages. */
function Grounds({ entry }: { entry: Entry }) {
  const { go } = useApp();
  return <ul className="grounds">{entry.grounds.map(g => <li key={g.id}>
    {g.session_id ? <button type="button" onClick={() => go("timeline/" + g.session_id + "/" + g.id)}>
      <small>{g.mine ? "你" : "TA"} {g.at && fmtTime(g.at).slice(-5)}</small><span>{g.text}</span><ArrowUpRight aria-hidden="true"/></button>
      : <p><small>{g.day && stampOf(g.day)}</small><span>{g.text || "没有题目的一篇"}</span></p>}
  </li>)}</ul>;
}

export function DiaryEntry({ soul, item, whole, changed }: { soul: SoulProfile; item: Page; whole: boolean; changed: () => void }) {
  const act = useAction();
  const path = "/souls/" + soul.id + "/journal/" + item.id;
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState<Entry>();
  const [draft, edit] = useState<{ title: string; body: string }>();
  const paragraphs = item.text.split("\n\n");
  const short = !whole && !open && item.text.length > 120;
  const review = item.kind === "review";
  async function grounds() {
    if (entry) return setEntry(undefined);
    setEntry(await act.run(() => api.get<Entry>(path)));
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || !await act.run(() => api.patch(path, { title: draft.title.trim(), body: draft.body.trim() }))) return;
    edit(undefined); changed(); toast("改好了");
  }
  async function again() {
    if (!await ask({ title: "重写这一篇？", note: "现在这篇会被覆盖" + (item.edited ? "，包括你改过的地方。" : "。"), yes: "重写" })) return;
    const done = await act.run(async () => {
      const { model } = await api.get<Life>("/souls/" + soul.id + "/life");
      if (!model) throw Error("请先设置一个对话模型");
      return api.post<Entry>("/souls/" + soul.id + "/journal?tz=" + zone(), { kind: item.kind, day: review ? item.month + "-01" : item.at, model: model.key });
    });
    if (done) { changed(); toast("重新写好了"); }
  }
  async function remove() {
    if (!await ask({ title: review ? "删掉这篇回顾？" : "删掉这篇日记？", note: (review ? "" : "写进它的月度回顾也会一起收起。") + "聊天原话不受影响。", yes: "删掉", danger: true })) return;
    if (await act.run(() => api.del(path))) { changed(); toast("已删掉"); }
  }
  if (draft) return <form className="diary-edit" onSubmit={e => void save(e)}>
    <Input aria-label="题目" required maxLength={40} value={draft.title} onChange={e => edit({ ...draft, title: e.target.value })}/>
    <textarea aria-label="正文" required maxLength={4000} rows={Math.min(16, 4 + Math.ceil(draft.body.length / 34))} value={draft.body}
      onChange={e => edit({ ...draft, body: e.target.value })}/>
    <footer><Button type="button" size="sm" variant="ghost" onClick={() => edit(undefined)}>取消</Button><Button size="sm" disabled={act.busy}>保存</Button></footer>
    <ErrorNote error={act.error}/>
  </form>;
  return <div className="diary" data-kind={item.kind}>
    <h4>{item.title || (review ? monthName(item.month + "-01") + "回顾" : "这一天")}</h4>
    <div className="diary-body">{short ? <p>{item.text.replace(/\n+/g, "").slice(0, 96)}…</p> : paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
    <p className="time-from">
      <span>{review ? "TA 写的 " + monthName(item.month + "-01") + "回顾" : "TA 的日记"}</span>
      {item.edited && <span>你改过</span>}
      {!whole && item.text.length > 120 && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起" : "读完"}</button>}
      <button type="button" aria-expanded={!!entry} disabled={act.busy} onClick={() => void grounds()}>{entry ? "收起依据" : "看依据"}</button>
      {(whole || open) && <>
        <button type="button" disabled={act.busy} onClick={() => edit({ title: item.title, body: item.text })}>修改</button>
        <button type="button" disabled={act.busy} onClick={() => void again()}>{act.busy ? "正在写…" : "重写"}</button>
        <button type="button" disabled={act.busy} onClick={() => void remove()}>删掉</button></>}
    </p>
    {entry && <Grounds entry={entry}/>}
    <ErrorNote error={act.error}/>
  </div>;
}

/* Choose a day you talked, see what will be sent to whom, and only then ask for a page. */
export function WriteDiary({ soul, close, saved }: { soul: SoulProfile; close: () => void; saved: () => void }) {
  const [shelf, setShelf] = useState<Shelf>();
  const [life, setLife] = useState<Life>();
  const [picked, pick] = useState<{ kind: "day" | "review"; day: string; said: number }>();
  const read = useAction(), act = useAction();
  const { run } = read;
  useEffect(() => {
    let active = true;
    void run(() => Promise.all([api.get<Shelf>("/souls/" + soul.id + "/journal", { tz: zone() }), api.get<Life>("/souls/" + soul.id + "/life")]))
      .then(found => {
        if (!active || !found) return;
        const [next, own] = found, first = next.days.find(d => !d.written);
        setShelf(next); setLife(own);
        if (first) pick({ kind: "day", ...first });
      });
    return () => { active = false; };
  }, [run, soul.id]);
  const model = life?.model;
  async function write() {
    if (!picked || !model) return;
    const done = await act.run(() => api.post<Entry>("/souls/" + soul.id + "/journal?tz=" + zone(), { kind: picked.kind, day: picked.day, model: model.key }));
    if (done) { toast("写好了：" + (done.title || "新的一篇")); saved(); close(); }
  }
  const option = (kind: "day" | "review", d: Shelf["days"][number]) =>
    <li key={kind + d.day}><button type="button" disabled={act.busy} aria-pressed={picked?.kind === kind && picked.day === d.day} onClick={() => pick({ kind, ...d })}>
      <span>{kind === "review" ? "回看 " + monthName(d.day) : stampOf(d.day)}</span>
      <small>{kind === "review" ? d.said + " 篇日记" : "你说了 " + d.said + " 句"}{d.written && "，已写过"}</small></button></li>;
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-lg">
      <DialogTitle>请{soul.name}写一篇</DialogTitle>
      <DialogDescription>日记只写你们真的说过的话，写好后可以改，也可以删。</DialogDescription>
      {!shelf || !life ? read.error ? <ErrorNote error={read.error}/> : <Loading/> : <>
        {shelf.days.length ? <ul className="diary-days scroll-thin">{shelf.months.map(d => option("review", d))}{shelf.days.map(d => option("day", d))}</ul>
          : <p className="empty-line">还没有可以写的日子。私聊过几句之后，那一天会出现在这里。</p>}
        {shelf.days.length > 0 && (model ? picked && <p className="part-hint">会把{picked.kind === "review" ? "这个月的 " + picked.said + " 篇日记" : "这一天的对话"}和 TA 的设定发给 {model.provider_name} 的 {model.model}，调用一次。</p>
          : <p className="part-hint">写日记需要对话模型。<a className="text-link" href="#/settings">去设置</a></p>)}
        <ErrorNote error={act.error}/>
        <footer className="diary-foot"><Button variant="ghost" disabled={act.busy} onClick={close}>取消</Button>
          <Button disabled={act.busy || !picked || !model} onClick={() => void write()}><PenLine/>{act.busy ? "正在写…" : "写这一篇"}</Button></footer>
      </>}
    </DialogContent>
  </Dialog>;
}
