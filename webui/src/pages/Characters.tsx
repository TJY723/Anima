import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ChevronDown, Lock, LockOpen, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api, type Character, type Persona } from "../api";
import { readable, useApp } from "../store";
import { Reveal } from "../motion";
import { Callout, CharMark, Empty, ErrorNote, NsTag, mono, pill, useAction } from "../bits";
import { IMP_NAMES, NS_KIND, fmtTime, toDots, tone } from "../labels";

type FieldDef = { key: keyof Persona & string; label: string; list?: boolean; hint?: string; more?: boolean };
const FIELDS: FieldDef[] = [
  { key: "name", label: "名称" },
  { key: "description", label: "人物描述", hint: "外貌、身份、与你的关系" },
  { key: "personality", label: "性格" },
  { key: "speaking_style", label: "说话方式", hint: "私聊时作为表达偏好，导出酒馆卡时并入性格" },
  { key: "background", label: "背景设定", hint: "导出酒馆卡时并入人物描述" },
  { key: "scenario", label: "场景" },
  { key: "first_mes", label: "开场白" },
  { key: "alternate_greetings", label: "备选开场白", list: true, hint: "每行一条", more: true },
  { key: "mes_example", label: "示例对话", more: true },
  { key: "system_prompt", label: "系统提示词", more: true },
  { key: "post_history_instructions", label: "历史后指令", more: true },
  { key: "creator_notes", label: "作者备注", more: true },
  { key: "tags", label: "标签", list: true, hint: "用逗号分隔", more: true },
];
const toText = (f: FieldDef, v: unknown) => (Array.isArray(v) ? v.join(f.key === "tags" ? ", " : "\n") : typeof v === "string" ? v : "");
const fromText = (f: FieldDef, s: string) => (f.list ? s.split(f.key === "tags" ? /[,，]/ : /\n/).map((x) => x.trim()).filter(Boolean) : s);
const AUTHOR: Record<string, string> = { user: "你", dreaming: "梦境整理", import: "导入", system: "系统" };

function useCounts(c: Character) {
  const { mems } = useApp();
  return useMemo(() => {
    const can = readable(c);
    const list = mems.filter((m) => can.has(m.namespace_id));
    return { list, mine: list.filter((m) => m.namespace_id === c.character_namespace_id || m.namespace_id === c.self_namespace_id) };
  }, [mems, c]);
}

export function CharacterList() {
  const { chars, go, charColor, dark } = useApp();
  return (
    <div className="mx-auto w-full max-w-[1000px] px-5 pb-24 pt-7 md:px-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-light leading-tight tracking-[-0.02em]">角色档案</h1>
          <p className="mt-1.5 max-w-[600px] text-[14px] text-muted-foreground">每个角色的人格、版本和读取权限。角色之间的专属记忆默认互不可见。</p>
        </div>
        <button onClick={() => go("characters/new")} className={cn(pill, "bg-foreground text-background")}><Plus />新建角色</button>
      </div>
      {chars.length === 0 ? (
        <Empty title="还没有角色" className="mt-6">新建一个角色后，会自动生成它的“专属”和“角色设定”两个记忆空间。</Empty>
      ) : (
        <ul className="mt-6 border-t">
          {chars.map((c, i) => <Reveal key={c.id} i={i} as="li"><Row c={c} color={tone(charColor(c.id), dark)} onOpen={() => go(`characters/${c.id}`)} /></Reveal>)}
        </ul>
      )}
    </div>
  );
}

function Row({ c, color, onOpen }: { c: Character; color: string; onOpen: () => void }) {
  const { list, mine } = useCounts(c);
  return (
    <button onClick={onOpen} className="group grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 border-b py-4 text-left">
      <CharMark name={c.name} color={color} size={40} />
      <span className="min-w-0">
        <span className="text-[17px]">{c.name}</span>
        <span className="mt-0.5 block truncate text-[13.5px] text-muted-foreground">{String(c.persona.description || c.persona.personality || "还没有填写人物描述")}</span>
        <span className={cn(mono, "mt-1.5 flex flex-wrap gap-x-4 text-muted-foreground")}><span>能读 {list.length}</span><span>专属 {mine.length}</span><span>人格 v{c.persona_version}</span><span>锁定 {c.locked_fields.length} 项</span></span>
      </span>
      <ArrowRight className="size-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
    </button>
  );
}

function Sec({ title, desc, children, right, i = 0, className }: { title: string; desc?: string; children: ReactNode; right?: ReactNode; i?: number; className?: string }) {
  return (
    <Reveal i={i} as="section" className={cn("mt-10", className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b pb-2.5">
        <div><h2 className="text-[18px] font-light tracking-[-0.01em]">{title}</h2>{desc && <p className="mt-1 text-[13px] text-muted-foreground">{desc}</p>}</div>
        {right}
      </div>
      {children}
    </Reveal>
  );
}

export function CharacterPage({ id }: { id: string }) {
  const { chars, go, charColor, dark } = useApp();
  if (id === "new") return <CreateCharacter />;
  const c = chars.find((x) => x.id === id);
  if (!c) return <div className="mx-auto max-w-[1000px] px-5 pt-12 text-muted-foreground md:px-10">找不到这个角色，它可能已被归档。<button onClick={() => go("characters")} className="ml-2 text-primary hover:underline">回到角色档案</button></div>;
  return <CharacterBody key={c.id} c={c} color={tone(charColor(c.id), dark)} />;
}

function CharacterBody({ c, color }: { c: Character; color: string }) {
  const { go, setPeek } = useApp();
  const { list, mine } = useCounts(c);
  const top = [...list].sort((a, b) => b.importance - a.importance || b.created_at.localeCompare(a.created_at)).slice(0, 6);
  return (
    <div className="pb-24">
      <div className="mx-auto max-w-[1200px] px-5 pt-7 md:px-10">
        <button onClick={() => go("characters")} className={cn(mono, "text-faint hover:text-foreground")}>← 角色档案</button>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
          <CharMark name={c.name} color={color} size={44} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[28px] font-light leading-tight tracking-[-0.02em]">{c.name}</h1>
            <div className={cn(mono, "mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground")}>
              <span>能读 {list.length} 条</span><span>专属 {mine.length} 条</span><span>人格 v{c.persona_version}</span><span>建档 {fmtTime(c.history?.[0]?.created_at, false)}</span>
            </div>
          </div>
          <button onClick={() => go(`home/${c.id}`)} className={cn(pill, "border hover:bg-hover max-sm:w-full max-sm:justify-center")}>打开灵魂工作台<ArrowRight /></button>
        </div>
      </div>
      <div className="mx-auto grid max-w-[1200px] gap-x-12 px-5 md:px-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <PersonaEditor c={c} />
          <History c={c} />
        </div>
        <div className="min-w-0">
          <Sec title={`${c.name}能读到的重要记忆`} i={1} className="mt-8" right={<button onClick={() => go("recall")} className="text-[13px] text-primary hover:underline">以它的视角召回 →</button>}>
            {top.length ? (
              <ol className="flex flex-col">
                {top.map((m, i) => (
                  <li key={m.id} className="border-b py-3 last:border-0">
                    <button onClick={() => setPeek(m.id)} className="grid w-full grid-cols-[24px_1fr] gap-x-2 text-left">
                      <span className={cn(mono, "pt-0.5 text-faint")}>{String(i + 1).padStart(2, "0")}</span>
                      <span className="text-[14.5px] leading-snug hover:underline">{m.content}</span>
                    </button>
                    <div className={cn(mono, "mt-1.5 flex gap-3 pl-[32px] text-muted-foreground")}><span>{m.namespace_title}</span><span>{IMP_NAMES[toDots(m.importance)]}</span>{!!m.pinned && <span>常驻</span>}</div>
                  </li>
                ))}
              </ol>
            ) : <p className="py-2 text-[13.5px] text-muted-foreground">它目前读不到任何记忆。在下面打开读取权限，或往它的专属空间里添加记忆。</p>}
          </Sec>
          <Access c={c} />
        </div>
      </div>
    </div>
  );
}

function PersonaEditor({ c }: { c: Character }) {
  const { reload } = useApp();
  const initial = () => Object.fromEntries(FIELDS.map((f) => [f.key, toText(f, c.persona[f.key])]));
  const [form, setForm] = useState<Record<string, string>>(initial);
  const [reason, setReason] = useState("");
  const [more, setMore] = useState(() => FIELDS.some((f) => f.more && toText(f, c.persona[f.key])));
  const act = useAction();
  useEffect(() => setForm(initial()), [c.persona_version]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes: Persona = {};
  for (const f of FIELDS) if (form[f.key] !== toText(f, c.persona[f.key])) changes[f.key] = fromText(f, form[f.key]);
  const dirty = Object.keys(changes).length;
  const locked = new Set(c.locked_fields);
  const save = async () => { if (await act.run(() => api.patch<Character>(`/characters/${c.id}/persona`, { changes, reason }))) { setReason(""); await reload(); toast(`已保存为 v${c.persona_version + 1}`); } };
  const toggleLock = async (key: string) => {
    const fields = locked.has(key) ? c.locked_fields.filter((k) => k !== key) : [...c.locked_fields, key];
    if (await act.run(() => api.put<Character>(`/characters/${c.id}/persona/locks`, { fields }))) void reload();
  };
  return (
    <Sec title="人格" desc="直接修改文字，攒好后一起保存为新版本。锁定的条目以后不会被自动整理改写。" i={1} className="mt-8">
      <div className="flex flex-col">
        {FIELDS.filter((f) => !f.more || more).map((f) => {
          const changed = form[f.key] !== toText(f, c.persona[f.key]);
          return (
            <div key={f.key} className="grid gap-1 border-b border-dashed py-3 last:border-0 sm:grid-cols-[88px_1fr_auto] sm:gap-4">
              <label htmlFor={`pf-${f.key}`} className={cn(mono, "pt-1.5 text-muted-foreground", changed && "text-primary")}>{f.label}{changed && " ·"}</label>
              <div>
                <textarea id={`pf-${f.key}`} value={form[f.key]} rows={1} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} placeholder="（空）"
                  className="w-full resize-none rounded-md bg-transparent px-1.5 py-0.5 text-[15px] leading-relaxed outline-none [field-sizing:content] placeholder:text-faint hover:bg-hover focus:bg-hover" />
                {f.hint && <p className="px-1.5 text-[12px] text-faint">{f.hint}</p>}
              </div>
              <button onClick={() => void toggleLock(f.key)} disabled={act.busy} title={locked.has(f.key) ? "已锁定：自动整理不能修改这一项。点击解锁" : "点击锁定：自动整理将不能修改这一项"}
                className={cn("flex h-7 items-center gap-1 self-start justify-self-start rounded-full px-2.5 text-[12px]", locked.has(f.key) ? "bg-[var(--tag-blue)] text-[var(--tag-blue-fg)]" : "text-faint hover:bg-hover")}>
                {locked.has(f.key) ? <><Lock className="size-3.5" />已锁定</> : <><LockOpen className="size-3.5" />未锁定</>}
              </button>
            </div>
          );
        })}
      </div>
      {!more && <button onClick={() => setMore(true)} className="mt-2 flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"><ChevronDown className="size-3.5" />显示更多字段（示例对话、系统提示词、标签……）</button>}
      <ErrorNote error={act.error} />
      {dirty > 0 && (
        <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-2xl border bg-popover p-2 shadow-[0_8px_30px_rgba(15,15,15,.14)]">
          <span className="px-2 text-[13px] text-primary">改了 {dirty} 项</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="修改原因（可选，记入版本历史）" aria-label="修改原因" className="h-8 min-w-[160px] flex-1 rounded-md border bg-transparent px-2.5 text-[13.5px] outline-none focus:border-primary/50" />
          <Button variant="ghost" size="sm" disabled={act.busy} onClick={() => setForm(initial())}>还原</Button>
          <Button size="sm" disabled={act.busy} onClick={() => void save()}>保存为 v{c.persona_version + 1}</Button>
        </div>
      )}
    </Sec>
  );
}

function History({ c }: { c: Character }) {
  const { reload } = useApp();
  const [view, setView] = useState<{ version: number; fields: Persona } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const act = useAction();
  const open = async (v: number) => { setConfirm(false); const r = await act.run(() => api.get<{ version: number; fields: Persona }>(`/characters/${c.id}/persona/versions/${v}`)); if (r) setView(r); };
  const rollback = async (v: number) => { if (await act.run(() => api.post<Character>(`/characters/${c.id}/persona/rollback`, { version: v }))) { setView(null); setConfirm(false); await reload(); toast(`已用 v${v} 的内容创建 v${c.persona_version + 1}`); } };
  const hist = [...(c.history ?? [])].reverse();
  return (
    <Sec title={`版本历史 · ${hist.length}`} desc="每次保存都是一个新版本。回滚不会删掉任何版本，而是把旧内容另存为新版本。" i={2}>
      <ul className="flex flex-col">
        {hist.map((h) => (
          <li key={h.version} className={cn("border-b py-2.5 last:border-0", view?.version === h.version && "bg-hover/50")}>
            <button onClick={() => void open(h.version)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-1 text-left text-[13.5px]">
              <span className="font-mono text-[12px] text-foreground">v{h.version}</span>
              <span className="text-muted-foreground">{fmtTime(h.created_at)} · {AUTHOR[h.author] ?? h.author}{h.reason ? ` · ${h.reason}` : ""}</span>
              <span className="ml-auto text-[12px] text-faint">{h.version === c.persona_version ? "当前" : "查看"}</span>
            </button>
          </li>
        ))}
      </ul>
      <ErrorNote error={act.error} />
      {view && (
        <div className="mt-3 rounded-2xl border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-[15px]">v{view.version} 的人格</h3>
            {view.version !== c.persona_version && (!confirm
              ? <Button size="sm" variant="outline" onClick={() => setConfirm(true)}><RotateCcw />回滚到 v{view.version}</Button>
              : <span className="flex items-center gap-2 text-[13px]">以 v{view.version} 的内容创建 v{c.persona_version + 1}？<Button size="sm" disabled={act.busy} onClick={() => void rollback(view.version)}>确定</Button><Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>取消</Button></span>)}
            <Button size="sm" variant="ghost" onClick={() => setView(null)}>收起</Button>
          </div>
          <dl className="mt-3 flex flex-col gap-2">
            {FIELDS.filter((f) => toText(f, view.fields[f.key])).map((f) => (
              <div key={f.key} className="grid gap-1 sm:grid-cols-[88px_1fr] sm:gap-4"><dt className={cn(mono, "pt-0.5 text-muted-foreground")}>{f.label}</dt><dd className="whitespace-pre-wrap text-[14px]">{toText(f, view.fields[f.key])}</dd></div>
            ))}
          </dl>
        </div>
      )}
    </Sec>
  );
}

function Access({ c }: { c: Character }) {
  const { namespaces, reload, overview } = useApp();
  const act = useAction();
  const grantOf = (nsId: string) => c.grants?.find((g) => g.namespace_id === nsId);
  const set = async (nsId: string, read: boolean, write: boolean) => {
    if (await act.run(() => api.put("/grants", { principal_id: c.id, namespace_id: nsId, read: read || write, write, propose: write }))) void reload();
  };
  const own = (id: string) => id === c.character_namespace_id || id === c.self_namespace_id;
  const sorted = namespaces.filter(n => own(n.id) || n.kind === "global" || (n.kind === "project" && n.owner_principal_id === overview.owner_id)).sort((a, b) => Number(own(b.id)) - Number(own(a.id)) || Number(b.kind === "global") - Number(a.kind === "global"));
  return (
    <Sec title="权限" desc="立即生效：关掉“读取”后，下一次召回就看不到这个空间的任何记忆。你始终能看到全部空间。" i={2}>
      <ErrorNote error={act.error} />
      <ul className="flex flex-col">
        {sorted.map((n) => {
          const g = grantOf(n.id);
          return (
            <li key={n.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b py-3 last:border-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[14.5px]"><span className="truncate">{n.title}</span><NsTag kind={n.kind} />{own(n.id) && <span className="text-[12px] text-faint">它自己的</span>}</div>
                <div className="mt-0.5 text-[12.5px] text-faint">{n.memory_count} 条记忆 · {NS_KIND[n.kind] ?? n.kind}空间</div>
              </div>
              <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">读取<Switch aria-label={`允许${c.name}读取“${n.title}”`} checked={!!g?.can_read} disabled={act.busy} onCheckedChange={(v) => void set(n.id, v, v && !!g?.can_write)} /></label>
              <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">写入<Switch aria-label={`允许${c.name}写入“${n.title}”`} checked={!!g?.can_write} disabled={act.busy} onCheckedChange={(v) => void set(n.id, v || !!g?.can_read, v)} /></label>
            </li>
          );
        })}
      </ul>
      <Callout className="mt-4">“写入”包含提议与读取。目前只有你在界面里写入记忆；角色通过连接写入的功能还没有实现。</Callout>
    </Sec>
  );
}

function CreateCharacter() {
  const { go, reload } = useApp();
  const [form, setForm] = useState<Record<string, string>>({ name: "" });
  const [shareGlobal, setShareGlobal] = useState(false);
  const act = useAction();
  const submit = async () => {
    const persona: Persona = {};
    for (const f of FIELDS) if (form[f.key]) persona[f.key] = fromText(f, form[f.key]);
    const c = await act.run(() => api.post<Character>("/characters", { name: form.name.trim(), persona, share_global: shareGlobal }));
    if (c) { await reload(); go(`characters/${c.id}`); toast(`已创建“${c.name}”`); }
  };
  return (
    <div className="mx-auto w-full max-w-[760px] px-5 pb-24 pt-7 md:px-10">
      <button onClick={() => go("characters")} className={cn(mono, "text-faint hover:text-foreground")}>← 角色档案</button>
      <h1 className="mt-3 text-[28px] font-light leading-tight tracking-[-0.02em]">新建角色</h1>
      <p className="mt-1.5 text-[14px] text-muted-foreground">创建后会自动生成它的“专属”和“角色设定”两个记忆空间，人格保存为 v1。</p>
      <form className="mt-6 flex flex-col" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {FIELDS.filter((f) => !f.more).map((f) => (
          <div key={f.key} className="grid gap-1 border-b border-dashed py-3 sm:grid-cols-[96px_1fr] sm:gap-4">
            <label htmlFor={`nf-${f.key}`} className={cn(mono, "pt-1.5 text-muted-foreground")}>{f.label}{f.key === "name" && " *"}</label>
            <div>
              <textarea id={`nf-${f.key}`} rows={1} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} autoFocus={f.key === "name"} placeholder={f.key === "name" ? "必填" : "（可以以后再填）"}
                className="w-full resize-none rounded-md bg-transparent px-1.5 py-0.5 text-[15px] leading-relaxed outline-none [field-sizing:content] placeholder:text-faint hover:bg-hover focus:bg-hover" />
              {f.hint && <p className="px-1.5 text-[12px] text-faint">{f.hint}</p>}
            </div>
          </div>
        ))}
        <label className="mt-4 flex items-start gap-3 text-[14px]"><Switch checked={shareGlobal} onCheckedChange={setShareGlobal} className="mt-0.5" /><span>允许读取公用记忆<span className="block text-[12.5px] text-muted-foreground">公用空间里是关于现实中的你的事，例如学业、偏好。以后可以在权限里改。</span></span></label>
        <ErrorNote error={act.error} />
        <div className="mt-6 flex gap-2">
          <button type="submit" disabled={!form.name?.trim() || act.busy} className={cn(pill, "bg-foreground text-background")}>创建角色</button>
          <button type="button" onClick={() => go("characters")} className={cn(pill, "border hover:bg-hover")}>取消</button>
        </div>
      </form>
    </div>
  );
}

