import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Lock, LockOpen, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api, type Character, type Persona } from "../api";
import { useApp } from "../store";
import { Block, Callout, ErrorNote, mono, NsTag, useAction } from "../bits";
import { NS_KIND, fmtTime } from "../labels";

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
const AUTHOR: Record<string, string> = { user: "你", dreaming: "自动整理", import: "导入", system: "系统" };

function Sec({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return <Block title={title} hint={desc}>{children}</Block>;
}

export default function CharacterCard({ c }: { c: Character }) {
  return <div className="split">
    <div><PersonaEditor c={c}/><History c={c}/></div>
    <aside><Access c={c}/></aside>
  </div>;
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
    <Sec title="人格" desc="直接修改文字，攒好后一起保存为新版本。锁定的条目以后不会被自动整理改写。">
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
    <Sec title={`版本历史 · ${hist.length}`} desc="每次保存都是一个新版本。回滚不会删掉任何版本，而是把旧内容另存为新版本。">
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
    <Sec title="权限" desc="立即生效：关掉“读取”后，下一次召回就看不到这个空间的任何记忆。你始终能看到全部空间。">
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
      <Callout className="mt-4">“写入”包含读取和提议新记忆。</Callout>
    </Sec>
  );
}
