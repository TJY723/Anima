import { ask } from "@/components/Ask";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronRight, Feather, MessagesSquare, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { Block, ErrorNote, Loading, Page, useAction } from "../bits";
import { SoulAvatar, useLook } from "../components/SoulAvatar";
import { fmtRel, fmtTime } from "../labels";
import { PLANET, residents, sceneTitle, stand, type OwnWorld, type Scene, type World, type WorldSettings } from "../lib/world";
import { useApp } from "../store";
import "./world.css";

const RHYTHM = [[1, "一天一次"], [3, "一天三次"], [6, "一天六次"]] as const;
const AWAY = [[15, "15 分钟"], [30, "半小时"], [120, "两小时"]] as const;

function Stage({ world, chosen, pick }: { world: World; chosen?: string; pick: (id: string) => void }) {
  const people = residents(world);
  const look = useLook();
  const last = world.live?.talk.at(-1);
  const names = world.live?.cast.map(c => c.name).join("、");
  const where = people.findIndex(p => p.id === last?.soul_id);
  const spot = where < 0 ? { x: 50, y: 40 } : stand(where, people.length);
  return <section className="planet" data-live={!!world.live || undefined} aria-label="伙伴们的小世界">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <ellipse cx={PLANET.cx} cy={PLANET.top + PLANET.ry} rx={PLANET.rx + 7} ry={PLANET.ry + 11}/>
      <ellipse cx={PLANET.cx} cy={PLANET.top + PLANET.ry} rx={PLANET.rx} ry={PLANET.ry}/>
    </svg>
    <div className="planet-stars" aria-hidden="true"/>
    {last && <blockquote key={last.seq} className="planet-bubble" data-tone={look(people[where]?.name ?? "", people[where]?.id).tone}
      style={{ "--x": spot.x, "--y": spot.y } as CSSProperties}><p>{last.text}</p></blockquote>}
    {people.map((p, i) => {
      const at = stand(i, people.length);
      const here = world.live?.cast.some(c => c.id === p.id);
      return <button key={p.id} className="planet-soul" data-tone={look(p.name, p.id).tone} aria-pressed={chosen === p.id}
        data-away={(world.live ? !here : !p.home) || undefined} data-speaking={last?.soul_id === p.id || undefined}
        style={{ left: at.x + "%", top: at.y + "%", "--i": i } as CSSProperties}
        aria-label={"看看" + p.name + "记得什么"} onClick={() => pick(p.id)}>
        <SoulAvatar id={p.id} name={p.name} size={46}/><span>{p.name}</span>
      </button>;
    })}
    <p className="planet-state" role="status">{world.live
      ? world.live.talk.length ? names + "正在聊" + (world.live.topic ? "「" + world.live.topic + "」" : "") : names + "坐到了一起"
      : world.scenes[0] ? "上次聊天 · " + fmtRel(world.scenes[0].started_at) : "这里还很安静"}</p>
  </section>;
}

function Talk({ id, onDelete }: { id: string; onDelete: () => void }) {
  const [scene, setScene] = useState<Scene>();
  const look = useLook();
  const act = useAction();
  const { run } = act;
  useEffect(() => { void run(() => api.get<Scene>("/world/scenes/" + id)).then(setScene); }, [id, run]);
  if (!scene) return act.error ? <ErrorNote error={act.error}/> : <Loading/>;
  const name = (soul: string) => scene.cast.find(c => c.id === soul)?.name ?? "";
  const erase = async () => {
    if (!await ask({ title: "删除这次聊天？", note: "他们各自从中记住的事也会一起忘掉，无法恢复。", yes: "删除", danger: true })) return;
    if (await act.run(() => api.del("/world/scenes/" + id))) onDelete();
  };
  return <div className="talk">
    <ol>{scene.talk.map(line => <li key={line.seq} data-tone={look(name(line.soul_id), line.soul_id).tone}
      data-side={scene.cast.findIndex(c => c.id === line.soul_id) % 2 ? "right" : "left"}>
      <SoulAvatar id={line.soul_id} name={name(line.soul_id)} size={28}/><div><small>{name(line.soul_id)}</small><p>{line.text}</p></div>
    </li>)}</ol>
    {scene.memories.length > 0 ? <dl>{scene.memories.map(m =>
      <div key={m.id}><dt>{name(m.soul_id)}记住了</dt><dd>{m.text}</dd></div>)}</dl>
      : <p className="empty-line">聊到一半停下了，没有留下记忆。</p>}
    <footer><small>{fmtTime(scene.started_at)} · {scene.origin === "auto" ? "他们自己聊起来的" : "你让他们聊的"} · {scene.model}</small>
      <button className="text-link" disabled={act.busy} onClick={() => void erase()}><Trash2/>删除</button></footer>
    <ErrorNote error={act.error}/>
  </div>;
}

function Scenes({ world, reload }: { world: World; reload: () => Promise<void> }) {
  const [open, setOpen] = useState("");
  const [older, setOlder] = useState<{ rows: World["scenes"]; more: boolean }>({ rows: [], more: false });
  const act = useAction();
  const seen = new Set(world.scenes.map(s => s.id));
  const rows = [...world.scenes, ...older.rows.filter(s => !seen.has(s.id))];
  const more = older.rows.length ? older.more : world.more;
  const load = async () => {
    const next = await act.run(() => api.get<World>("/world", { offset: rows.length }));
    if (next) setOlder(o => ({ rows: [...o.rows, ...next.scenes], more: next.more }));
  };
  return <Block title="聊过的事">
    {rows.length ? <ul className="scenes">{rows.map(s => <li key={s.id}>
      <button aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? "" : s.id)}>
        <span className="scene-cast">{s.cast.map(c => <SoulAvatar key={c.id} id={c.id} name={c.name} size={28}/>)}</span>
        <span className="scene-line"><strong>{sceneTitle(s)}</strong><small>{s.cast.map(c => c.name).join("、")}{s.preview && " · " + s.preview}</small></span>
        <time dateTime={s.started_at} title={fmtTime(s.started_at)}>{fmtRel(s.started_at)}</time><ChevronDown/>
      </button>
      {open === s.id && <Talk id={s.id} onDelete={() => {
        setOlder(o => ({ ...o, rows: o.rows.filter(x => x.id !== s.id) })); setOpen(""); void reload();
      }}/>}
    </li>)}</ul> : <p className="empty-line">{world.live ? "他们正在第一次聊天，聊完会留在这里。" : "他们还没有聊过天。点上面的「让他们聊聊」，看看会发生什么。"}</p>}
    {more && <Button variant="outline" size="sm" disabled={act.busy} onClick={() => void load()}>更早的聊天</Button>}
    <ErrorNote error={act.error}/>
  </Block>;
}

/* One companion's side of it: what it kept, and how it sees the others. */
function Inside({ id, revision, close }: { id: string; revision: string; close: () => void }) {
  const [own, setOwn] = useState<OwnWorld>();
  const look = useLook();
  const act = useAction();
  const { run } = act;
  const load = useCallback((offset: number) => run(() => api.get<OwnWorld>("/world/souls/" + id, { offset })), [id, run]);
  useEffect(() => { void load(0).then(first => { if (first) setOwn(first); }); }, [load, revision]);
  if (!own) return act.error ? <ErrorNote error={act.error}/> : <Loading/>;
  const more = async () => {
    const next = await load(own.items.length);
    if (next) setOwn({ ...next, items: [...own.items, ...next.items] });
  };
  const forget = async (memory: string) => {
    if (!await ask({ title: "让" + own.name + "忘掉这件事？", note: "对话原文会保留。", yes: "忘掉", danger: true })) return;
    if (await act.run(() => api.del("/world/memories/" + memory))) setOwn({ ...own, items: own.items.filter(m => m.id !== memory) });
  };
  return <Block title={<><SoulAvatar id={own.id} name={own.name} size={26}/>{own.name}心里的小世界</>}
    action={<button className="quiet-icon" aria-label="回到聊过的事" title="回到聊过的事" onClick={close}><X/></button>}>
    {own.views.length > 0 && <dl className="world-views">{own.views.map(v => <div key={v.id} data-tone={look(v.name, v.id).tone}>
      <dt><SoulAvatar id={v.id} name={v.name} size={24}/>{v.name}</dt><dd>{v.text}</dd></div>)}</dl>}
    {own.items.length ? <ul className="lines">{own.items.map(m => <li key={m.id}>
      <span>{m.text}<small>{fmtRel(m.at)} · 和{m.with.join("、")}{m.title && " · " + m.title}</small></span>
      <button className="quiet-icon" aria-label="忘掉这件事" title="忘掉这件事" disabled={act.busy} onClick={() => void forget(m.id)}><Trash2/></button>
    </li>)}</ul> : <p className="empty-line">{own.name}还没有小世界里的记忆。</p>}
    {own.more && <Button variant="outline" size="sm" disabled={act.busy} onClick={() => void more()}>更早的记忆</Button>}
    <p className="part-hint world-hint">私聊时问{own.name}「你最近在忙什么」，TA 会从这里想起来。</p>
    <ErrorNote error={act.error}/>
  </Block>;
}

function Habits({ world, save, busy, error }: {
  world: World; save: (s: WorldSettings) => void; busy: boolean; error: string | null;
}) {
  const { go } = useApp();
  const { settings: s, people, model } = world;
  const all = people.map(p => p.id);
  // Before the first choice everybody is suggested, but nothing runs until the switch is on.
  const members = s.members.length ? s.members : all;
  const change = (next: Partial<WorldSettings>) => save({ ...s, members, ...next });
  return <Block title="他们的日常" className="tinted">
    <label className="switch-line"><span>我不在时自己聊天<small>{!model ? "需要先设置一个对话模型"
      : s.enabled ? "今天聊了 " + world.today + " 次，最多 " + s.daily + " 次" : "你一阵子没说话时，他们会自己聊起来"}</small></span>
      <Switch aria-label="我不在时自己聊天" checked={s.enabled} disabled={busy || (!s.enabled && (!model || people.length < 2))}
        onCheckedChange={enabled => change({ enabled })}/></label>
    {!model && <button className="text-link" onClick={() => go("settings")}>设置模型<ChevronRight/></button>}
    <div className="habit"><h3>谁住在这里</h3><div className="chips">{people.map(p => {
      const on = members.includes(p.id);
      return <button key={p.id} aria-pressed={on} disabled={busy || (on && members.length < 3 && s.enabled)}
        onClick={() => change({ members: on ? members.filter(m => m !== p.id) : [...members, p.id] })}>{p.name}</button>;
    })}</div></div>
    <div className="habit"><h3>多久聊一次</h3><div className="chips">{RHYTHM.map(([n, l]) =>
      <button key={n} aria-pressed={s.daily === n} disabled={busy} onClick={() => change({ daily: n })}>{l}</button>)}</div></div>
    <div className="habit"><h3>你离开多久后开始</h3><div className="chips">{AWAY.map(([n, l]) =>
      <button key={n} aria-pressed={s.idle_minutes === n} disabled={busy} onClick={() => change({ idle_minutes: n })}>{l}</button>)}</div></div>
    <ErrorNote error={error}/>
    {model && <p className="part-hint habit-note">{`由 ${model.provider_name} 的 ${model.model} 说话，两个人聊一次约调用 8 次。发给模型的只有他们的名字、性格设定和小世界里的往事，不包括你的记忆和聊天记录。`}</p>}
  </Block>;
}

export default function WorldPage({ soulId }: { soulId?: string }) {
  const { go, souls } = useApp();
  const [world, setWorld] = useState<World>();
  const [topic, setTopic] = useState("");
  const [talking, setTalking] = useState(false);
  const read = useAction(), start = useAction(), habits = useAction();
  const { run } = read;
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    const next = await run(() => api.get<World>("/world"));
    if (next && id === request.current) setWorld(next);
  }, [run]);
  const lively = talking || !!world?.live;
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, lively ? 1500 : 20000);
    return () => window.clearInterval(timer);
  }, [load, lively]);

  const gather = async () => {
    setTalking(true);
    const done = await start.run(() => api.post<Scene>("/world/scenes", { topic: topic.trim() }));
    setTalking(false);
    if (done) { setTopic(""); toast("他们聊完了，各自记住了一些事"); }
    await load();
  };
  const save = async (next: WorldSettings) => {
    ++request.current;
    const saved = await habits.run(() => api.put<World>("/world", next));
    if (saved) setWorld(saved);
  };

  const few = !!world && world.people.length < 2;
  return <Page title="小世界" desc="你不在的时候，伙伴们在这里聊自己的事。他们记住的只属于彼此，和你的真实记忆分开存放。">
    {!world ? read.error ? <ErrorNote error={read.error}/> : <Loading/> : <>
      <Stage world={world} chosen={soulId} pick={id => go(soulId === id ? "world" : "world/" + id)}/>
      {few ? <div className="notice"><p><strong>一个人的世界有点冷清</strong><br/>再有一个伙伴，他们就能聊起来。</p>
        <Button onClick={() => go("new-soul")}>新建伙伴</Button></div>
        : <form className="gather" onSubmit={e => { e.preventDefault(); if (!lively) void gather(); }}>
          <Feather aria-hidden="true"/>
          <Input aria-label="话题" value={topic} maxLength={120} disabled={lively} onChange={e => setTopic(e.target.value)}
            placeholder="给个话题，也可以不填"/>
          <Button disabled={lively || !world.model}><MessagesSquare/>{lively ? "正在聊…" : "让他们聊聊"}</Button>
        </form>}
      {!few && <p className="world-join"><button type="button" className="text-link" onClick={() => go("together")}>你也坐下来一起聊<ChevronRight/></button></p>}
      <ErrorNote error={start.error}/>
      {world.notice && !start.error && <div className="notice" role="status"><p>{world.notice}</p></div>}
      <div className="split">
        <div>{soulId && souls.some(s => s.id === soulId)
          ? <Inside key={soulId} id={soulId} revision={world.scenes[0]?.id ?? ""} close={() => go("world")}/>
          : <Scenes world={world} reload={load}/>}</div>
        <aside><Habits world={world} save={next => void save(next)} busy={habits.busy} error={habits.error}/></aside>
      </div>
    </>}
  </Page>;
}
