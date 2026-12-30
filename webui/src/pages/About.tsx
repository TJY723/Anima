import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Page, useAction } from "../bits";
import { Accounts, type Account } from "../components/Accounts";
import { SoulAvatar } from "../components/SoulAvatar";
import { aboutGroups, starters } from "../lib/about";
import { useApp } from "../store";
import "./about.css";
import { asYou } from "../lib/personal";

type Names = { dm: string; group: string; public: string };
type Me = { id: string; name: string; is_owner: boolean; accounts: Account[]; addresses: (Names & { soul_id: string })[] };

/* One line for one companion: may it read this card, and what does it call the owner. */
function Reader({ soul, me, refresh, app }: { soul: SoulProfile; me?: Me; refresh: () => Promise<void>; app?: boolean }) {
  const { overview, reload } = useApp();
  const saved = me?.addresses.find(a => a.soul_id === soul.id);
  const [draft, edit] = useState<string>();
  const act = useAction();
  const share = async (on: boolean) => {
    if (!await act.run(() => api.patch("/souls/" + soul.id, { share_global: on }))) return;
    await reload();
    toast(on ? `「${soul.name}」现在能看到这张名片` : `「${soul.name}」看不到这张名片了`);
  };
  const name = async () => {
    const dm = draft?.trim() ?? "";
    const done = await act.run(() => api.put("/people/" + overview.owner_id + "/addresses/" + soul.id,
      { dm, group: saved?.group ?? "", public: saved?.public ?? "" }));
    if (done) { edit(undefined); await refresh(); toast(dm ? `「${soul.name}」以后会叫你${dm}` : "已改回不指定称呼"); }
  };
  return <li className="reader">
    <SoulAvatar id={soul.id} name={soul.name} size={38}/>
    <div>
      <strong>{soul.name}</strong>
      {app ? null : draft === undefined ? <button className="reader-name" onClick={() => edit(saved?.dm ?? "")} aria-label={"修改" + soul.name + "对我的称呼"}>
        {saved?.dm ? "叫我「" + saved.dm + "」" : "还没说好怎么叫我"}<Pencil/></button>
        : <form onSubmit={e => { e.preventDefault(); void name(); }}>
          <Input autoFocus maxLength={40} aria-label="怎么称呼我" value={draft} placeholder="例如，阿禾" onChange={e => edit(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") edit(undefined); }}/>
          <Button size="sm" disabled={act.busy}>保存</Button>
        </form>}
      <ErrorNote error={act.error}/>
    </div>
    <Switch aria-label={"让" + soul.name + "看到关于我"} checked={soul.share_global} disabled={act.busy} onCheckedChange={on => void share(on)}/>
  </li>;
}

export default function About() {
  const { mems, souls, everyone, agents, overview, setPeek, reload, go } = useApp();
  const [me, setMe] = useState<Me>();
  const [text, setText] = useState("");
  const [kind, setKind] = useState("fact");
  const [renaming, rename] = useState<string>();
  const people = useAction(), act = useAction();
  const { run } = people;
  const refresh = async () => { const rows = await run(() => api.get<Me[]>("/people")); if (rows) setMe(rows.find(p => p.is_owner)); };
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const own = useMemo(() => mems.filter(m => m.namespace_id === overview.global_namespace_id), [mems, overview.global_namespace_id]);
  const groups = aboutGroups(own);
  // An app whose access moved to a companion holds no key any more, so it is not one of the readers.
  const apps = everyone.filter(s => !souls.includes(s) && agents.some(a => a.id === s.id && !!a.active_token_count));
  const readers = [...souls, ...apps].filter(s => s.share_global).length;

  const add = async () => {
    const saved = await act.run(() => api.post<{ id: string }>("/memories",
      { content: text.trim(), kind, namespace_id: overview.global_namespace_id, reason: "写在「关于我」" }));
    if (saved) { setText(""); await reload(); toast("已写进「关于我」"); }
  };
  const saveName = async () => {
    const name = renaming?.trim();
    if (!name) return;
    if (await act.run(() => api.patch("/people/" + overview.owner_id, { name }))) { rename(undefined); await refresh(); }
  };

  return <Page title="关于我" desc="你的基础名片。写在这里的事，只有你点头的伙伴才看得到。">
    <ErrorNote error={people.error}/>
    <div className="split">
      <div>
        <section className="me-card">
          <span className="me-mark" aria-hidden="true">{(me?.name ?? "我").slice(0, 1)}</span>
          {renaming === undefined ? <div><h2>{me?.name ?? "我"}<button className="quiet-icon" aria-label="修改我的名字" title="修改我的名字"
            onClick={() => rename(me?.name ?? "")}><Pencil/></button></h2>
            <p>{own.length ? `写下了 ${own.length} 件事，${readers ? readers + " 位伙伴看得到" : "还没有伙伴看得到"}` : "还没有写下什么，从一两件小事开始就好"}</p></div>
            : <form className="inline-form" onSubmit={e => { e.preventDefault(); void saveName(); }}>
              <Input autoFocus required maxLength={80} aria-label="我的名字" value={renaming} onChange={e => rename(e.target.value)}/>
              <Button disabled={act.busy || !renaming.trim()}>保存</Button>
              <Button type="button" variant="ghost" onClick={() => rename(undefined)}>取消</Button>
            </form>}
        </section>
        <form className="me-add" onSubmit={e => { e.preventDefault(); void add(); }}>
          <Input aria-label="写一件关于我的事" maxLength={1000} value={text} onChange={e => setText(e.target.value)} placeholder="写一件想让伙伴知道的事"/>
          <Button disabled={act.busy || !text.trim()}><Plus/>写下来</Button>
        </form>
        <div className="chips me-starters">{starters.map(s => <button key={s.label} type="button"
          onClick={() => { setText(s.text); setKind(s.kind); document.querySelector<HTMLInputElement>(".me-add input")?.focus(); }}>{s.label}</button>)}</div>
        <ErrorNote error={act.error}/>
        {groups.map(g => <Block key={g.title} title={g.title}>
          <ul className="lines">{g.items.map(m => <li key={m.id}><button className="line-link" onClick={() => setPeek(m.id)}>{asYou(m.content)}</button></li>)}</ul>
        </Block>)}
      </div>
      <aside>
        <Block title="谁能看到" hint="打开后，TA 从下一次聊天起就知道这些。随时可以收回。">
          {souls.length ? <ul className="readers">{souls.map(s => <Reader key={s.id} soul={s} me={me} refresh={refresh}/>)}</ul>
            : <p className="empty-line">还没有伙伴。<button className="text-link" onClick={() => go("new-soul")}>新建一个<ChevronRight/></button></p>}
          {apps.length > 0 && <><h3 className="reader-apps">没带伙伴的应用</h3>
            <ul className="readers">{apps.map(s => <Reader key={s.id} soul={s} me={me} refresh={refresh} app/>)}</ul></>}
        </Block>
        {me && <Accounts mine person={me.id} name={me.name} accounts={me.accounts} changed={refresh}/>}
        <a className="text-link" href="#/memories">管理全部记忆<ChevronRight/></a>
      </aside>
    </div>
  </Page>;
}
