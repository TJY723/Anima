import { useState } from "react";
import { api, type Character, type Memory, type Namespace, type Overview } from "../api";
import { go } from "../App";
import {
  Chip, ConfirmButton, EPISTEMIC, Empty, ErrorNote, NS_KIND, StatusChips, TEMPORAL, fmtTime, realmLabel,
  useAction, useLoad,
} from "../ui";

export default function Memories({ query }: { query: URLSearchParams }) {
  const tab = query.get("tab") === "recall" ? "recall" : "browse";
  const nsFilter = query.get("ns") ?? "";
  const namespaces = useLoad(() => api.get<Namespace[]>("/namespaces"), []);
  const setQuery = (patch: Record<string, string>) => {
    const next = new URLSearchParams(query);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    go(`memories?${next.toString()}`);
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1>记忆库</h1>
        <div className="tabs">
          <button className={`tab ${tab === "browse" ? "active" : ""}`} onClick={() => setQuery({ tab: "" })}>浏览与编辑</button>
          <button className={`tab ${tab === "recall" ? "active" : ""}`} onClick={() => setQuery({ tab: "recall" })}>召回测试</button>
        </div>
      </header>
      {tab === "browse" ? (
        <Browse namespaces={namespaces.data ?? []} nsFilter={nsFilter} setNs={(ns) => setQuery({ ns })}
          onChanged={() => void namespaces.reload()} />
      ) : (
        <RecallTest />
      )}
    </div>
  );
}

function Browse({ namespaces, nsFilter, setNs, onChanged }: {
  namespaces: Namespace[]; nsFilter: string; setNs: (ns: string) => void; onChanged: () => void;
}) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useLoad(() => api.get<Memory[]>("/memories", { namespace_id: nsFilter, q: term, limit: 200 }), [nsFilter, term]);
  const refresh = () => { void list.reload(); onChanged(); };
  const total = namespaces.reduce((s, n) => s + n.memory_count, 0);
  return (
    <div className="page-split inner">
      <aside className="subnav">
        <ul className="list">
          <li>
            <button className={`list-link ${!nsFilter ? "active" : ""}`} onClick={() => setNs("")}>
              <span className="grow">全部空间</span><span className="muted">{total}</span>
            </button>
          </li>
          {namespaces.map((n) => (
            <li key={n.id}>
              <button className={`list-link ${nsFilter === n.id ? "active" : ""}`} onClick={() => setNs(n.id)}>
                <span className="grow">{n.title}</span>
                <Chip tone={n.kind === "global" ? "blue" : n.kind === "character_self" ? "violet" : "neutral"}>{NS_KIND[n.kind]}</Chip>
                <span className="muted">{n.memory_count}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="detail">
        <div className="row gap">
          <form className="grow row gap" onSubmit={(e) => { e.preventDefault(); setTerm(search.trim()); }}>
            <input className="grow" placeholder="搜索记忆内容（中文可直接输入）" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button className="btn">搜索</button>
            {term && <button type="button" className="btn btn-ghost" onClick={() => { setSearch(""); setTerm(""); }}>清除</button>}
          </form>
          <button className="btn btn-primary" onClick={() => { setAdding(true); setSelected(null); }}>添加记忆</button>
        </div>
        {adding && (
          <AddMemory namespaces={namespaces} defaultNs={nsFilter} onDone={(m) => { setAdding(false); if (m) { refresh(); setSelected(m.id); } }} />
        )}
        <ErrorNote error={list.error} />
        <div className="grid-detail">
          <div>
            {list.data && list.data.length === 0 && (
              <Empty title={term ? "没有匹配的记忆" : "这里还没有记忆"}>
                {term ? "换个说法试试。" : "可以手动添加。自动从聊天中提取记忆的功能尚未实现。"}
              </Empty>
            )}
            <ul className="memory-list">
              {list.data?.map((m) => (
                <li key={m.id} className={`memory ${selected === m.id ? "active" : ""} ${m.temporal === "expired" ? "expired" : ""}`}
                  onClick={() => { setSelected(m.id); setAdding(false); }}>
                  <div className="memory-content">{m.content}</div>
                  <div className="memory-meta">
                    <span className="muted small">{m.namespace_title}</span>
                    <StatusChips m={m} />
                    {m.score !== undefined && <span className="muted small">相关度 {m.score}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {selected && <MemoryDetail key={selected} id={selected} onChanged={refresh} onDeleted={() => { setSelected(null); refresh(); }} />}
        </div>
      </section>
    </div>
  );
}

const KINDS = ["fact", "preference", "event", "agreement", "relationship", "profile", "plan"];
const KIND_LABEL: Record<string, string> = {
  fact: "事实", preference: "偏好", event: "事件", agreement: "约定", relationship: "关系", profile: "画像", plan: "计划",
};

function AddMemory({ namespaces, defaultNs, onDone }: { namespaces: Namespace[]; defaultNs: string; onDone: (m?: Memory) => void }) {
  const [f, setF] = useState({
    namespace_id: defaultNs || namespaces.find((n) => n.kind === "global")?.id || "",
    content: "", kind: "fact", realm: "", world: "", epistemic: "user_confirmed", temporal: "timeless",
    importance: 0.5, pinned: false,
  });
  const act = useAction();
  const ns = namespaces.find((n) => n.id === f.namespace_id);
  const defaultRealm = ns?.kind === "character_self" ? "character_self" : "reality";
  const realm = f.realm || defaultRealm;
  const submit = async () => {
    const m = await act.run(() => api.post<Memory>("/memories", {
      namespace_id: f.namespace_id, content: f.content, kind: f.kind,
      realm: realm === "fiction" ? `fiction:${f.world.trim()}` : realm,
      epistemic: f.epistemic, temporal: f.temporal, importance: f.importance, pinned: f.pinned,
    }));
    if (m) onDone(m);
  };
  return (
    <div className="card">
      <h3>添加记忆</h3>
      <label className="field">
        <span className="field-label">内容</span>
        <textarea rows={3} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />
      </label>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">记忆空间</span>
          <select value={f.namespace_id} onChange={(e) => setF({ ...f, namespace_id: e.target.value, realm: "" })}>
            {namespaces.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">类型</span>
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">属于</span>
          <select value={realm} onChange={(e) => setF({ ...f, realm: e.target.value })}>
            <option value="reality">现实</option>
            <option value="character_self">角色自我（设定内）</option>
            <option value="fiction">虚构世界…</option>
          </select>
        </label>
        {realm === "fiction" && (
          <label className="field">
            <span className="field-label">世界名称</span>
            <input value={f.world} onChange={(e) => setF({ ...f, world: e.target.value })} />
          </label>
        )}
        <label className="field">
          <span className="field-label">可信度</span>
          <select value={f.epistemic} onChange={(e) => setF({ ...f, epistemic: e.target.value })}>
            {Object.entries(EPISTEMIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">时间状态</span>
          <select value={f.temporal} onChange={(e) => setF({ ...f, temporal: e.target.value })}>
            {Object.entries(TEMPORAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">重要度 {f.importance.toFixed(1)}</span>
          <input type="range" min={0} max={1} step={0.1} value={f.importance}
            onChange={(e) => setF({ ...f, importance: Number(e.target.value) })} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />
        常驻（每次对话都带上）
      </label>
      <ErrorNote error={act.error} />
      <div className="row gap">
        <button className="btn btn-primary" disabled={!f.content.trim() || act.busy || (realm === "fiction" && !f.world.trim())} onClick={submit}>保存</button>
        <button className="btn btn-ghost" onClick={() => onDone()}>取消</button>
      </div>
    </div>
  );
}

function MemoryDetail({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const { data: m, error, setData } = useLoad(() => api.get<Memory>(`/memories/${id}`), [id]);
  const [edit, setEdit] = useState<{ content: string; epistemic: string; temporal: string; pinned: boolean } | null>(null);
  const act = useAction();
  if (error) return <div className="card"><ErrorNote error={error} /></div>;
  if (!m) return <div className="card muted">加载中…</div>;
  const save = async () => {
    if (!edit) return;
    const changes: Record<string, unknown> = {};
    if (edit.content !== m.content) changes.content = edit.content;
    if (edit.epistemic !== m.epistemic) changes.epistemic = edit.epistemic;
    if (edit.temporal !== m.temporal) changes.temporal = edit.temporal;
    if (Number(edit.pinned) !== m.pinned) changes.pinned = edit.pinned;
    if (!Object.keys(changes).length) return setEdit(null);
    const next = await act.run(() => api.patch<Memory>(`/memories/${m.id}`, { changes }));
    if (next) { setData(next); setEdit(null); onChanged(); }
  };
  const lock = async () => {
    const next = await act.run(() => api.put<Memory>(`/memories/${m.id}/lock`, { locked: !m.locked }));
    if (next) { setData(next); onChanged(); }
  };
  const remove = async () => {
    if (await act.run(() => api.del(`/memories/${m.id}`))) onDeleted();
  };
  return (
    <div className="card memory-detail">
      {edit ? (
        <>
          <textarea rows={4} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
          <div className="form-grid">
            <label className="field">
              <span className="field-label">可信度</span>
              <select value={edit.epistemic} onChange={(e) => setEdit({ ...edit, epistemic: e.target.value })}>
                {Object.entries(EPISTEMIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">时间状态</span>
              <select value={edit.temporal} onChange={(e) => setEdit({ ...edit, temporal: e.target.value })}>
                {Object.entries(TEMPORAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={edit.pinned} onChange={(e) => setEdit({ ...edit, pinned: e.target.checked })} />常驻
          </label>
          <div className="row gap">
            <button className="btn btn-primary" disabled={act.busy || !edit.content.trim()} onClick={save}>保存为 v{m.current_version + 1}</button>
            <button className="btn btn-ghost" onClick={() => setEdit(null)}>取消</button>
          </div>
        </>
      ) : (
        <>
          <p className="memory-big">{m.content}</p>
          <div className="row wrap gap-sm"><StatusChips m={m} /></div>
          <div className="row gap">
            <button className="btn" onClick={() => setEdit({ content: m.content, epistemic: m.epistemic, temporal: m.temporal, pinned: !!m.pinned })}>编辑</button>
            <button className="btn" onClick={lock}>{m.locked ? "解除锁定" : "锁定"}</button>
            <span className="grow" />
            <ConfirmButton label="删除" confirmLabel="移入回收站？" onConfirm={() => void remove()} />
          </div>
        </>
      )}
      <ErrorNote error={act.error} />
      <dl className="kv">
        <div><dt>空间</dt><dd>{m.namespace_title ?? m.namespace_id}</dd></div>
        <div><dt>类型</dt><dd>{KIND_LABEL[m.kind] ?? m.kind}</dd></div>
        <div><dt>属于</dt><dd>{realmLabel(m.realm)}</dd></div>
        <div><dt>重要度 / 活跃度</dt><dd>{m.importance} / {m.activation}</dd></div>
        <div><dt>创建</dt><dd>{fmtTime(m.created_at)}</dd></div>
        <div><dt>来源</dt><dd>{m.sources?.length ? m.sources.map((s) => `${s.source_kind === "manual" ? "手动添加" : s.source_kind}`).join("、") : "—"}</dd></div>
        <div><dt>谁能读取</dt><dd>你{m.readers?.length ? "、" + m.readers.map((r) => r.principal_name).join("、") : "（没有角色被授权）"}</dd></div>
      </dl>
      <h3>版本历史</h3>
      <ul className="timeline">
        {[...(m.history ?? [])].reverse().map((h) => (
          <li key={h.version}>
            <div><strong>v{h.version}</strong> <span className="muted small">{fmtTime(h.created_at)} · {h.author_kind === "automation" ? "自动整理" : "你"}{h.reason ? ` · ${h.reason}` : ""}</span></div>
            <div className="small">{h.snapshot.content}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RecallTest() {
  const chars = useLoad(() => api.get<Character[]>("/characters"), []);
  const ov = useLoad(() => api.get<Overview>("/overview"), []);
  const [who, setWho] = useState("");
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ hits: Memory[]; readable_namespaces: string[] } | null>(null);
  const act = useAction();
  const principal = who || chars.data?.[0]?.id || "";
  const run = async () => {
    const r = await act.run(() => api.post<{ hits: Memory[]; readable_namespaces: string[] }>("/recall",
      { as_principal_id: principal, query: text, limit: 10 }));
    if (r) setResult(r);
  };
  return (
    <div className="card">
      <p className="muted small">以某个身份提问，看看它能召回哪些记忆、为什么召回。权限在排序之前过滤，没有授权的空间不会出现在结果里。</p>
      <form className="row gap" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <select value={principal} onChange={(e) => { setWho(e.target.value); setResult(null); }}>
          {chars.data?.map((c) => <option key={c.id} value={c.id}>以「{c.name}」的身份</option>)}
          {ov.data && <option value={ov.data.owner_id}>以「我」（主人，可见全部）的身份</option>}
        </select>
        <input className="grow" placeholder="例如：还记得我们的约定吗" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary" disabled={!principal || !text.trim() || act.busy}>召回</button>
      </form>
      <ErrorNote error={act.error} />
      {result && (
        <div className="recall">
          <div className="muted small">可读取 {result.readable_namespaces.length} 个空间 · 命中 {result.hits.length} 条</div>
          {result.hits.length === 0 && <Empty title="没有召回任何记忆">这个身份可读的空间里没有相关内容。</Empty>}
          <ol className="memory-list">
            {result.hits.map((h) => (
              <li key={h.id} className="memory">
                <div className="memory-content">{h.content}</div>
                <div className="memory-meta">
                  <StatusChips m={h} />
                </div>
                <div className="why">
                  为什么召回：来自「{String(h.explanation?.namespace)}」（{NS_KIND[String(h.explanation?.namespace_kind)]}空间）·
                  字面重合 {String(h.explanation?.lexical_overlap)} · 重要度 {String(h.explanation?.importance)} · 得分 {h.score}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
