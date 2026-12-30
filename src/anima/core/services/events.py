"""Raw event capture: immutable, idempotent conversation records from any platform."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass
from itertools import islice
from typing import Any, Callable, Iterable

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.relationships import observe


@dataclass
class EventIn:
    role: str                      # user | assistant | system | tool
    content: str
    occurred_at: str               # ISO-8601
    external_event_id: str | None = None
    sender_principal_id: str | None = None
    time_estimated: bool = False   # source had no timestamp; occurred_at is the import time
    seq: int | None = None         # position in the source conversation


@dataclass
class IngestResult:
    session_id: str
    inserted: int
    duplicates: int
    import_batch_id: str | None


def content_hash(role: str, content: str) -> str:
    return hashlib.sha256(f"{role}\x00{content}".encode("utf-8")).hexdigest()


class EventService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def ensure_session(self, platform: str, external_session_id: str, *, character_id: str | None = None,
                       namespace_id: str | None = None, title: str = "") -> str:
        row = self.db.query_one("SELECT id FROM sessions WHERE platform=? AND external_session_id=?",
                                (platform, external_session_id))
        if row:
            return row["id"]
        sid = new_id("session")
        with self.db.tx() as c:
            c.execute(
                "INSERT OR IGNORE INTO sessions(id, namespace_id, platform, external_session_id, character_id,"
                " started_at, title) VALUES (?,?,?,?,?,?,?)",
                (sid, namespace_id, platform, external_session_id, character_id, utcnow(), title),
            )
        row = self.db.query_one("SELECT id FROM sessions WHERE platform=? AND external_session_id=?",
                                (platform, external_session_id))
        return row["id"]

    def create_batch(self, kind: str, source_name: str) -> str:
        batch_id = new_id("import_batch")
        with self.db.tx() as c:
            c.execute("INSERT INTO import_batches(id, kind, source_name, created_at) VALUES (?,?,?,?)",
                      (batch_id, kind, source_name, utcnow()))
        return batch_id

    def set_batch_stats(self, batch_id: str, stats: dict[str, Any]) -> None:
        with self.db.tx() as c:
            c.execute("UPDATE import_batches SET stats_json=? WHERE id=?",
                      (json.dumps(stats, ensure_ascii=False), batch_id))

    def ingest(self, platform: str, external_session_id: str, events: Iterable[EventIn], *,
               character_id: str | None = None, import_kind: str | None = None,
               source_name: str = "", import_batch_id: str | None = None, title: str = "",
               direct_soul_id: str | None = None, on_progress: Callable[[int], None] | None = None) -> IngestResult:
        """Insert events; duplicates (same platform message id, or same content+time in session) are skipped.

        Pass ``import_kind`` to open a one-off batch, or ``import_batch_id`` to add to an existing one.
        """
        sid = self.ensure_session(platform, external_session_id, character_id=character_id, title=title)
        own_batch = import_kind is not None and import_batch_id is None
        batch_id = self.create_batch(import_kind, source_name) if own_batch else import_batch_id
        inserted = duplicates = 0
        now = utcnow()
        with self.db.tx() as c:
            if batch_id:
                source = c.execute("SELECT character_id,namespace_id,soul_id FROM sessions WHERE id=?", (sid,)).fetchone()
                if (source["character_id"] != character_id or source["namespace_id"] is not None
                        or (source["soul_id"] and source["soul_id"] != character_id)):
                    raise PolicyViolation("这段记录已归属其他角色，请选择原角色，或先核对先前的导入。")
            # Amortize full-text trigger overhead for imports without relaxing uniqueness
            # checks. Real-time speakers still need the exact id of each accepted message.
            cols = ("id,session_id,platform,external_event_id,sender_principal_id,role,content,"
                    "occurred_at,ingested_at,content_hash,import_batch_id,time_estimated,seq")
            block = 1
            if batch_id and not direct_soul_id:
                block = min(250, max(1, c.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER) // 13))
            stream = iter(events)
            while chunk := list(islice(stream, block)):
                values = []
                for ev in chunk:
                    event_id = new_id("event")
                    values.extend((event_id, sid, platform, ev.external_event_id, ev.sender_principal_id, ev.role,
                                   ev.content, ev.occurred_at, now, content_hash(ev.role, ev.content), batch_id,
                                   int(ev.time_estimated), ev.seq))
                slots = ",".join(["(?,?,?,?,?,?,?,?,?,?,?,?,?)"] * len(chunk))
                count = c.execute(f"INSERT OR IGNORE INTO raw_events({cols}) VALUES {slots}", values).rowcount
                inserted += count
                duplicates += len(chunk) - count
                if direct_soul_id and count:
                    [message] = chunk
                    if message.role == "user" and message.sender_principal_id and message.content.strip():
                        observe(c, message.sender_principal_id, direct_soul_id, values[0])
                if on_progress:
                    on_progress(inserted + duplicates)
        if own_batch:
            self.set_batch_stats(batch_id, {"inserted": inserted, "duplicates": duplicates})
        return IngestResult(sid, inserted, duplicates, batch_id)

    @staticmethod
    def drop(c: sqlite3.Connection, where: str, args: tuple[Any, ...]) -> dict[str, int]:
        """Delete the lines matched by ``where`` (columns of raw_events) and what was learned from them alone."""
        now = utcnow()
        chosen = f"SELECT id FROM raw_events WHERE {where}"
        result = {"deleted_events": 0, "trashed_memories": 0, "preserved_memories": 0}
        sessions = [r[0] for r in c.execute(f"SELECT DISTINCT session_id FROM raw_events WHERE {where}", args)]
        # Withdraw only untouched automatic entries entirely supported by these lines.
        affected = c.execute(
            "SELECT DISTINCT m.id, m.content, m.locked, m.current_version, v.change_set_id FROM memory_sources s"
            " JOIN memories m ON m.id=s.memory_id AND m.deleted_at IS NULL"
            " JOIN memory_versions v ON v.memory_id=m.id AND v.version=1"
            f" WHERE s.source_kind='event' AND s.source_id IN ({chosen})", args,
        ).fetchall()
        c.execute(f"DELETE FROM memory_sources WHERE source_kind='event' AND source_id IN ({chosen})", args)
        for mem in affected:
            auto = mem["change_set_id"] and mem["current_version"] == 1 and not mem["locked"]
            if auto and not EventService._still_supported(c, mem["id"], mem["content"]):
                c.execute("UPDATE memories SET deleted_at=?, updated_at=? WHERE id=?", (now, now, mem["id"]))
                result["trashed_memories"] += 1
            else:
                result["preserved_memories"] += 1
        result["deleted_events"] = c.execute(f"DELETE FROM raw_events WHERE {where}", args).rowcount
        for sid in sessions:
            # SQLite may reuse a deleted tail rowid. Do not skip the first event on reimport.
            last = c.execute("SELECT e.id, e.rowid FROM raw_events e JOIN watermarks w"
                             " ON w.scope_id=e.session_id AND w.job_kind='extract'"
                             " WHERE e.session_id=? AND e.rowid<=w.last_rowid ORDER BY e.rowid DESC LIMIT 1",
                             (sid,)).fetchone()
            if last:
                c.execute("UPDATE watermarks SET last_event_id=?, last_rowid=?, updated_at=?"
                          " WHERE job_kind='extract' AND scope_id=?", (*last, now, sid))
            else:
                c.execute("DELETE FROM watermarks WHERE job_kind='extract' AND scope_id=?", (sid,))
            c.execute("DELETE FROM sessions WHERE id=? AND platform LIKE 'import:%'"
                      " AND NOT EXISTS (SELECT 1 FROM raw_events WHERE session_id=?)", (sid, sid))
        return result

    @staticmethod
    def _still_supported(c: sqlite3.Connection, mid: str, content: str) -> bool:
        """After a withdrawal, another source must actually support what an automatic entry says."""
        from anima.core.services.evidence import supports_memory

        rows = c.execute(
            "SELECT s.source_kind,e.role,e.content FROM memory_sources s"
            " LEFT JOIN raw_events e ON s.source_kind='event' AND e.id=s.source_id WHERE s.memory_id=?", (mid,)).fetchall()
        if any(r[0] != "event" for r in rows):
            return True
        return supports_memory(content, [r[2] for r in rows if r[1] == "user"])

    def revert_batch(self, batch_id: str) -> int:
        return self.revert_detail(batch_id)["deleted_events"]

    def revert_detail(self, batch_id: str) -> dict[str, int]:
        """Remove the events this batch inserted. Events first imported by other batches are untouched."""
        now = utcnow()
        result = {"deleted_events": 0, "trashed_memories": 0, "preserved_memories": 0}
        with self.db.tx() as c:
            row = c.execute("SELECT reverted_at FROM import_batches WHERE id=?", (batch_id,)).fetchone()
            if not row:
                raise NotFound(batch_id)
            if row["reverted_at"]:
                return result
            result = self.drop(c, "import_batch_id=?", (batch_id,))
            c.execute("UPDATE import_batches SET reverted_at=? WHERE id=?", (now, batch_id))
        return result

    def list_batches(self) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT b.*, (SELECT COUNT(*) FROM raw_events e WHERE e.import_batch_id=b.id) AS live_events"
            # Timestamps have millisecond precision. Break ties by insertion order, including after revert.
            " FROM import_batches b ORDER BY b.created_at DESC, b.rowid DESC")
        return [{**dict(r), "stats": json.loads(r["stats_json"])} for r in rows]

    def list_sessions(self, *, character_id: str | None = None, limit: int = 200) -> list[dict[str, Any]]:
        where, params = "", []
        if character_id:
            where, params = "WHERE s.character_id=?", [character_id]
        rows = self.db.query(
            "SELECT s.*, COUNT(e.id) AS event_count, MIN(e.occurred_at) AS first_at, MAX(e.occurred_at) AS last_at"
            f" FROM sessions s LEFT JOIN raw_events e ON e.session_id=s.id {where}"
            " GROUP BY s.id ORDER BY COALESCE(MAX(e.occurred_at), s.started_at) DESC LIMIT ?", [*params, limit])
        return [dict(r) for r in rows]

    def list_events(self, session_id: str, *, limit: int = 500, offset: int = 0) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT id, role, content, occurred_at, time_estimated, sender_principal_id, import_batch_id"
            " FROM raw_events WHERE session_id=? ORDER BY occurred_at, seq, rowid LIMIT ? OFFSET ?",
            (session_id, limit, offset))
        return [dict(r) for r in rows]

    def timeline(self, *, q: str = "", character_id: str | None = None, unassigned: bool = False,
                 session_id: str | None = None, limit: int = 40, offset: int = 0) -> dict[str, Any]:
        """Browse the owner's local archive. Search hits point to one exact message or title."""
        q = q.strip()
        if "\0" in q or len(q) > 256 or not 1 <= limit <= 100 or offset < 0:
            raise PolicyViolation("请检查时间线的搜索词和分页范围。")
        filters: list[str] = []
        args: list[Any] = []
        if session_id:
            filters.append("s.id=?")
            args.append(session_id)
        if character_id:
            filters.append("COALESCE(s.character_id,s.soul_id)=?")
            args.append(character_id)
        if unassigned:
            filters.append("s.character_id IS NULL AND s.soul_id IS NULL")
        scope = "".join(f" AND {clause}" for clause in filters)
        # Select row keys before joining message text. Bound the amount of work per result page.
        source = (
            "SELECT s.rowid AS sr, NULL AS er, COALESCE((SELECT MAX(e.occurred_at)"
            " FROM raw_events e WHERE e.session_id=s.id), s.started_at) AS sort_at"
            f" FROM sessions s WHERE 1{scope}"
        )
        if q:
            source += " AND instr(lower(s.title),lower(?))>0"
            event_from = "raw_events e"
            if len(q) >= 3:
                event_from = "raw_events_fts JOIN raw_events e ON e.rowid=raw_events_fts.rowid"
                condition = "raw_events_fts MATCH ?"
                needle = '"' + q.replace('"', '""') + '"'
            else:
                condition = "instr(lower(e.content),lower(?))>0"
                needle = q
            source += (f" UNION ALL SELECT s.rowid,e.rowid,e.occurred_at FROM {event_from}"
                       f" JOIN sessions s ON s.id=e.session_id WHERE {condition}{scope}")
            args = [*args, q, needle, *args]
        # A stable tie break matters for imports whose timestamps are all estimated.
        rows = self.db.query(
            f"WITH matches AS ({source}), page AS (SELECT *,COUNT(*) OVER() AS total FROM matches"
            " ORDER BY sort_at DESC,sr DESC,er DESC LIMIT ? OFFSET ?)"
            " SELECT s.id,s.title,s.platform,s.character_id,p.display_name AS partner,"
            " (SELECT COUNT(*) FROM raw_events r WHERE r.session_id=s.id) AS event_count,"
            " pg.sort_at,pg.total,e.id AS event_id,"
            " substr(e.content,max(1,instr(lower(e.content),lower(?))-32),?) AS snippet"
            " FROM page pg JOIN sessions s ON s.rowid=pg.sr LEFT JOIN raw_events e ON e.rowid=pg.er"
            " LEFT JOIN principals p ON p.id=COALESCE(s.character_id,s.soul_id)"
            " ORDER BY pg.sort_at DESC,pg.sr DESC,pg.er DESC",
            [*args, limit, offset, q, 100 + len(q)],
        )
        return {"items": [{key: r[key] for key in r.keys() if key != "total"} for r in rows],
                "total": rows[0]["total"] if rows else 0}

    def window(self, session_id: str, owner_id: str, *, anchor: str | None = None, offset: int = 0,
               limit: int = 60, context: bool = False) -> dict[str, Any]:
        """Open an exact source, including in long or undated conversations."""
        if not 1 <= limit <= 100 or offset < 0:
            raise PolicyViolation("请检查查看原文的分页范围。")
        with self.db.tx() as conn:
            if not conn.execute("SELECT 1 FROM sessions WHERE id=?", (session_id,)).fetchone():
                raise NotFound("找不到这段对话，可能已撤销导入。")
            total = self.count(session_id)
            if anchor:
                index = conn.execute(
                    "SELECT pos FROM (SELECT id,row_number() OVER (ORDER BY occurred_at,seq,rowid)-1 AS pos"
                    " FROM raw_events WHERE session_id=?) WHERE id=?", (session_id, anchor),
                ).fetchone()
                if not index:
                    raise NotFound("这条原始消息不在当前对话中，可能已撤销导入。")
                if context:
                    # History snippets only need this message and its immediate neighbors.
                    offset = max(index["pos"] - 1, 0)
                    limit = 2 if index["pos"] == 0 else 3
                else:
                    offset = index["pos"] // limit * limit
            rows = conn.execute(
                "SELECT e.id,e.role,e.content,e.occurred_at,e.time_estimated,"
                " COALESCE(e.role='user' AND e.sender_principal_id=?,0) AS mine,"
                " CASE WHEN e.role='user' AND e.sender_principal_id=? THEN '我'"
                " WHEN e.role='user' THEN COALESCE(p.display_name,'未识别的发言人')"
                " WHEN e.role='assistant' THEN COALESCE(p.display_name,'助手')"
                " WHEN e.role='tool' THEN '工具' ELSE '旁白 / 系统' END AS speaker"
                " FROM raw_events e LEFT JOIN principals p ON p.id=e.sender_principal_id"
                " WHERE e.session_id=? ORDER BY e.occurred_at,e.seq,e.rowid LIMIT ? OFFSET ?",
                (owner_id, owner_id, session_id, limit, offset),
            )
            return {"events": [{**dict(r), "mine": bool(r["mine"])} for r in rows],
                    "total": total, "offset": offset}

    def count(self, session_id: str | None = None) -> int:
        if session_id:
            return self.db.query_one("SELECT COUNT(*) FROM raw_events WHERE session_id=?", (session_id,))[0]
        return self.db.query_one("SELECT COUNT(*) FROM raw_events")[0]
