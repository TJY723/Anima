import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError, type Candidate, type Memory } from "../../api";
import { ErrorNote, useAction } from "../../bits";
import { handoffChanged, leftWords, placeOf, watchHandoffs, type Continued, type Correction, type ThreadDetail } from "../../lib/handoff";
import { asYou } from "../../lib/personal";
import type { Reminder } from "../../lib/reminders";
import type { UndoEdit } from "../../lib/talk";
import { stampOf } from "../../lib/time";
import { useApp } from "../../store";
import { KeptReminders } from "../Reminders";

/* What came along from the other place for exactly this answer, and the way to be rid of it. */
export function Along({ soul, from, answer, cleared }: { soul: string; from: Continued; answer?: string; cleared: () => void }) {
  const [thread, set] = useState<ThreadDetail | null>();
  const act = useAction();
  const path = "/souls/" + soul + "/continuity/" + from.item_id;
  useEffect(() => {
    let generation = 0;
    set(undefined);
    // Without the answer's own id this would show the whole group, which is not what this answer had.
    const expiry = Date.parse(from.expires_at);
    if (!answer || !(expiry > Date.now())) { set(null); return; }
    const load = async () => {
      const request = ++generation;
      if (expiry <= Date.now()) { set(null); return; }
      const next = await api.get<ThreadDetail>(path, { answer_id: answer }).catch(() => null);
      if (request === generation) set(expiry > Date.now() ? next : null);
    };
    void load();
    const stop = watchHandoffs(load);
    const timer = window.setTimeout(() => { ++generation; set(null); }, expiry - Date.now());
    return () => { ++generation; stop(); clearTimeout(timer); };
  }, [path, answer, from.expires_at]);
  return <section aria-label="接着的话题">
    <h3>接着{from.source === "qq" ? " QQ " : placeOf(from.source)}的话题</h3>
    {thread === null ? <p>这条线索已经过期，或者被清掉了。聊过的原话还在。</p> : !thread ? <p className="late">正在读取…</p> : <>
      <p>{thread.title === "选项" ? "几个选项" : thread.title}，{stampOf(thread.created_at)}聊的。{leftWords(thread.expires_at)}</p>
      <ol className="along">{thread.options.map(o => <li key={o.position} value={o.position} aria-current={o.position === thread.selected || undefined}>{o.label}{o.position === thread.selected && <small>你选的</small>}</li>)}</ol>
      <p>这次只带了{thread.options.length > 1 ? "这几项" : "这一项"}，没有带整段聊天。</p>
      <ErrorNote error={act.error}/>
      <button type="button" className="text-link along-clear" disabled={act.busy} onClick={() => void act.run(async () => {
        await api.del(path); handoffChanged(); cleared();
      })}>清掉这条线索，以后不接着它说</button>
    </>}
  </section>;
}

type Changed = Memory & { affected_reminders?: Reminder[] };

/* A reminder is its own promise. It never moves because a memory did, so it is shown to be changed by hand. */
function Untouched({ soul, items }: { soul: string; items?: Reminder[] }) {
  const [left, set] = useState(items ?? []);
  if (!left.length) return null;
  return <div className="untouched"><p>有{left.length > 1 ? "这些" : "一个"}提醒和它有关，时间没有跟着改：</p><KeptReminders soul={soul} items={left} changed={set}/></div>;
}

const previous = ({ now, before }: { now: Memory; before: Memory }): UndoEdit =>
  ({ id: now.id, revision: now.revision, content: before.content, epistemic: before.epistemic });
const restore = ({ id, revision, content, epistemic }: UndoEdit) =>
  api.patch<Memory>("/memories/" + id, { revision, changes: { content, epistemic }, reason: "你撤销了修改" });

/* Only the current window holds the old wording, and only until dismissal or navigation. */
export function UndoAfterReply({ edit, saved, close }: { edit: UndoEdit; saved: (m: Memory) => void; close: () => void }) {
  const act = useAction();
  const { reload } = useApp();
  const [done, finish] = useState(false);
  return <div className="fix" role="status">
    <p>{done ? "记忆已经改回去了，刚才的回答会保留。" : "刚才改过一条记忆。撤销只会改回记忆，聊天原话会保留。"}</p>
    <ErrorNote error={act.error}/>
    <div>{!done && <Button size="sm" variant="outline" disabled={act.busy} onClick={async () => {
      const back = await act.run(() => restore(edit));
      if (back) { finish(true); saved(back); void reload(); }
    }}><RotateCcw/>撤销记忆修改</Button>}
    <Button size="sm" variant="ghost" disabled={act.busy} onClick={close}>好了</Button></div>
  </div>;
}

/* Put a memory right without leaving the answer that showed it was wrong. */
export function Fix({ soul, id, close, saved, again }: { soul: { id: string; name: string }; id: string; close: () => void; saved: (m: Memory) => void; again?: (undo?: UndoEdit) => void }) {
  const { reload, setPeek } = useApp();
  const [was, setWas] = useState<Memory>();
  const [words, write] = useState("");
  const [newer, setNewer] = useState(false);
  const [done, finish] = useState<{ now: Changed; before: Memory; back?: boolean }>();
  const act = useAction();
  const path = "/memories/" + id;
  useEffect(() => {
    let active = true;
    void act.run(() => api.get<Memory>(path)).then(m => { if (active && m) { setWas(m); write(m.content); } });
    return () => { active = false; };
  }, [path, act.run]);
  async function save() {
    if (!was || !words.trim()) return;
    const guess = was.epistemic === "ai_inferred" || was.epistemic === "speculative";
    try {
      const now = await act.run(async () => {
        try { return await api.patch<Changed>(path, { changes: { content: words.trim(), ...(guess && { epistemic: "user_confirmed" }) }, reason: "你在聊天里改正", revision: was.revision }); }
        catch (e) {
          if (!(e instanceof ApiError) || e.status !== 409) throw e;
          // Somebody was faster. What was typed here stays, and the newest words stand above it.
          setWas(await api.get<Memory>(path)); setNewer(true);
        }
      });
      if (!now) return;
      finish({ now, before: was }); saved(now); void reload();
    } catch { /* useAction shows it. */ }
  }
  async function undo() {
    if (!done) return;
    const back = await act.run(() => restore(previous(done)));
    if (!back) return;
    finish({ ...done, back: true }); saved(back); void reload();
  }
  if (done) return <div className="fix" role="status">
    <p>{done.back ? "已经改回去了。" : "改好了，下一句起就按新的来。前面说过的话不会变。"}</p>
    {!done.back && <Untouched soul={soul.id} items={done.now.affected_reminders}/>}
    {again && <p>重答会再次调用模型，可能产生费用。</p>}
    <ErrorNote error={act.error}/>
    <div>{!done.back && <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void undo()}><RotateCcw/>撤销</Button>}
      {again && <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => again(done.back ? undefined : previous(done))}>让 TA 重答这句</Button>}
      <Button size="sm" variant="ghost" onClick={close}>好了</Button></div>
  </div>;
  if (!was) return <div className="fix">{act.error ? <ErrorNote error={act.error}/> : <p className="late">正在读取…</p>}</div>;
  if (was.locked) return <div className="fix"><p>这条记忆锁着，先解锁才能改。</p><div><Button size="sm" variant="outline" onClick={() => setPeek(id)}>去解锁</Button><Button size="sm" variant="ghost" onClick={close}>算了</Button></div></div>;
  return <form className="fix" onSubmit={e => { e.preventDefault(); void save(); }}>
    <dl><dt>{newer ? "别处刚改成" : "现在记着"}</dt><dd>{asYou(was.content)}</dd></dl>
    <label><span>改成</span><textarea autoFocus rows={2} maxLength={4000} value={words} onChange={e => write(e.target.value)}
      onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}/></label>
    <p>{was.namespace_kind === "global" ? "这条写在「关于我」里，能读到它的伙伴都会跟着变。" : "这条写在「" + (was.namespace_title || soul.name) + "」里，能读到它的伙伴都会跟着变。"}</p>
    <ErrorNote error={act.error}/>
    <div><Button size="sm" disabled={act.busy || !words.trim() || words.trim() === was.content.trim()}>{newer ? "还是按我写的存" : "保存"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={close}>算了</Button></div>
  </form>;
}

/* The owner said a day differently from before. The talk goes by the new one already, the memory waits for a yes. */
export function Reconsider({ soul, change, settled }: { soul: { id: string; name: string }; change: Correction; settled: () => void }) {
  const { reload } = useApp();
  const [it, set] = useState<Candidate | null>();
  const [kept, keep] = useState(false);
  const act = useAction();
  useEffect(() => {
    let active = true;
    api.get<Candidate[]>("/dreaming/candidates", { status: "pending" })
      .then(list => { if (active) set(list.find(c => c.id === change.candidate_id) ?? null); }).catch(() => { if (active) set(null); });
    return () => { active = false; };
  }, [change.candidate_id]);
  if (!it && !kept) return null;
  if (kept) return <div className="reconsider" role="status"><p>记忆也改过来了。</p><Untouched soul={soul.id} items={change.affected_reminders}/></div>;
  const decide = async (yes: boolean) => {
    const path = "/dreaming/candidates/" + change.candidate_id + (yes ? "/accept" : "/reject");
    if (!await act.run(async () => { await api.post(path, yes && change.memory_id ? { supersede_conflict: true } : {}); return true; })) return;
    void reload();
    if (yes) keep(true); else settled();
  };
  const old = it!.conflict_memory;
  return <div className="reconsider" role="group" aria-label="要不要改记忆">
    <p>{change.disputed ? "你说没有这回事，这句起 TA 不再当真。" : "这句起先按你新说的。"}{old ? "记忆要一起改吗？" : "要记下来吗？"}</p>
    <dl>{old && <><dt>原来</dt><dd>{asYou(old.content)}</dd></>}<dt>{old ? "改成" : "记成"}</dt><dd>{asYou(it!.content)}</dd></dl>
    <ErrorNote error={act.error}/>
    <div><Button size="sm" disabled={act.busy || !!old?.locked} onClick={() => void decide(true)}>{old ? "改过来" : "记下来"}</Button>
      <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void decide(false)}>{old ? "先不改" : "不用记"}</Button></div>
    {!!old?.locked && <p>原来那条锁着，要先在记忆里解锁。</p>}
  </div>;
}
