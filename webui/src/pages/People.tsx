import { useCallback, useEffect, useState } from "react";
import { Check, Pencil, Plus, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Loading, Page, useAction } from "../bits";
import { Accounts, type Account } from "../components/Accounts";
import { SoulAvatar } from "../components/SoulAvatar";
import { RawWords } from "../companion/RawWords";
import { WEIGHTS, circleGroups, keptWords, knownFor, type CircleCard, type CirclePerson, type PersonNote, type Weight } from "../lib/circle";
import { among } from "../lib/talk";
import { useApp } from "../store";
import { PairMemory } from "./RelationshipPanel";
import "./people.css";

type Names = { dm: string; group: string; public: string };
type Known = { id: string; name: string; is_owner: boolean; accounts: Account[]; addresses: (Names & { soul_id: string })[] };

const Initial = ({ name }: { name: string }) => <span className="person-mark" aria-hidden="true">{Array.from(name.trim())[0]}</span>;

export default function People({ initialSoul, initialPerson }: { initialSoul?: string; initialPerson?: string }) {
  const { souls, go, overview } = useApp();
  const soul = souls.find(s => s.id === initialSoul) ?? souls[0];
  const [circle, setCircle] = useState<{ soul: string; people: CirclePerson[] }>();
  const [known, setKnown] = useState<Known[]>([]);
  const [query, setQuery] = useState("");
  const [creating, create] = useState<string>();
  const list = useAction(), act = useAction();
  const { run } = list;
  const sid = soul?.id;
  const load = useCallback(async () => {
    if (!sid) return;
    const rows = await run(() => Promise.all([api.get<CirclePerson[]>("/souls/" + sid + "/circle"), api.get<Known[]>("/people")]));
    if (rows) { setCircle({ soul: sid, people: rows[0] }); setKnown(rows[1]); }
  }, [run, sid]);
  useEffect(() => { void load(); }, [load]);
  // The owner has a page of their own.
  useEffect(() => { if (initialPerson && initialPerson === overview.owner_id) go("about"); }, [initialPerson, overview.owner_id, go]);

  const people = circle?.soul === sid ? circle?.people : undefined;
  const person = people?.find(p => p.id === initialPerson) ?? people?.[0];
  const details = known.find(k => k.id === person?.id);
  const select = (pid?: string, soulId = sid) => go("people/" + soulId + (pid ? "/" + pid : ""));
  async function add() {
    const made = await act.run(() => api.post<{ id: string }>("/people", { name: creating?.trim() }));
    if (!made) return;
    create(undefined); await load(); select(made.id);
  }

  if (!soul) return <Page title="认识的人"><p className="empty-line">先有一位伙伴，TA 才能认识别人。</p><Button className="mt-4" onClick={() => go("new-soul")}>新建伙伴</Button></Page>;
  return <Page title="认识的人" desc="除了你，伙伴还认识谁。每个人的事单独记着，只在和那个人私聊时用得上。"
    actions={<Button onClick={() => { act.setError(null); create(""); }}><Plus/>添一个人</Button>}>
    <ErrorNote error={list.error}/>
    {souls.length > 1 && <div className="whose" role="group" aria-label="谁认识的人">{souls.map(s =>
      <button key={s.id} type="button" aria-pressed={s.id === sid} onClick={() => select(person?.id, s.id)}><SoulAvatar id={s.id} name={s.name} size={24}/>{s.name}</button>)}</div>}
    {!people ? !list.error && <Loading/> : !people.length ? <div className="nobody">
      <h2>{soul.name}还只认识你</h2><p>把常一起聊天的朋友加进来，绑定 TA 们的 QQ 或微信，{soul.name}就能分清谁是谁。</p>
      <Button variant="outline" onClick={() => create("")}><Plus/>添一个人</Button></div>
    : <div className="circle">
      <nav className="circle-list" aria-label={soul.name + "认识的人"}>
        {people.length > 6 && <label className="circle-find"><Search/><Input value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索人物" placeholder="名字或记着的事"/></label>}
        {circleGroups(people, query).map(g => <section key={g.key}><h3>{g.label}</h3>{g.people.map(p =>
          <button key={p.id} type="button" aria-current={p.id === person?.id ? "true" : undefined} onClick={() => select(p.id)}>
            <Initial name={p.name}/><span><strong>{p.name}</strong><small>{p.intro || p.latest || knownFor(p)}</small></span></button>)}</section>)}
        {!circleGroups(people, query).length && <p className="empty-line">没有找到这个人</p>}
      </nav>
      {person && <Person key={person.id + sid} soul={soul} person={person} details={details} changed={load}/>}
    </div>}
    <Dialog open={creating !== undefined} onOpenChange={o => { if (!o && !act.busy) create(undefined); }}>
      <DialogContent>
        <DialogTitle>添一个人</DialogTitle>
        <DialogDescription>写一个你自己认得的名字。所有伙伴都能看到这个名字，记着的事各归各的。</DialogDescription>
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void add(); }}>
          <Input required autoFocus maxLength={80} aria-label="名字" placeholder="例如，小林" value={creating ?? ""} onChange={e => create(e.target.value)}/>
          <ErrorNote error={act.error}/>
          <Button className="justify-self-end" disabled={act.busy || !creating?.trim()}>添进来</Button>
        </form>
      </DialogContent>
    </Dialog>
  </Page>;
}

function Person({ soul, person, details, changed }: { soul: SoulProfile; person: CirclePerson; details?: Known; changed: () => Promise<void> }) {
  const act = useAction();
  const { run } = act;
  const path = "/souls/" + soul.id + "/circle/" + person.id;
  const [card, setCard] = useState<CircleCard>();
  const [draft, write] = useState("");
  const [intro, introduce] = useState<string>();
  const [name, rename] = useState<string>();
  const [clearing, clear] = useState(false);
  const [working, work] = useState(false);
  const [how, treat] = useState<string>();
  useEffect(() => { void run(() => api.get<CircleCard>(path)).then(c => { if (c) setCard(c); }); }, [run, path]);
  if (!card) return act.error ? <ErrorNote error={act.error}/> : <Loading/>;
  const model = card.model;

  const take = async (work: () => Promise<CircleCard>) => {
    const next = await run(work);
    if (next) { setCard(next); void changed(); }
    return next;
  };
  const save = (change: { weight?: Weight | null; intro?: string; how?: string; listen?: boolean }) => take(() => api.put<CircleCard>(path, {
    revision: card.revision, weight: card.chosen ? card.weight : null, intro: card.intro, how: card.how, listen: card.listen && !card.stale, model: model?.key ?? "", ...change }));
  async function listen() {
    work(true);
    const next = await take(() => api.post<CircleCard>(path + "/listen", { model: model?.key }));
    work(false);
    if (next) toast(keptWords(next.kept ?? 0));
  }
  async function saveName() {
    if (!name?.trim() || !await run(() => api.patch("/people/" + person.id, { name: name.trim() }).then(() => true))) return;
    rename(undefined); await changed();
  }

  return <article className="person">
    <header>
      <Initial name={person.name}/>
      <div>
        {name === undefined ? <h2>{person.name}<button type="button" className="quiet-icon" aria-label="改名字" title="改名字" onClick={() => rename(person.name)}><Pencil/></button></h2>
          : <form className="inline-form" onSubmit={e => { e.preventDefault(); void saveName(); }}>
            <Input autoFocus required maxLength={80} aria-label="名字" value={name} onChange={e => rename(e.target.value)}/>
            <Button size="sm" disabled={act.busy}>保存</Button><Button size="sm" type="button" variant="ghost" onClick={() => rename(undefined)}>取消</Button></form>}
        <p>{knownFor(card)}</p>
      </div>
    </header>
    <ErrorNote error={act.error}/>

    <div className="weights" role="group" aria-label={person.name + "的分量"}>{WEIGHTS.map(w =>
      <button key={w.key} type="button" aria-pressed={card.weight === w.key} disabled={act.busy} onClick={() => void save({ weight: w.key })}>
        <strong>{w.label}</strong><small>{w.line}</small></button>)}</div>
    <p className="weight-note">{card.chosen ? <>这是你定的。<button type="button" className="text-link" disabled={act.busy} onClick={() => void save({ weight: null })}>改回自动</button></>
      : "按聊过的天数自动算。「重要的人」只由你来定。"}</p>

    <form className="person-intro" onSubmit={e => { e.preventDefault(); if (how !== undefined) void save({ how: how.trim() }).then(ok => { if (ok) treat(undefined); }); }}>
      <label htmlFor="person-how">怎么和 TA 相处<small>自己写一句，会代替上面选的那种方式。只在和{person.name}私聊时用。</small></label>
      <div className="inline-form"><Input id="person-how" maxLength={80} value={how ?? card.how} placeholder="例如，别提考研，多聊猫" onChange={e => treat(e.target.value)}/>
        {how !== undefined && how.trim() !== card.how && <Button disabled={act.busy}><Check/>保存</Button>}</div>
    </form>

    <form className="person-intro" onSubmit={e => { e.preventDefault(); if (intro !== undefined) void save({ intro: intro.trim() }).then(ok => { if (ok) introduce(undefined); }); }}>
      <label htmlFor="person-intro">和你说起时<small>你和{soul.name}聊到这个人，{soul.name}只知道这一句，不会转述对方私下说过的话。</small></label>
      <div className="inline-form"><Input id="person-intro" maxLength={60} value={intro ?? card.intro} placeholder="例如，我的大学同学" onChange={e => introduce(e.target.value)}/>
        {intro !== undefined && intro.trim() !== card.intro && <Button disabled={act.busy}><Check/>保存</Button>}</div>
    </form>

    <Block title={soul.name + "记得的事"} action={card.notes.length > 0 && <small className="count">{card.notes.length} 件</small>}
      hint={"只在和" + person.name + "私聊时用。不会带进群里，也不会告诉别人。"}>
      {card.notes.length > 0 && <ul className="person-notes">{card.notes.map(n => <Note key={n.id} note={n} busy={act.busy}
        edit={text => take(() => api.patch<CircleCard>(path + "/notes/" + n.id, { text }))} forget={() => void take(() => api.del<CircleCard>(path + "/notes/" + n.id))}/>)}</ul>}
      <form className="inline-form" onSubmit={e => { e.preventDefault(); void take(() => api.post<CircleCard>(path + "/notes", { text: draft.trim() })).then(ok => { if (ok) write(""); }); }}>
        <Input aria-label={"写一件关于" + person.name + "的事"} maxLength={200} value={draft} onChange={e => write(e.target.value)} placeholder={"写一件关于" + person.name + "的事"}/>
        <Button variant="outline" disabled={act.busy || !draft.trim()}><Plus/>记下</Button>
      </form>
      <div className="listening">
        <label className="switch-line"><span>让{soul.name}自己记<small>{model ? "攒够几句新的私聊后，请" + among(model.provider_name) + "的" + among(model.model) + "挑出值得记的。每天最多 3 次。" : "需要先设置一个对话模型。"}</small></span>
          <Switch aria-label={"让" + soul.name + "自己记"} checked={card.listen && !card.stale} disabled={act.busy || !model} onCheckedChange={on => void save({ listen: on })}/></label>
        {card.stale && <p className="weight-note">模型换过了，需要重新打开一次。</p>}
        {card.unread > 0 && model && <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void listen()}><Sparkles/>{working ? "正在想…" : "现在整理 " + card.unread + " 句新的私聊"}</Button>}
      </div>
    </Block>

    {details && <div className="person-more">
      <Accounts person={person.id} name={person.name} accounts={details.accounts} changed={changed}/>
      <Addresses person={details} soul={soul} changed={changed}/>
    </div>}
    <details className="more"><summary>{soul.name}对{person.name}的印象和心情</summary>
      <PairMemory person={person.name} soul={soul.name} path={"/people/" + person.id + "/relationships/" + soul.id}/></details>
    {card.notes.length > 0 && <footer>{clearing ? <><p>忘掉这 {card.notes.length} 件事？不能恢复。聊天原话还在「聊天记录」里。</p>
      <Button size="sm" variant="ghost" onClick={() => clear(false)}>先留着</Button>
      <Button size="sm" variant="destructive" disabled={act.busy} onClick={() => void take(() => api.del<CircleCard>(path + "/notes")).then(() => clear(false))}>全部忘掉</Button></>
      : <button type="button" className="text-link" onClick={() => clear(true)}>让{soul.name}忘掉{person.name}的事</button>}</footer>}
  </article>;
}

function Note({ note, busy, edit, forget }: { note: PersonNote; busy: boolean; edit: (text: string) => Promise<unknown>; forget: () => void }) {
  const [text, write] = useState<string>();
  const [source, show] = useState(false);
  if (text !== undefined) return <li><form className="inline-form" onSubmit={e => { e.preventDefault(); void edit(text.trim()).then(ok => { if (ok) write(undefined); }); }}>
    <Input autoFocus aria-label="修改这件事" maxLength={200} value={text} onChange={e => write(e.target.value)} onKeyDown={e => { if (e.key === "Escape") write(undefined); }}/>
    <Button size="sm" disabled={busy || !text.trim()}>保存</Button><Button size="sm" type="button" variant="ghost" onClick={() => write(undefined)}>取消</Button></form></li>;
  return <li><div><p>{note.text}</p>
    <span>{note.source ? <button type="button" aria-expanded={source} onClick={() => show(!source)}>{source ? "收起原话" : "从私聊里记下，看原话"}</button> : "你写的"}</span></div>
    <button type="button" className="quiet-icon" aria-label="修改" title="修改" onClick={() => write(note.text)}><Pencil/></button>
    <button type="button" className="quiet-icon" aria-label={"遗忘「" + note.text + "」"} title="遗忘" disabled={busy} onClick={forget}><X/></button>
    {source && note.source && <RawWords origin={note.source}/>}</li>;
}

const SCENES = [["dm", "私聊"], ["group", "群聊"], ["public", "公开场合"]] as const;

function Addresses({ person, soul, changed }: { person: Known; soul: SoulProfile; changed: () => Promise<void> }) {
  const saved = person.addresses.find(a => a.soul_id === soul.id);
  const start = { dm: saved?.dm ?? "", group: saved?.group ?? "", public: saved?.public ?? "" };
  const [names, setNames] = useState<Names>(start);
  const act = useAction();
  const dirty = SCENES.some(([key]) => names[key] !== start[key]);
  async function save() {
    const next = await act.run(() => api.put<Names>("/people/" + person.id + "/addresses/" + soul.id, names));
    if (next) { setNames(next); await changed(); toast("以后就这样叫" + person.name); }
  }
  return <Block title="怎么称呼">
    <form className="address-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      {SCENES.map(([key, label]) => <label key={key}><span>{label}</span><Input maxLength={40} value={names[key]} placeholder="不指定" onChange={e => setNames({ ...names, [key]: e.target.value })}/></label>)}
      {dirty && <Button className="justify-self-end" size="sm" disabled={act.busy}><Check/>保存称呼</Button>}
    </form>
    <ErrorNote error={act.error}/>
  </Block>;
}
