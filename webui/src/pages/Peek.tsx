import { useEffect, useState, type ReactNode } from "react";
import { Check, CircleDot, Clock, Eye, FileText, Gem, Hash, History, Layers, Lock, Quote, RotateCcw, Send, ShieldCheck, Sparkles, Star, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Memory } from "../api";
import { LevelPick, levelWords } from "../companion/LevelPick";
import { levelOf } from "../lib/time";
import { applyBatch, offerUndo } from "./MemoryTools";
import { addCues, cueText, cuesOf, isAlways, placesFor, spaceName } from "../lib/memories";
import { CuesEdit } from "./MemoryRow";
import { useMemoryEdit } from "./useMemoryEdit";
import { useApp } from "../store";
import { Callout, ErrorNote, Loading, NsTag, Tag, useAction } from "../bits";
import { EPISTEMIC, EPISTEMIC_DESC, IMP_NAMES, KIND, NS_DESC, NS_KIND, TEMPORAL, TEMPORAL_DESC, fmtTime, fromDots, kindLabel, platformLabel, realmLabel, toDots } from "../labels";
import { asYou } from "../lib/personal";

const GUESS = new Set(["ai_inferred", "speculative"]);

export function ImportanceEdit({ value, onChange, size = 14, disabled }: { value: number; onChange: (n: number) => void; size?: number; disabled?: boolean }) {
  const [hover, setHover] = useState(0);
  return (
    <span className="inline-flex items-center gap-2" onMouseLeave={() => setHover(0)}>
      <span className="inline-flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={disabled} aria-label={`重要度 ${n}：${IMP_NAMES[n]}`} aria-pressed={n === value} onMouseEnter={() => setHover(n)} onClick={() => onChange(n)}
            className="rounded-full transition-transform hover:scale-110 disabled:opacity-50"
            style={{ width: size, height: size, background: n <= (hover || value) ? "var(--foreground)" : "var(--border)" }} />
        ))}
      </span>
      <span className="text-[12.5px] text-muted-foreground">{IMP_NAMES[hover || value]}</span>
    </span>
  );
}

function Prop({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[36px] items-start gap-2 py-1 text-[14px]">
      <div className="flex w-[112px] shrink-0 items-center gap-2 pt-[5px] text-muted-foreground [&_svg]:size-4">{icon}{label}</div>
      <div className="min-w-0 flex-1 pt-[3px]">{children}</div>
    </div>
  );
}

function Pick({ value, options, onChange, disabled, label }: { value: string; options: Record<string, string>; onChange: (v: string) => void; disabled?: boolean; label: string }) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger size="sm" aria-label={label} className="h-7 w-auto gap-1.5 border-none bg-[var(--hover)] px-2 shadow-none"><SelectValue /></SelectTrigger>
      <SelectContent>{Object.entries(options).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function MemoryPeek() {
  const { peek, setPeek } = useApp();
  return (
    <Sheet open={!!peek} onOpenChange={(o) => { if (!o) setPeek(null); }}>
      <SheetContent onOpenAutoFocus={(e) => e.preventDefault()} className="w-full gap-0 overflow-y-auto p-0 sm:max-w-[680px]">
        <SheetTitle className="sr-only">记忆详情</SheetTitle>
        <SheetDescription className="sr-only">查看和修改这条记忆</SheetDescription>
        {peek && <PeekBody key={peek} id={peek} />}
      </SheetContent>
    </Sheet>
  );
}

function PeekBody({ id }: { id: string }) {
  const { reload, setPeek, go, namespaces, overview, readersOf } = useApp();
  const [dest, setDest] = useState("");
  const [m, setM] = useState<Memory | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const act = useAction();
  const edit = useMemoryEdit();
  const [cueing, setCueing] = useState(false);

  const fetchOne = async () => {
    try { const x = await api.get<Memory>(`/memories/${id}`); setM(x); setText(x.content); setLoadErr(null); }
    catch (e) { setLoadErr((e as Error).message); }
  };
  useEffect(() => { void fetchOne(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadErr) return <div className="px-8 pt-14"><ErrorNote error={loadErr} /></div>;
  if (!m) return <div className="px-8 pt-14"><Loading /></div>;

  const inProject = m.namespace_kind === "project" && m.namespace_owner_id === overview.owner_id;
  const targets = placesFor([m], namespaces);
  const patch = async (changes: Record<string, unknown>, reason: string, done?: string) => {
    const next = await act.run(() => api.patch<Memory>(`/memories/${m.id}`, { changes, reason, revision: m.revision }));
    if (next) { setM(next); setText(next.content); void reload(); if (done) toast(done); }
  };
  const lock = async (locked: boolean) => {
    const next = await act.run(() => api.put<Memory>(`/memories/${m.id}/lock`, { locked, revision: m.revision }));
    if (next) { setM(next); void reload(); }
  };
  const remove = async () => {
    const result = await act.run(() => applyBatch("trash", [m]));
    if (result) { setPeek(null); void reload(); offerUndo("trash", result, reload); }
  };
  const unmerge = async () => {
    if (await act.run(() => applyBatch("unmerge", [m]))) {
      await fetchOne(); void reload(); toast("已恢复合并前的记忆");
    }
  };
  const saveText = () => { const t = text.trim(); if (t && t !== m.content) void patch({ content: t }, "你修改了内容", `已保存为 v${m.current_version + 1}，旧内容留在版本历史里`); else setText(m.content); };
  const guess = GUESS.has(m.epistemic);
  const history = [...(m.history ?? [])].reverse();

  return (
    <div className="px-6 pb-16 pt-12 sm:px-10">
      {guess && (
        <Callout tone="yellow" className="mb-5" icon={<Sparkles className="size-4" />}>
          这条是{EPISTEMIC[m.epistemic]}，还没经你确认。确认前不能铭刻。
          <div className="mt-2"><Button size="sm" disabled={act.busy} onClick={() => void patch({ epistemic: "user_confirmed" }, "你确认属实", "已确认")}><Check />确认属实</Button></div>
        </Callout>
      )}
      <div className="text-[13px] text-muted-foreground">{fmtTime(m.occurred_at ?? m.created_at, false)} · {kindLabel(m.kind)} · v{m.current_version}</div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={saveText} rows={Math.min(18, Math.max(3, text.split("\n").length, Math.ceil(text.length / 27)))}
        className={cn("mt-1 max-h-[56dvh] w-full resize-y bg-transparent leading-[1.75] outline-none", text.length > 100 ? "text-base" : "text-[22px] font-light")} aria-label="记忆内容（点击即可编辑）" />
      <p className="mb-5 text-[12.5px] text-faint">{asYou(m.content) !== m.content && "这里的「用户」就是你。"}点击文字即可修改，离开输入框时保存为新版本。</p>
      {m.can_unmerge && <Callout className="mb-3">这条记忆由多条内容合并而来。再次编辑前可以一并恢复。
        <Button size="sm" variant="outline" className="ml-2" disabled={act.busy} onClick={() => void unmerge()}><RotateCcw />撤销合并</Button>
      </Callout>}
      <ErrorNote error={act.error} />
      {act.error && <Button size="sm" variant="outline" onClick={() => { act.setError(null); void fetchOne(); }}>重新载入已保存的版本</Button>}

      <div className="border-y py-3">
        <Prop icon={<Layers />} label="空间">
          <span className="flex flex-wrap items-center gap-2"><NsTag kind={m.namespace_kind ?? ""} title={spaceName(m.namespace_kind, m.namespace_title)} />
            <span className="text-[12.5px] text-faint">{inProject ? "属于项目，换灵魂时保留。" : NS_DESC[m.namespace_kind ?? ""]}</span></span>
          {!!targets.length && <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-primary">挪到别处</summary>
              <select aria-label="挪到哪里" className="mt-2 block h-9 w-full max-w-full rounded-lg border bg-card px-2" value={dest} onChange={e => setDest(e.target.value)}>
                <option value="">选一个地方</option>
                {targets.map(n => <option key={n.id} value={n.id}>{spaceName(n.kind, n.title)}</option>)}
              </select>
              {dest && <div className="mt-2 space-y-2">
                <p className="break-all text-xs leading-5">挪过去以后，能读到的有你{readersOf(dest).filter(r => r.id !== overview.owner_id).map(r => "、" + r.name).join("")}。以前的版本和来源留在回收站里的旧记录上。</p>
                <Button size="sm" disabled={act.busy || text !== m.content} onClick={async () => {
                  const to = targets.find(n => n.id === dest), saved = to && await act.run(() => edit.move([m], to));
                  if (saved) { setDest(""); setPeek(saved); }
                }}>挪过去</Button>
              </div>}
            </details>}
        </Prop>
        <Prop icon={<Users />} label="谁能读">
          <span>你{m.readers?.filter((r) => r.principal_id).map((r) => "、" + r.principal_name).join("")}</span>
          {!m.readers?.length && <span className="ml-2 text-[12.5px] text-faint">还没有角色被授权读这个空间</span>}
        </Prop>
        <Prop icon={<Hash />} label="类型"><Pick label="类型" value={m.kind in KIND ? m.kind : "fact"} options={KIND} disabled={act.busy} onChange={(v) => void patch({ kind: v }, `类型改为“${KIND[v]}”`)} /></Prop>
        <Prop icon={<ShieldCheck />} label="可信度">
          <span className="flex flex-wrap items-center gap-2"><Pick label="可信度" value={m.epistemic} options={EPISTEMIC} disabled={act.busy} onChange={(v) => void patch({ epistemic: v }, `可信度改为“${EPISTEMIC[v]}”`)} /><span className="text-[12.5px] text-faint">{EPISTEMIC_DESC[m.epistemic]}</span></span>
        </Prop>
        <Prop icon={<Clock />} label="时间状态">
          <span className="flex flex-wrap items-center gap-2"><Pick label="时间状态" value={m.temporal} options={TEMPORAL} disabled={act.busy} onChange={(v) => void patch({ temporal: v }, `时间状态改为“${TEMPORAL[v]}”`)} /><span className="text-[12.5px] text-faint">{TEMPORAL_DESC[m.temporal]}</span></span>
        </Prop>
        <Prop icon={<Star />} label="重要度"><ImportanceEdit value={toDots(m.importance)} disabled={act.busy} onChange={(n) => void patch({ importance: fromDots(n) }, `重要度改为 ${IMP_NAMES[n]}`)} /></Prop>
        <Prop icon={<CircleDot />} label="发生日期">
          <input type="date" defaultValue={(m.occurred_at ?? "").slice(0, 10)} disabled={act.busy}
            onChange={(e) => e.target.value && void patch({ occurred_at: e.target.value }, `发生日期改为 ${e.target.value}`)}
            className="h-7 rounded-md border bg-background px-2 text-[13.5px]" />
          {!m.occurred_at && <span className="ml-2 text-[12.5px] text-faint">未填写，按记录时间显示</span>}
        </Prop>
        <Prop icon={<Quote />} label="说到就想起">
          {cueing ? <CuesEdit m={m} close={() => setCueing(false)} edit={{ ...edit, change: async (...what) => { const next = await edit.change(...what); if (next) await fetchOne(); return next; } }}/>
            : <button type="button" className="text-left hover:underline" onClick={() => setCueing(true)}>{[...(isAlways(m) ? ["每次都带着"] : []), ...cuesOf(m)].join("、") || <span className="text-faint">还没有触发词，点这里加</span>}</button>}
        </Prop>
        <Prop icon={<Gem />} label="记在哪一层"><LevelPick memory={m} busy={act.busy} change={tier => void patch({ tier }, levelWords(tier))}/></Prop>
        <Prop icon={<Lock />} label="锁定">
          <label className="flex items-center gap-2"><Switch aria-label="锁定" checked={!!m.locked} disabled={act.busy} onCheckedChange={(v) => void lock(v)} /><span className="text-[12.5px] text-faint">锁定后，自动整理不能修改它；你仍然可以改</span></label>
        </Prop>
        <Prop icon={<Eye />} label="分享范围">
          <Pick label="分享范围" disabled={act.busy} value={m.visibility ?? "private"}
            options={{ private: "仅私聊", shareable: "可在群聊使用", public: "可公开使用" }}
            onChange={v => void patch({ visibility: v }, "调整分享范围")} />
        </Prop>
        <Prop icon={<Eye />} label="现实或设定"><span>{realmLabel(m.realm)}</span></Prop>
        <Prop icon={<FileText />} label="来源">
          <span>{platformLabel(m.source_platform)}</span>
          <span className="text-faint"> · {m.sources?.length ? m.sources.map((s) => (s.source_kind === "manual" ? "直接写入" : s.source_kind === "event" ? "对话提取" : s.source_kind === "memory" ? "合并记忆" : s.source_kind)).join("、") : "记录"} · {fmtTime(m.created_at)}</span>
        </Prop>
        <Prop icon={<Send />} label="出站记录">
          {m.egress?.length ? (
            <span className="text-[13px] text-muted-foreground">
              曾随整理发送给 <span className="text-foreground">{m.egress[0].provider} · {m.egress[0].model}</span>（共 {m.egress.length} 次，最近 {fmtTime(m.egress[0].at)}）
            </span>
          ) : (
            <span className="text-[13px] text-faint">从未发送给任何外部模型</span>
          )}
        </Prop>
      </div>

      {m.source_events && m.source_events.length > 0 && (
        <section className="mt-6 rounded-xl border bg-muted/40 px-4 py-3 text-[13px]">
          <div className="mb-1.5 flex items-center justify-between text-[12px] text-faint">
            <span>原始对话片段</span>
            <button
              onClick={() => { const src = m.source_events?.[0]; setPeek(null); go(src ? `timeline/${src.session_id}/${src.id}` : "timeline"); }}
              className="text-primary hover:underline"
            >
              查看整段对话
            </button>
          </div>
          <ul className="space-y-1.5">
            {m.source_events.map((ev) => (
              <li key={ev.id} className="text-muted-foreground">
                <span className="font-medium text-foreground">{ev.role === "user" ? "我" : ev.role === "assistant" ? "角色" : "旁白"}：</span>
                {ev.content}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <h3 className="mb-3 flex items-center gap-2 text-[13px] font-medium text-muted-foreground"><History className="size-4" />版本历史 · {history.length}</h3>
        <ul>
          {history.map((h) => (
            <li key={h.version} className="border-b py-2.5 last:border-0">
              <div className="flex items-center gap-3 text-[13px]">
                <span className="font-mono text-[12px] text-faint">v{h.version}</span>
                <span className="text-muted-foreground">{fmtTime(h.created_at)} · {h.author_kind === "automation" ? "自动整理" : "你"}{h.reason ? ` · ${h.reason}` : ""}</span>
                {h.version === m.current_version ? <span className="ml-auto text-[12px] text-faint">当前</span> : (
                  <Button size="sm" variant="ghost" className="ml-auto h-7" disabled={act.busy}
                    onClick={() => void patch({ content: h.snapshot.content, kind: h.snapshot.kind, epistemic: h.snapshot.epistemic, temporal: h.snapshot.temporal, importance: h.snapshot.importance, pinned: !!h.snapshot.pinned, tier: h.snapshot.pinned ? "core" : h.snapshot.tier ?? null },
                      `恢复到 v${h.version}`, `已把 v${h.version} 的内容存为 v${m.current_version + 1}`)}><RotateCcw />恢复这一版</Button>
                )}
              </div>
              {h.snapshot.content !== m.content && <p className="mt-1 text-[13.5px] text-muted-foreground">{asYou(h.snapshot.content)}</p>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12px] text-faint">恢复会另存为新版本，并保留当前分享范围。</p>
      </section>

      <section className="mt-6 text-[13px] text-muted-foreground">
        <h3 className="mb-2 font-medium text-foreground">最近的访问</h3>
        {m.recent_access?.length ? <ul className="mb-2 divide-y">
          {m.recent_access.map((r, i) => <li className="flex justify-between gap-2 py-2" key={i}>
            <span>{r.name} · {r.action === "recall" ? "召回" : "读取"}</span><span>{fmtTime(r.at)}</span>
          </li>)}
        </ul> : <p className="mb-2">还没有其他角色或应用单独访问这条记忆。</p>}
        {m.sources?.some((s) => s.source_kind !== "manual") && <button onClick={() => { setPeek(null); go("timeline"); }} className="ml-1 text-primary hover:underline">去聊天记录看原话</button>}
      </section>

      <div className="mt-10 border-t pt-4">
        {!confirmDel ? <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirmDel(true)}><Trash2 />移入回收站</Button> : (
          <Callout tone="red"><b className="font-medium text-foreground">移除这条记忆？</b> 之后它不会被召回。原始对话保留，可以在记忆库的「工具 → 回收站」恢复。
            <div className="mt-2 flex gap-2"><Button size="sm" variant="destructive" disabled={act.busy} onClick={() => void remove()}>确认移除</Button><Button size="sm" variant="outline" onClick={() => setConfirmDel(false)}>取消</Button></div></Callout>
        )}
      </div>
    </div>
  );
}

/* the one place a memory is written by hand */
export function NewMemory() {
  const { overview, readersOf, creating, initialKind, initialProject, setCreating, namespaces, reload, setPeek, currentSoul, route } = useApp();
  const writable = namespaces.filter((n) => n.kind in NS_KIND);
  const shared = writable.find(n => n.kind === "global")?.id;
  const personal = currentSoul?.character_namespace_id ?? currentSoul?.namespace_id ?? currentSoul?.own_namespace_ids[0];
  const useGlobal = route.page === "memories" && !route.subject;
  const projectId = initialProject ?? (route.page === "projects" ? route.projectId : undefined);
  const selected = projectId && writable.find(n => n.id === projectId && n.kind === "project" && n.owner_principal_id === overview.owner_id);
  const first = selected ? selected.id : (!useGlobal && personal && writable.some(n => n.id === personal)) ? personal : shared ?? writable[0]?.id ?? "";
  const blank = { namespace_id: first, content: "", kind: initialKind, realm: "", world: "", epistemic: "user_confirmed", temporal: "timeless", imp: 3, pinned: false, occurred_at: "", cues: "" };
  const [f, setF] = useState(blank);
  const act = useAction();
  useEffect(() => { if (creating) { setF({ ...blank, namespace_id: first }); act.setError(null); } }, [creating]); // eslint-disable-line react-hooks/exhaustive-deps
  const ns = namespaces.find((n) => n.id === f.namespace_id);
  const isProject = ns?.kind === "project" && ns.owner_principal_id === overview.owner_id;
  const realms: Record<string, string> = ns?.kind === "global" ? { reality: "现实" } : ns?.kind === "character_self" ? { character_self: "角色设定", fiction: "虚构世界…" } : { reality: "现实", fiction: "虚构世界…" };
  const realm = f.realm in realms ? f.realm : Object.keys(realms)[0];
  const canPin = !GUESS.has(f.epistemic);
  const submit = async () => {
    const m = await act.run(() => api.post<Memory>("/memories", {
      namespace_id: f.namespace_id, content: f.content.trim(), kind: f.kind, realm: realm === "fiction" ? `fiction:${f.world.trim()}` : realm,
      epistemic: f.epistemic, temporal: f.temporal, importance: fromDots(f.imp), pinned: canPin && f.pinned, occurred_at: f.occurred_at || null, cues: cueText(addCues([], f.cues).next, false), reason: "你手动添加",
    }));
    if (m) { setCreating(false); await reload(); setPeek(m.id); toast("已保存"); }
  };
  const row = "grid gap-1.5 sm:grid-cols-[96px_1fr] sm:items-center";
  const lab = "text-[13px] text-muted-foreground";
  return (
    <Dialog open={creating} onOpenChange={setCreating}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[560px]">
        <DialogTitle className="text-[20px] font-light">新建记忆</DialogTitle>
        <DialogDescription className="text-[13px]">写下一件值得记住的事。保存后可以随时修改，每次修改都留版本。</DialogDescription>
        <form className="mt-2 flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <textarea autoFocus required value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} rows={f.kind === "note" ? 9 : 4} placeholder={f.kind === "note" ? "第一行写标题，换行写下想记住的细节…" : isProject ? "例如，河岸这一段需要重新试听左声道。" : "例如，我喜欢先看例子。"} aria-label="记忆内容"
            className="max-h-[50dvh] w-full resize-y rounded-xl border bg-transparent px-3.5 py-2.5 text-[16px] leading-relaxed outline-none focus:border-primary/60" />
          <div className={row}><span className={lab}>放在哪里</span>
            <Select value={f.namespace_id} onValueChange={(v) => setF({ ...f, namespace_id: v, realm: "" })}>
              <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{writable.map((n) => <SelectItem key={n.id} value={n.id}>{spaceName(n.kind, n.title)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {ns && <p className="-mt-2 text-[12px] text-faint sm:pl-[108px]">{isProject ? "项目笔记 · 你" + readersOf(ns.id).filter(r => r.id !== overview.owner_id).map(r => "、" + r.name).join("") + " 可读。切换灵魂后保留。" : NS_DESC[ns.kind]}</p>}
          <div className={row}><span className={lab}>现实或设定</span>
            <div className="flex flex-wrap gap-2">
              <Pick label="现实或设定" value={realm} options={realms} onChange={(v) => setF({ ...f, realm: v })} />
              {realm === "fiction" && <input value={f.world} onChange={(e) => setF({ ...f, world: e.target.value })} placeholder="世界名称" aria-label="虚构世界名称" className="h-7 rounded-md border bg-transparent px-2 text-[13.5px]" />}
            </div>
          </div>
          <div className={row}><span className={lab}>类型</span><Pick label="类型" value={f.kind} options={KIND} onChange={(v) => setF({ ...f, kind: v })} /></div>
          <div className={row}><span className={lab}>可信度</span><Pick label="可信度" value={f.epistemic} options={EPISTEMIC} onChange={(v) => setF({ ...f, epistemic: v })} /></div>
          <div className={row}><span className={lab}>时间状态</span><Pick label="时间状态" value={f.temporal} options={TEMPORAL} onChange={(v) => setF({ ...f, temporal: v })} /></div>
          <div className={row}><span className={lab}>重要度</span><ImportanceEdit value={f.imp} onChange={(n) => setF({ ...f, imp: n })} /></div>
          <div className={row}><span className={lab}>发生日期</span>
            <input type="date" value={f.occurred_at} onChange={(e) => setF({ ...f, occurred_at: e.target.value })} aria-label="发生日期（可不填）" className="h-8 w-fit rounded-md border bg-background px-2 text-[13.5px]" />
          </div>
          <div className={row}><span className={lab}>说到就想起</span>
            <input value={f.cues} maxLength={280} onChange={(e) => setF({ ...f, cues: e.target.value })} placeholder="触发词，用顿号隔开，可不填" aria-label="说到就想起" className="h-8 w-full rounded-md border bg-transparent px-2 text-[13.5px]" />
          </div>
          <label className={cn("flex items-center gap-2 text-[13.5px]", !canPin && "opacity-50")}><Switch checked={canPin && f.pinned} disabled={!canPin} onCheckedChange={(v) => setF({ ...f, pinned: v })} />铭刻：永远不会淡忘，聊天时最先想起{!canPin && "（未经确认的推断不能铭刻）"}</label>
          <ErrorNote error={act.error} />
          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreating(false)}>取消</Button>
            <Button type="submit" disabled={!f.content.trim() || !f.namespace_id || act.busy || (realm === "fiction" && !f.world.trim())}>保存</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const MemTags = ({ m }: { m: Memory }) => (
  <>
    <NsTag kind={m.namespace_kind ?? ""} title={spaceName(m.namespace_kind, m.namespace_title)} />
    <Tag>{kindLabel(m.kind)}</Tag>
    {GUESS.has(m.epistemic) && <Tag color="yellow">{EPISTEMIC[m.epistemic]}</Tag>}
    {m.temporal === "expired" && <Tag>已过期</Tag>}
    {levelOf(m) === "core" && <Tag color="brown">铭刻</Tag>}
    {!!m.locked && <Lock className="size-3.5 text-faint" aria-label="已锁定" />}
  </>
);
