"""Raw event capture: immutable, idempotent conversation records from any platform."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Iterable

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
               direct_soul_id: str | None = None) -> IngestResult:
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
            for ev in events:
                event_id = new_id("event")
                cur = c.execute(
                    "INSERT OR IGNORE INTO raw_events(id, session_id, platform, external_event_id,"
                    " sender_principal_id, role, content, occurred_at, ingested_at, content_hash, import_batch_id,"
                    " time_estimated, seq) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (event_id, sid, platform, ev.external_event_id, ev.sender_principal_id, ev.role,
                     ev.content, ev.occurred_at, now, content_hash(ev.role, ev.content), batch_id,
                     int(ev.time_estimated), ev.seq),
                )
                if cur.rowcount:
                    inserted += 1
                    if direct_soul_id and ev.role == "user" and ev.sender_principal_id and ev.content.strip():
                        observe(c, ev.sender_principal_id, direct_soul_id, event_id)
                else:
                    duplicates += 1
        if own_batch:
            self.set_batch_stats(batch_id, {"inserted": inserted, "duplicates": duplicates})
        return IngestResult(sid, inserted, duplicates, batch_id)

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
            sessions = [r[0] for r in c.execute(
                "SELECT DISTINCT session_id FROM raw_events WHERE import_batch_id=?", (batch_id,))]
            # Withdraw only untouched automatic entries entirely supported by this import.
            affected = c.execute(
                "SELECT DISTINCT m.id, m.locked, m.current_version, v.change_set_id FROM memory_sources s"
                " JOIN raw_events e ON e.id=s.source_id AND s.source_kind='event'"
                " JOIN memories m ON m.id=s.memory_id AND m.deleted_at IS NULL"
                " JOIN memory_versions v ON v.memory_id=m.id AND v.version=1"
                " WHERE e.import_batch_id=?", (batch_id,),
            ).fetchall()
            c.execute("DELETE FROM memory_sources WHERE source_kind='event' AND source_id IN"
                      " (SELECT id FROM raw_events WHERE import_batch_id=?)", (batch_id,))
            for mem in affected:
                remaining = c.execute("SELECT 1 FROM memory_sources WHERE memory_id=? LIMIT 1", (mem["id"],)).fetchone()
                if mem["change_set_id"] and mem["current_version"] == 1 and not mem["locked"] and not remaining:
                    c.execute("UPDATE memories SET deleted_at=?, updated_at=? WHERE id=?", (now, now, mem["id"]))
                    result["trashed_memories"] += 1
                else:
                    result["preserved_memories"] += 1
            result["deleted_events"] = c.execute("DELETE FROM raw_events WHERE import_batch_id=?", (batch_id,)).rowcount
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

    def count(self, session_id: str | None = None) -> int:
        if session_id:
            return self.db.query_one("SELECT COUNT(*) FROM raw_events WHERE session_id=?", (session_id,))[0]
        return self.db.query_one("SELECT COUNT(*) FROM raw_events")[0]
