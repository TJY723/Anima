import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PencilLine, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { changeOf, draftOf, growthReady, nowOf, sinceWords, type Bond, type Change, type Draft, type Reading } from "../lib/bond";
import { asYou } from "../lib/personal";
import { dayWords } from "../lib/time";
import { useApp } from "../store";
import { GrowthPanel } from "./Growth";
import "./bond.css";

// An earlier companion's reading must never appear during a switch or after a lock.
export function useBond(id: string) {
  const { overview } = useApp();
  const [state, keep] = useState<{ id: string; value?: Reading; problem?: string }>();
  const turn = useRef(0);
  const setBond = useCallback((value: Reading) => { ++turn.current; keep({ id, value }); }, [id]);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const value = await api.get<Reading>("/souls/" + id + "/bond");
      if (mine === turn.current) keep({ id, value });
    } catch (e) {
      if (mine === turn.current) keep({ id, problem: (e as Error).message });
    }
  }, [id]);
  useEffect(() => {
    void load();
    const resume = () => { if (!document.hidden) void load(); };
    const clear = () => { ++turn.current; keep(undefined); };
    window.addEventListener("focus", resume);
    window.addEventListener("anima-lock", clear);
    return () => {
      ++turn.current;
      window.removeEventListener("focus", resume);
      window.removeEventListener("anima-lock", clear);
    };
  }, [load, overview]);
  const current = state?.id === id ? state : undefined;
  return { bond: current?.value, problem: current?.problem, setBond, load };
}

export function BondPath({ bond }: { bond: Bond }) {
  return <ol className="bond-path" aria-label="你们走过的阶段">
    {bond.stages.map(s => <li key={s.stage} data-state={s.stage < bond.stage ? "past" : s.stage === bond.stage ? "here" : "next"}
      aria-current={s.stage === bond.stage ? "step" : undefined} title={s.at ? dayWords(s.at) + "，" + s.how : s.how}><span>{s.name}</span></li>)}
  </ol>;
}

/* Where the two of you are, why, and how TA sees you. In words, because a number would turn it into a game. */
export function BondCard({ soul, journal }: { soul: SoulProfile; journal: (moment?: string) => void }) {
  const { bond, problem, setBond, load } = useBond(soul.id);
  const [editing, edit] = useState(false);
  const act = useAction();
  if (problem) return <section className="bond-note" aria-label="你们现在"><ErrorNote error={problem}/>
    <Button variant="outline" size="sm" onClick={() => void load()}>重新加载相处记录</Button></section>;
  if (!bond) return <section className="bond" aria-hidden="true"/>;
  if (!bond.enabled) return null;
  const here = nowOf(bond), why = bond.why[0];
  const say = () => void act.run(() => api.post<Reading>("/souls/" + soul.id + "/bond/view", {})).then(next => { if (next) setBond(next); });
  return <section className="bond" aria-label="你们现在">
    <header><h2>你们现在</h2>
      <button type="button" className="text-link" onClick={() => { void load(); edit(true); }}><PencilLine/>改一改</button></header>
    <div className="bond-here">
      <p className="bond-name"><strong>{here.name}</strong><small>{sinceWords(bond, here.at ? dayWords(here.at) : "")}</small></p>
      <BondPath bond={bond}/>
      <p className="bond-how">{here.how}</p>
      {bond.open ? <p className="bond-note">{bond.open}</p>
        : why ? <p className="bond-note">{dayWords(why.at)}，{why.text}。<button type="button" className="text-link" title={"你说：" + why.said} onClick={() => journal(why.id)}>是哪句话</button></p>
        : bond.stage === 1 && !bond.chosen ? <p className="bond-note">本来就很熟？<button type="button" className="text-link" onClick={() => edit(true)}>直接选一个合适的阶段</button></p> : null}
      {bond.paused && <p className="bond-note">你暂停了 TA 从聊天里学习，阶段也停在这里。</p>}
    </div>
    <div className="bond-view">
      <h3>TA 怎么看你</h3>
      {bond.view ? <blockquote>{bond.view.text}</blockquote> : <p className="empty-line">{bond.paused || bond.growth_locked ? "等到继续学习，TA 会根据你们的私聊写一句。" : !bond.days ? "先聊几天，TA 会用自己的话写一句。"
        : bond.can_write ? "还没有写过。平时聊过两天后，TA 会自己写一句。" : "接上对话模型后，TA 会用自己的话写一句。"}</p>}
      {bond.view?.from && <p className="bond-from">想到的是{bond.view.from.event_id ? <>你说过的「<a className="text-link" href={"#/timeline/" + bond.view.from.session_id + "/" + bond.view.from.event_id}>{bond.view.from.text}</a>」</>
        : <>「{asYou(bond.view.from.text)}」</>}</p>}
      <p className="bond-note">
        {bond.view && <span>{bond.view.by === "owner" ? "你写的" : dayWords(bond.view.at) + "写的"}</span>}
        {bond.can_write && bond.days > 0 && <button type="button" className="text-link" disabled={act.busy} onClick={say}>{act.busy ? "正在写…" : bond.view ? "让 TA 重写" : "让 TA 现在写"}</button>}
        {bond.view && <button type="button" className="text-link" onClick={() => edit(true)}>不太对，我来改</button>}
      </p>
      <ErrorNote error={act.error}/>
    </div>
    {growthReady(bond) && <GrowthPanel key={soul.id} id={soul.id} bond={bond} saved={setBond} refresh={load}/>}
    {editing && <BondEditor key={soul.id + ":" + bond.revision} soul={soul} bond={bond} saved={setBond} reload={load} close={() => edit(false)}/>}
  </section>;
}

function BondEditor({ soul, bond, saved, reload, close }: {
  soul: SoulProfile; bond: Bond; saved: (next: Reading) => void; reload: () => Promise<void>; close: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(bond));
  const act = useAction();
  const change = changeOf(bond, draft);
  const word = (i: number, patch: Partial<Draft["words"][number]>) => setDraft({ ...draft, words: draft.words.map((w, n) => n === i ? { ...w, ...patch } : w) });
  async function save(body: Change, done: string) {
    const next = await act.run(async () => {
      try { return await api.patch<Reading>("/souls/" + soul.id + "/bond", body); }
      catch (e) { if (e instanceof ApiError && e.status === 409) await reload(); throw e; }
    });
    if (next) { saved(next); toast(done); close(); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !act.busy) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-2xl">
      <DialogTitle>你们现在</DialogTitle>
      <DialogDescription>TA 在每个应用里都会照这里的写法对你。阶段只看真的聊过的日子和让你们变近的事，忙起来不聊、拌了嘴，都不会倒退。</DialogDescription>
      <form className="bond-form" onSubmit={e => { e.preventDefault(); if (change) void save(change, "记住了，从现在起按这个来"); else close(); }}>
        <fieldset disabled={act.busy}>
          <legend className="sr-only">选择阶段</legend>
          {bond.stages.map((s, i) => {
            const on = draft.stage === s.stage, w = draft.words[i];
            const own = (w.name.trim() || s.usual.name) !== s.usual.name || (w.how.trim() || s.usual.how) !== s.usual.how;
            return <div key={s.stage} className="bond-choice" data-on={on || undefined}>
              <label><input type="radio" name="bond-stage" checked={on} onChange={() => setDraft({ ...draft, stage: s.stage })}/>
                <strong className={on ? "sr-only" : undefined}>{w.name || s.usual.name}</strong>{!on && <span>{w.how || s.usual.how}</span>}{s.stage === bond.stage && <small>现在</small>}</label>
              {on && <div>
                <Input aria-label="这个阶段叫什么" maxLength={12} value={w.name} placeholder={s.usual.name} onChange={e => word(i, { name: e.target.value })}/>
                <Textarea aria-label="TA 会怎么对你" rows={2} maxLength={140} value={w.how} placeholder={s.usual.how} onChange={e => word(i, { how: e.target.value })}/>
                {own && <button type="button" className="text-link" onClick={() => word(i, s.usual)}><RotateCcw/>用回原来的写法</button>}
              </div>}
            </div>;
          })}
        </fieldset>
        <label className="switch-line"><span>停在这个阶段<small>不打开的话，会从你选的地方继续往前走</small></span>
          <Switch checked={draft.held} onCheckedChange={held => setDraft({ ...draft, held })}/></label>
        <label className="field">TA 怎么看你
          <Textarea className="bond-words" rows={2} maxLength={120} value={draft.view} placeholder="留空就不显示，TA 也不会自己再写" onChange={e => setDraft({ ...draft, view: e.target.value })}/>
        </label>
        <ErrorNote error={act.error}/>
        <footer>
          {bond.chosen && <Button type="button" variant="ghost" disabled={act.busy} onClick={() => void save({ revision: bond.revision, stage: null }, "交给日子决定了")}>交给日子决定</Button>}
          <Button type="button" variant="ghost" disabled={act.busy} onClick={close}>取消</Button>
          <Button disabled={act.busy || !change}>保存</Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}
