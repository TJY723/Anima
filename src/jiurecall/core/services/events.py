"""Raw event capture: immutable, idempotent conversation records from any platform."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Iterable

from jiurecall.core.db import Database, utcnow
from jiurecall.core.ids import new_id


@dataclass
class EventIn:
    role: str                      # user | assistant | system | tool
    content: str
    occurred_at: str               # ISO-8601
    external_event_id: str | None = None
    sender_principal_id: str | None = None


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
                       namespace_id: str | None = None) -> str:
        row = self.db.query_one("SELECT id FROM sessions WHERE platform=? AND external_session_id=?",
                                (platform, external_session_id))
        if row:
            return row["id"]
        sid = new_id("session")
        with self.db.tx() as c:
            c.execute(
                "INSERT OR IGNORE INTO sessions(id, namespace_id, platform, external_session_id, character_id, started_at)"
                " VALUES (?,?,?,?,?,?)",
                (sid, namespace_id, platform, external_session_id, character_id, utcnow()),
            )
        row = self.db.query_one("SELECT id FROM sessions WHERE platform=? AND external_session_id=?",
                                (platform, external_session_id))
        return row["id"]

    def ingest(self, platform: str, external_session_id: str, events: Iterable[EventIn], *,
               character_id: str | None = None, import_kind: str | None = None,
               source_name: str = "") -> IngestResult:
        """Insert events; duplicates (same platform message id, or same content+time in session) are skipped."""
        sid = self.ensure_session(platform, external_session_id, character_id=character_id)
        batch_id = new_id("import_batch") if import_kind else None
        inserted = duplicates = 0
        now = utcnow()
        with self.db.tx() as c:
            if batch_id:
                c.execute("INSERT INTO import_batches(id, kind, source_name, created_at) VALUES (?,?,?,?)",
                          (batch_id, import_kind, source_name, now))
            for ev in events:
                cur = c.execute(
                    "INSERT OR IGNORE INTO raw_events(id, session_id, platform, external_event_id,"
                    " sender_principal_id, role, content, occurred_at, ingested_at, content_hash, import_batch_id)"
                    " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (new_id("event"), sid, platform, ev.external_event_id, ev.sender_principal_id, ev.role,
                     ev.content, ev.occurred_at, now, content_hash(ev.role, ev.content), batch_id),
                )
                if cur.rowcount:
                    inserted += 1
                else:
                    duplicates += 1
            if batch_id:
                c.execute("UPDATE import_batches SET stats_json=? WHERE id=?",
                          (json.dumps({"inserted": inserted, "duplicates": duplicates}), batch_id))
        return IngestResult(sid, inserted, duplicates, batch_id)

    def count(self, session_id: str | None = None) -> int:
        if session_id:
            return self.db.query_one("SELECT COUNT(*) FROM raw_events WHERE session_id=?", (session_id,))[0]
        return self.db.query_one("SELECT COUNT(*) FROM raw_events")[0]
