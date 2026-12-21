import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BookMarked, BookOpen, ChevronRight, Compass, LockKeyhole, PencilLine, Waypoints } from "lucide-react";
import { api, type SoulProfile } from "../api";
import { clarityStateOf, fmtRel, fmtTime, platformLabel } from "../labels";
import { latestBook, profileParts } from "../lib/soulHome";
import { personalMemories } from "../lib/personal";
import { useApp } from "../store";
import type { Chapter } from "./Memoirs";

const clarity = { pinned: "铭刻", vivid: "鲜活", fading: "淡化", dormant: "沉睡" };
const autonomy = { passive: "等待询问", suggest: "适时建议", proactive: "主动提出" };

function BookLink({ id, revision }: { id: string; revision: string }) {
  const { overview, go } = useApp();
  const [book, setBook] = useState<Chapter>();
  const [failed, setFailed] = useState(false);
  const path = "/people/" + overview.owner_id + "/relationships/" + id + "/stories";
  useEffect(() => {
    let active = true;
    api.get<{chapters: Chapter[]}>(path, { topic: "", offset: 0 }).then(({ chapters }) => {
      if (active) { setBook(latestBook(chapters)); setFailed(false); }
    }).catch(() => { if (active) { setFailed(true); setBook(undefined); } });
    return () => { active = false; };
  }, [path, revision]);
  return <button className="profile-book" onClick={() => go("shared/" + id + "/book" + (book ? "/" + book.id : ""))}>
    <BookMarked/>长篇回忆
    <strong>{book ? book.title : failed ? "读取失败，打开重试" : "查看目录"}</strong><ArrowRight/>
  </button>;
}

export function RecentNotes({ soul, revision = "" }: { soul?: SoulProfile; revision?: string }) {
  const { mems, overview, go, setPeek, setCreating } = useApp();
  const notes = useMemo(() => personalMemories(mems, soul, overview.global_namespace_id), [mems, soul, overview]);
  const simple = soul ? profileParts(soul.modules).simple : false;
  return <article className="profile-notes">
    <h2><BookOpen/>{soul ? "专属记忆" : "关于我"}
      <button onClick={() => go(soul ? "shared/" + soul.id + "/notes" : "shared")}>全部 {notes.length} 条<ChevronRight/></button>
    </h2>
    <div className="profile-list">
      {notes.slice(0, 4).map(note => {
        const state = clarityStateOf(note);
        return <button key={note.id} onClick={() => setPeek(note.id)}>
          {soul?.modules.forgetting && <small data-clarity={state}>{clarity[state]}</small>}
          <span>{note.content}</span>
          {note.visibility === "private" && <LockKeyhole aria-label="私密"/>}
          <time dateTime={note.updated_at} title={fmtTime(note.updated_at)}>{fmtRel(note.updated_at)}</time>
        </button>;
      })}
      {!notes.length && <div className="profile-empty">
        <p>{soul ? "还没有专属记忆" : "还没有基础资料"}</p>
        <button onClick={() => setCreating(true)}>记第一件事<ArrowRight/></button>
      </div>}
    </div>
    {soul && !simple && <BookLink key={soul.id} id={soul.id} revision={[revision, notes.length, notes[0]?.updated_at].join("/")}/>}
  </article>;
}

export function ProfileTraits({ soul }: { soul: SoulProfile }) {
  const { go } = useApp();
  const parts = profileParts(soul.modules);
  const goals = parts.will && soul.will.enabled ? soul.will.goals.filter(g => g.status === "active") : [];
  const rules = parts.identity ? soul.core_values : [];
  const personality = parts.voice && (soul.persona?.personality || soul.persona?.speaking_style);
  const places = new Map<string, number>();
  for (const channel of soul.channels) {
    const name = platformLabel(channel.platform) + (channel.audience === "group" ? "群聊" : channel.audience === "dm" ? "私聊" : "公开");
    places.set(name, (places.get(name) ?? 0) + 1);
  }
  const edit = () => go("workbench/" + soul.id + "/personality");
  return <article className="profile-traits">
    {parts.simple && <>
      <h2><Waypoints/>应用连接</h2>
      <p className="simple-scope">{soul.share_global ? "可读取专属记忆和「关于我」" : "未共享「关于我」"}</p>
    </>}
    {!parts.simple && (parts.identity || parts.voice) && <>
      <h2><Compass/>{parts.will ? "性格与意志" : "性格与原则"}
        <button onClick={edit}>编辑<PencilLine/></button>
      </h2>
      <dl>
        {personality && <div><dt>性格</dt><dd><p title={personality}>{personality}</p></dd></div>}
        {parts.identity && <div><dt>原则</dt><dd>
          {rules.slice(0, 2).map(item => <p key={item.id} title={item.rule}>{item.rule}</p>)}
          {rules.length > 2 && <button onClick={edit}>查看全部 {rules.length} 条</button>}
          {!rules.length && <button onClick={edit}>添加坚守的原则</button>}
        </dd></div>}
        {parts.will && soul.will.enabled && <div><dt>意志</dt><dd>
          <strong>{autonomy[soul.will.autonomy]}</strong>
          {goals.slice(0, 2).map(goal => <p key={goal.id} title={goal.title}>{goal.title}</p>)}
          {goals.length > 2 && <button onClick={edit}>查看全部 {goals.length} 项</button>}
          {!goals.length && <button onClick={edit}>添加目标</button>}
        </dd></div>}
      </dl>
    </>}
    <div className="profile-places">
      <span>{!parts.simple && <Waypoints/>}聊天位置</span>
      <p>{[...places].map(([name, count]) => name + " × " + count).join(" · ") || "尚未绑定"}</p>
      <button onClick={() => go(parts.simple ? "vessels" : "workbench/" + soul.id + "/channels")}>{parts.simple ? "连接应用" : "管理"}<ChevronRight/></button>
    </div>
  </article>;
}
