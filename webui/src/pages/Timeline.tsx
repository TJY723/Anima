import { api, type Character, type ChatEvent, type Session } from "../api";
import { go } from "../App";
import { Chip, Empty, ErrorNote, FORMAT, fmtTime, useLoad } from "../ui";

export default function Timeline({ sessionId, query }: { sessionId?: string; query: URLSearchParams }) {
  const charFilter = query.get("character") ?? "";
  const chars = useLoad(() => api.get<Character[]>("/characters"), []);
  const sessions = useLoad(() => api.get<Session[]>("/sessions", { character_id: charFilter }), [charFilter]);
  const nameOf = (id: string | null) => chars.data?.find((c) => c.id === id)?.name ?? "未关联角色";
  return (
    <div className="page page-split">
      <aside className="subnav">
        <div className="subnav-head"><h1>时间线</h1></div>
        <select value={charFilter} onChange={(e) => go(`timeline${e.target.value ? "?character=" + e.target.value : ""}`)}>
          <option value="">全部角色</option>
          {chars.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <ErrorNote error={sessions.error} />
        <ul className="list">
          {sessions.data?.map((s) => (
            <li key={s.id}>
              <a className={`list-link stacked ${s.id === sessionId ? "active" : ""}`}
                href={`#/timeline/${s.id}${charFilter ? "?character=" + charFilter : ""}`}>
                <span className="ellipsis">{s.title || "未命名对话"}</span>
                <span className="muted small">{nameOf(s.character_id)} · {s.event_count} 条 · {fmtTime(s.last_at, false)}</span>
              </a>
            </li>
          ))}
        </ul>
        {sessions.data?.length === 0 && <p className="muted pad">还没有对话记录。可以在<a href="#/migrate">迁移中心</a>导入。</p>}
      </aside>
      <section className="detail">
        {sessionId ? (
          <Conversation key={sessionId} session={sessions.data?.find((s) => s.id === sessionId)} id={sessionId}
            characterName={nameOf(sessions.data?.find((s) => s.id === sessionId)?.character_id ?? null)} />
        ) : (
          <Empty title="选择一段对话">导入的聊天记录按会话保存为不可变的原始记录，之后的记忆整理都从这里出发。</Empty>
        )}
      </section>
    </div>
  );
}

function Conversation({ id, session, characterName }: { id: string; session?: Session; characterName: string }) {
  const events = useLoad(() => api.get<ChatEvent[]>(`/sessions/${id}/events`, { limit: 2000 }), [id]);
  const fmt = session?.platform.replace("import:", "") ?? "";
  return (
    <div>
      <header className="detail-head">
        <div className="grow">
          <h2 className="title">{session?.title || "对话"}</h2>
          <div className="muted small">
            {FORMAT[fmt] ?? session?.platform} · {characterName} · {session?.event_count ?? "…"} 条消息
          </div>
        </div>
      </header>
      <ErrorNote error={events.error} />
      {events.data && events.data.length >= 2000 && <div className="note">只显示前 2000 条。</div>}
      <div className="chat">
        {events.data?.map((e) => (
          <div key={e.id} className={`bubble-row ${e.role}`}>
            <div className="bubble">
              <div className="bubble-who">
                {e.role === "user" ? "我" : e.role === "assistant" ? characterName : "旁白 / 系统"}
                <span className="muted">{e.time_estimated ? "时间未知" : fmtTime(e.occurred_at)}</span>
                {e.time_estimated ? <Chip tone="muted" title="原文件没有时间，显示的是导入时间">无时间</Chip> : null}
              </div>
              <div className="bubble-text">{e.content}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
