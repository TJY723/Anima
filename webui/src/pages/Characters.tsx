import { useEffect, useState } from "react";
import { api, type Character, type Namespace, type Persona } from "../api";
import { go } from "../App";
import { Chip, ConfirmButton, Empty, ErrorNote, NS_KIND, fmtTime, useAction, useLoad } from "../ui";

type FieldDef = { key: keyof Persona & string; label: string; rows?: number; list?: boolean; hint?: string };

const FIELDS: FieldDef[] = [
  { key: "name", label: "名称", rows: 1 },
  { key: "description", label: "人物描述", rows: 4, hint: "外貌、身份、与你的关系" },
  { key: "personality", label: "性格", rows: 2 },
  { key: "speaking_style", label: "说话方式", rows: 2, hint: "导出酒馆卡时并入性格字段" },
  { key: "background", label: "背景设定", rows: 3, hint: "导出酒馆卡时并入人物描述" },
  { key: "scenario", label: "场景", rows: 2 },
  { key: "first_mes", label: "开场白", rows: 3 },
  { key: "alternate_greetings", label: "备选开场白", rows: 3, list: true, hint: "每行一条" },
  { key: "mes_example", label: "示例对话", rows: 4 },
  { key: "system_prompt", label: "系统提示词", rows: 3 },
  { key: "post_history_instructions", label: "历史后指令", rows: 2 },
  { key: "creator_notes", label: "作者备注", rows: 2 },
  { key: "tags", label: "标签", rows: 1, list: true, hint: "用逗号分隔" },
];

const toText = (f: FieldDef, v: unknown) =>
  Array.isArray(v) ? v.join(f.key === "tags" ? ", " : "\n") : typeof v === "string" ? v : "";
const fromText = (f: FieldDef, s: string) =>
  f.list ? s.split(f.key === "tags" ? /[,，]/ : /\n/).map((x) => x.trim()).filter(Boolean) : s;

export default function Characters({ id }: { id?: string }) {
  const list = useLoad(() => api.get<Character[]>("/characters"), []);
  return (
    <div className="page page-split">
      <aside className="subnav">
        <div className="subnav-head">
          <h1>角色档案</h1>
          <a className="btn btn-primary btn-sm" href="#/characters/new">新建</a>
        </div>
        <ErrorNote error={list.error} />
        <ul className="list">
          {list.data?.map((c) => (
            <li key={c.id}>
              <a href={`#/characters/${c.id}`} className={`list-link ${c.id === id ? "active" : ""}`}>
                <span className="avatar">{c.name.slice(0, 1)}</span>
                <span className="grow">{c.name}</span>
                <span className="muted">v{c.persona_version}</span>
              </a>
            </li>
          ))}
        </ul>
        {list.data?.length === 0 && <p className="muted pad">还没有角色。</p>}
      </aside>
      <section className="detail">
        {id === "new" ? (
          <CreateCharacter onCreated={(c) => { void list.reload(); go(`characters/${c.id}`); }} />
        ) : id ? (
          <CharacterDetail key={id} id={id} onChanged={() => void list.reload()} />
        ) : (
          <Empty title="选择一个角色，或新建一个">
            每个角色有自己的专属记忆与自我记忆，并可被授权读取公用记忆。
          </Empty>
        )}
      </section>
    </div>
  );
}

function CreateCharacter({ onCreated }: { onCreated: (c: Character) => void }) {
  const [form, setForm] = useState<Record<string, string>>({ name: "" });
  const [shareGlobal, setShareGlobal] = useState(true);
  const act = useAction();
  const submit = async () => {
    const persona: Persona = {};
    for (const f of FIELDS) if (form[f.key]) persona[f.key] = fromText(f, form[f.key]);
    const c = await act.run(() =>
      api.post<Character>("/characters", { name: form.name, persona, share_global: shareGlobal }));
    if (c) onCreated(c);
  };
  return (
    <div className="card">
      <h2>新建角色</h2>
      {FIELDS.slice(0, 7).map((f) => (
        <label key={f.key} className="field">
          <span className="field-label">{f.label}{f.key === "name" && " *"}</span>
          {f.rows === 1 ? (
            <input value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          ) : (
            <textarea rows={f.rows} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          )}
          {f.hint && <span className="field-hint">{f.hint}</span>}
        </label>
      ))}
      <label className="check">
        <input type="checkbox" checked={shareGlobal} onChange={(e) => setShareGlobal(e.target.checked)} />
        允许读取「公用记忆」（你的现实信息，例如学业、偏好）
      </label>
      <ErrorNote error={act.error} />
      <div className="row gap">
        <button className="btn btn-primary" disabled={!form.name?.trim() || act.busy} onClick={submit}>创建</button>
        <a className="btn btn-ghost" href="#/characters">取消</a>
      </div>
      <p className="muted small">创建后会自动生成该角色的「专属记忆」与「自我记忆」两个空间，人格保存为 v1。</p>
    </div>
  );
}

function CharacterDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: c, error, setData } = useLoad(() => api.get<Character>(`/characters/${id}`), [id]);
  const [tab, setTab] = useState<"persona" | "history" | "access">("persona");
  if (error) return <ErrorNote error={error} />;
  if (!c) return <p className="muted pad">加载中…</p>;
  const update = (next: Character) => { setData(next); onChanged(); };
  return (
    <div>
      <header className="detail-head">
        <span className="avatar avatar-lg">{c.name.slice(0, 1)}</span>
        <div className="grow">
          <h2 className="title">{c.name}</h2>
          <div className="muted small">人格 v{c.persona_version} · {c.id}</div>
        </div>
        <a className="btn" href={`#/memories?ns=${c.character_namespace_id}`}>查看专属记忆</a>
      </header>
      <div className="tabs">
        {([["persona", "人格"], ["history", `版本历史（${c.history?.length ?? 0}）`], ["access", "记忆权限"]] as const).map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === "persona" && <PersonaEditor c={c} onSaved={update} />}
      {tab === "history" && <PersonaHistory c={c} onRolledBack={(n) => { update(n); setTab("persona"); }} />}
      {tab === "access" && <AccessEditor c={c} onChanged={update} />}
    </div>
  );
}

function PersonaEditor({ c, onSaved }: { c: Character; onSaved: (c: Character) => void }) {
  const initial = () => Object.fromEntries(FIELDS.map((f) => [f.key, toText(f, c.persona[f.key])]));
  const [form, setForm] = useState<Record<string, string>>(initial);
  const [reason, setReason] = useState("");
  const act = useAction();
  useEffect(() => setForm(initial()), [c.persona_version]);

  const changes: Persona = {};
  for (const f of FIELDS)
    if (form[f.key] !== toText(f, c.persona[f.key])) changes[f.key] = fromText(f, form[f.key]);
  const dirty = Object.keys(changes).length > 0;
  const locked = new Set(c.locked_fields);

  const save = async () => {
    const next = await act.run(() => api.patch<Character>(`/characters/${c.id}/persona`, { changes, reason }));
    if (next) { setReason(""); onSaved(next); }
  };
  const toggleLock = async (key: string) => {
    const fields = locked.has(key) ? c.locked_fields.filter((k) => k !== key) : [...c.locked_fields, key];
    const next = await act.run(() => api.put<Character>(`/characters/${c.id}/persona/locks`, { fields }));
    if (next) onSaved(next);
  };

  return (
    <div className="card">
      {FIELDS.map((f) => (
        <label key={f.key} className={`field ${form[f.key] !== toText(f, c.persona[f.key]) ? "field-dirty" : ""}`}>
          <span className="field-label">
            {f.label}
            <button type="button" className={`lock ${locked.has(f.key) ? "on" : ""}`} disabled={act.busy}
              title={locked.has(f.key) ? "已锁定：自动整理不能修改此字段。点击解锁" : "点击锁定：自动整理将不能修改此字段"}
              onClick={(e) => { e.preventDefault(); void toggleLock(f.key); }}>
              {locked.has(f.key) ? "已锁定" : "锁定"}
            </button>
          </span>
          {f.rows === 1 ? (
            <input value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          ) : (
            <textarea rows={f.rows} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          )}
          {f.hint && <span className="field-hint">{f.hint}</span>}
        </label>
      ))}
      <div className="sticky-actions">
        <input className="grow" placeholder="修改原因（可选，会记入版本历史）" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn btn-ghost" disabled={!dirty || act.busy} onClick={() => setForm(initial())}>还原</button>
        <button className="btn btn-primary" disabled={!dirty || act.busy} onClick={save}>
          保存为 v{c.persona_version + 1}
        </button>
      </div>
      <ErrorNote error={act.error} />
    </div>
  );
}

function PersonaHistory({ c, onRolledBack }: { c: Character; onRolledBack: (c: Character) => void }) {
  const [view, setView] = useState<{ version: number; fields: Persona } | null>(null);
  const act = useAction();
  const open = async (v: number) => {
    const r = await act.run(() => api.get<{ version: number; fields: Persona }>(`/characters/${c.id}/persona/versions/${v}`));
    if (r) setView(r);
  };
  const rollback = async (v: number) => {
    const next = await act.run(() => api.post<Character>(`/characters/${c.id}/persona/rollback`, { version: v }));
    if (next) { setView(null); onRolledBack(next); }
  };
  const AUTHOR: Record<string, string> = { user: "你", dreaming: "梦境整理", import: "导入" };
  return (
    <div className="grid-2">
      <div className="card">
        <ul className="timeline">
          {[...(c.history ?? [])].reverse().map((h) => (
            <li key={h.version} className={h.version === c.persona_version ? "current" : ""}>
              <div className="row">
                <strong>v{h.version}</strong>
                {h.version === c.persona_version && <Chip tone="blue">当前</Chip>}
                <span className="grow" />
                <button className="btn btn-ghost btn-sm" onClick={() => open(h.version)}>查看</button>
              </div>
              <div className="muted small">{fmtTime(h.created_at)} · {AUTHOR[h.author] ?? h.author}{h.reason ? ` · ${h.reason}` : ""}</div>
            </li>
          ))}
        </ul>
      </div>
      <div className="card">
        {view ? (
          <>
            <div className="row">
              <h3 className="grow">v{view.version} 的人格</h3>
              {view.version !== c.persona_version && (
                <ConfirmButton label={`回滚到 v${view.version}`} confirmLabel={`以 v${view.version} 的内容创建 v${c.persona_version + 1}？`}
                  onConfirm={() => void rollback(view.version)} />
              )}
            </div>
            <dl className="kv">
              {FIELDS.filter((f) => view.fields[f.key]).map((f) => (
                <div key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>{toText(f, view.fields[f.key])}</dd>
                </div>
              ))}
            </dl>
            <p className="muted small">回滚不会删除任何版本，而是把旧内容另存为新版本。</p>
          </>
        ) : (
          <p className="muted">选择左侧的版本查看内容。</p>
        )}
        <ErrorNote error={act.error} />
      </div>
    </div>
  );
}

function AccessEditor({ c, onChanged }: { c: Character; onChanged: (c: Character) => void }) {
  const ns = useLoad(() => api.get<Namespace[]>("/namespaces"), []);
  const act = useAction();
  const grantOf = (nsId: string) => c.grants?.find((g) => g.namespace_id === nsId);
  const set = async (nsId: string, read: boolean, write: boolean) => {
    const ok = await act.run(() => api.put("/grants", { principal_id: c.id, namespace_id: nsId, read: read || write, write, propose: write }));
    if (ok) {
      const next = await act.run(() => api.get<Character>(`/characters/${c.id}`));
      if (next) onChanged(next);
    }
  };
  return (
    <div className="card">
      <p className="muted small">
        权限立即生效：取消「读取」后，这个角色在下一次召回时就看不到该空间的任何记忆。
        你（主人）始终可以查看全部空间。
      </p>
      <ErrorNote error={ns.error || act.error} />
      <table className="table">
        <thead>
          <tr><th>记忆空间</th><th>类型</th><th>条数</th><th>读取</th><th>写入</th></tr>
        </thead>
        <tbody>
          {ns.data?.map((n) => {
            const g = grantOf(n.id);
            const own = n.owner_principal_id === c.id;
            return (
              <tr key={n.id} className={own ? "row-own" : ""}>
                <td>{n.title}{own && <Chip tone="blue">本角色</Chip>}</td>
                <td>{NS_KIND[n.kind] ?? n.kind}</td>
                <td>{n.memory_count}</td>
                <td>
                  <input type="checkbox" aria-label={`读取 ${n.title}`} disabled={act.busy} checked={!!g?.can_read}
                    onChange={(e) => void set(n.id, e.target.checked, e.target.checked && !!g?.can_write)} />
                </td>
                <td>
                  <input type="checkbox" aria-label={`写入 ${n.title}`} disabled={act.busy} checked={!!g?.can_write}
                    onChange={(e) => void set(n.id, e.target.checked || !!g?.can_read, e.target.checked)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
