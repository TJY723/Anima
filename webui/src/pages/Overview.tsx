import { api, type Overview as OverviewData, type Character } from "../api";
import { Empty, ErrorNote, FORMAT, fmtTime, useLoad } from "../ui";

const STAT_LABELS: [string, string][] = [
  ["characters", "角色"],
  ["memories", "记忆"],
  ["pinned_memories", "常驻记忆"],
  ["sessions", "对话"],
  ["events", "原始消息"],
  ["import_batches", "导入批次"],
];

const CAP_LABELS: Record<string, string> = {
  import: "导入聊天记录",
  extraction: "自动提取记忆",
  dreaming: "梦境（后台整理）",
  knowledge: "知识库",
  backup: "完整备份与恢复",
};

export default function Overview() {
  const { data, error } = useLoad(() => api.get<OverviewData>("/overview"), []);
  const chars = useLoad(() => api.get<Character[]>("/characters"), []);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>记忆中心</h1>
          <p className="lede">AI 可以更换，记忆不该重来。</p>
        </div>
      </header>
      <ErrorNote error={error} />
      {data && (
        <>
          <section className="stats">
            {STAT_LABELS.map(([k, label]) => (
              <div className="stat" key={k}>
                <div className="stat-value">{data.stats[k] ?? 0}</div>
                <div className="stat-label">{label}</div>
              </div>
            ))}
          </section>

          <div className="grid-2">
            <section className="card">
              <h2>角色</h2>
              {chars.data && chars.data.length === 0 ? (
                <Empty title="还没有角色">
                  <a className="btn btn-primary" href="#/characters/new">创建第一个角色</a>
                </Empty>
              ) : (
                <ul className="list">
                  {chars.data?.map((c) => (
                    <li key={c.id}>
                      <a href={`#/characters/${c.id}`} className="list-link">
                        <span className="avatar">{c.name.slice(0, 1)}</span>
                        <span className="grow">{c.name}</span>
                        <span className="muted">人格 v{c.persona_version}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <div className="row gap">
                <a className="btn" href="#/characters/new">新建角色</a>
                <a className="btn" href="#/migrate">导入聊天记录</a>
                <a className="btn" href="#/memories?tab=recall">召回测试</a>
              </div>
            </section>

            <section className="card">
              <h2>功能状态</h2>
              <ul className="caps">
                {Object.entries(data.capabilities).map(([k, cap]) => (
                  <li key={k} className={cap.available ? "ok" : "off"}>
                    <span className="dot" aria-hidden />
                    <span className="grow">{CAP_LABELS[k] ?? k}</span>
                    <span className="muted">
                      {cap.available ? (cap.formats ? cap.formats.map((f) => FORMAT[f]?.split("（")[0] ?? f).join(" · ") : "可用") : cap.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="card">
            <h2>最近导入</h2>
            {data.recent_imports.length === 0 ? (
              <p className="muted">还没有导入过聊天记录。</p>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>文件</th><th>格式</th><th>新增</th><th>重复跳过</th><th>时间</th><th /></tr>
                </thead>
                <tbody>
                  {data.recent_imports.map((b) => (
                    <tr key={b.id} className={b.reverted_at ? "muted" : ""}>
                      <td>{b.source_name || "—"}</td>
                      <td>{FORMAT[b.kind] ?? b.kind}</td>
                      <td>{b.stats.inserted ?? 0}</td>
                      <td>{b.stats.duplicates ?? 0}</td>
                      <td>{fmtTime(b.created_at)}</td>
                      <td>{b.reverted_at ? "已撤销" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <p className="foot muted">数据目录：<code>{data.data_dir}</code> · 仅本机可访问</p>
        </>
      )}
    </div>
  );
}
