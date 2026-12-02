import { useState } from "react";
import { api, type Batch, type Character, type ImportPreview, type ImportResult } from "../api";
import { Chip, ConfirmButton, ErrorNote, FORMAT, ROLE, fmtTime, useAction, useLoad } from "../ui";

type Step = { upload_id: string; filename: string; size: number };

export default function Migrate() {
  const batches = useLoad(() => api.get<Batch[]>("/imports"), []);
  const chars = useLoad(() => api.get<Character[]>("/characters"), []);
  const [upload, setUpload] = useState<Step | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const act = useAction();

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setResult(null);
    const up = await act.run(() => api.upload(file));
    if (up) setUpload(up);
  };
  const nameOf = (id?: string) => chars.data?.find((c) => c.id === id)?.name;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>迁移中心</h1>
          <p className="lede">把其他平台的聊天记录带进来。原始记录不可修改，整批导入可以撤销；同一份记录重复导入不会产生重复。</p>
        </div>
      </header>

      <section className="card">
        <h2>导入聊天记录</h2>
        {!upload && (
          <label className={`drop ${act.busy ? "busy" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
            <input type="file" accept=".json,.jsonl,.txt,.zip,.md" onChange={(e) => void pick(e.target.files?.[0])} />
            <strong>{act.busy ? "上传中…" : "选择或拖入文件"}</strong>
            <span className="muted small">支持：ChatGPT 官方导出（conversations.json 或 .zip）· SillyTavern 聊天 .jsonl · 通用 JSON · 纯文本“说话人：内容”</span>
          </label>
        )}
        <ErrorNote error={act.error} />
        {upload && !result && (
          <ImportWizard upload={upload} characters={chars.data ?? []}
            onCancel={() => setUpload(null)}
            onDone={(r) => { setResult(r); setUpload(null); void batches.reload(); }} />
        )}
        {result && (
          <div className="note note-ok">
            导入完成：{result.conversations} 段对话，新增 {result.inserted} 条消息，重复跳过 {result.duplicates} 条
            {result.skipped ? `，按设置跳过 ${result.skipped} 条` : ""}。
            <a href="#/timeline"> 在时间线中查看 →</a>
            <div className="muted small">自动从这些对话中提取记忆的功能尚未实现；目前它们作为原始记录保存。</div>
          </div>
        )}
      </section>

      <section className="card">
        <h2>导入记录</h2>
        <ErrorNote error={batches.error} />
        {batches.data?.length === 0 && <p className="muted">还没有导入过。</p>}
        {!!batches.data?.length && (
          <table className="table">
            <thead>
              <tr><th>文件</th><th>格式</th><th>关联角色</th><th>新增</th><th>重复</th><th>现存</th><th>时间</th><th /></tr>
            </thead>
            <tbody>
              {batches.data.map((b) => (
                <BatchRow key={b.id} b={b} characterName={nameOf(b.stats.character_id)} onReverted={() => void batches.reload()} />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function BatchRow({ b, characterName, onReverted }: { b: Batch; characterName?: string; onReverted: () => void }) {
  const act = useAction();
  const revert = async () => {
    if (await act.run(() => api.post(`/imports/${b.id}/revert`))) onReverted();
  };
  return (
    <tr className={b.reverted_at ? "muted" : ""}>
      <td>{b.source_name || "—"}</td>
      <td>{FORMAT[b.kind]?.split("（")[0] ?? b.kind}</td>
      <td>{characterName ?? "—"}</td>
      <td>{b.stats.inserted ?? 0}</td>
      <td>{b.stats.duplicates ?? 0}</td>
      <td>{b.live_events}</td>
      <td>{fmtTime(b.created_at)}</td>
      <td>
        {b.reverted_at ? (
          <Chip tone="muted">已撤销</Chip>
        ) : (
          <ConfirmButton label="撤销" confirmLabel={`删除这批导入的 ${b.live_events} 条消息？`} onConfirm={() => void revert()} disabled={act.busy} />
        )}
        <ErrorNote error={act.error} />
      </td>
    </tr>
  );
}

function ImportWizard({ upload, characters, onCancel, onDone }: {
  upload: Step; characters: Character[]; onCancel: () => void; onDone: (r: ImportResult) => void;
}) {
  const [format, setFormat] = useState("");
  const preview = useLoad(() => api.post<ImportPreview>("/imports/preview", { upload_id: upload.upload_id, format: format || null }),
    [upload.upload_id, format]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [chosen, setCharacterId] = useState<string | null>(null);
  const characterId = chosen ?? characters[0]?.id ?? "";
  const act = useAction();
  const p = preview.data;
  const roleOf = (name: string, suggested: string) => roles[name] ?? suggested;
  const run = async () => {
    if (!p) return;
    const speaker_roles = Object.fromEntries(p.speakers.map((s) => [s.name, roleOf(s.name, s.suggested)]));
    const r = await act.run(() => api.post<ImportResult>("/imports", {
      upload_id: upload.upload_id, format: p.format, character_id: characterId || null, speaker_roles,
    }));
    if (r) onDone(r);
  };
  const assistants = p?.speakers.filter((s) => roleOf(s.name, s.suggested) === "assistant").length ?? 0;
  return (
    <div className="wizard">
      <div className="row gap wrap">
        <strong>{upload.filename}</strong>
        <span className="muted small">{(upload.size / 1024).toFixed(1)} KB</span>
        <span className="grow" />
        <label className="row gap-sm">
          <span className="muted small">格式</span>
          <select value={format || p?.format || ""} onChange={(e) => { setFormat(e.target.value); setRoles({}); }}>
            {Object.entries(FORMAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <ErrorNote error={preview.error} />
      {preview.loading && !p && <p className="muted">正在分析文件…</p>}
      {p && (
        <>
          <div className="stats stats-sm">
            <div className="stat"><div className="stat-value">{p.conversation_count}</div><div className="stat-label">段对话</div></div>
            <div className="stat"><div className="stat-value">{p.message_count}</div><div className="stat-label">条消息</div></div>
            <div className="stat"><div className="stat-value">{p.already_imported}</div><div className="stat-label">已导入过</div></div>
          </div>
          {p.warnings.map((w) => <div key={w} className="note">{w}</div>)}

          <h3>谁是谁</h3>
          <table className="table">
            <thead><tr><th>文件中的说话人</th><th>条数</th><th>示例</th><th>导入为</th></tr></thead>
            <tbody>
              {p.speakers.map((s) => (
                <tr key={s.name}>
                  <td><strong>{s.name}</strong></td>
                  <td>{s.count}</td>
                  <td className="muted small ellipsis-cell">{s.sample}</td>
                  <td>
                    <select aria-label={`${s.name} 导入为`} value={roleOf(s.name, s.suggested)}
                      onChange={(e) => setRoles({ ...roles, [s.name]: e.target.value })}>
                      {Object.entries(ROLE).filter(([k]) => k !== "merge" || p.format === "text")
                        .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.format === "text" && (
            <p className="muted small">纯文本按“说话人：内容”拆分。如果某个“说话人”其实是正文里的冒号（例如“注意：…”），选择“并入上一条”。</p>
          )}

          <h3>归属角色</h3>
          <div className="row gap">
            <select value={characterId} onChange={(e) => setCharacterId(e.target.value)}>
              {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="">不关联角色</option>
            </select>
            <span className="muted small">“角色”一方的消息会记在这个角色名下，对话出现在它的时间线中。</span>
          </div>
          {assistants > 1 && characterId && (
            <div className="note">有 {assistants} 个说话人被标为“角色”，它们都会记在同一个角色名下。群聊可以选择“不关联角色”。</div>
          )}

          {p.sample.length > 0 && (
            <>
              <h3>前几条预览</h3>
              <div className="chat chat-sm">
                {p.sample.map((m, i) => {
                  const role = roleOf(m.speaker, p.speakers.find((s) => s.name === m.speaker)?.suggested ?? "assistant");
                  return (
                    <div key={i} className={`bubble-row ${role}`}>
                      <div className="bubble">
                        <div className="bubble-who">{m.speaker}<span className="muted">{ROLE[role]}{m.occurred_at ? " · " + fmtTime(m.occurred_at) : ""}</span></div>
                        <div className="bubble-text">{m.content}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          <ErrorNote error={act.error} />
          <div className="row gap">
            <button className="btn btn-primary" disabled={act.busy} onClick={run}>
              {act.busy ? "导入中…" : "开始导入"}
            </button>
            <button className="btn btn-ghost" onClick={onCancel}>取消</button>
          </div>
        </>
      )}
    </div>
  );
}
