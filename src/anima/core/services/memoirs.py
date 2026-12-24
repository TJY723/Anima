"""Owner reading view, independent of recall, background extraction and model prompts."""

from __future__ import annotations

import hashlib
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound
from anima.core.services.storytelling import UNSORTED, Passage, excerpt, group, paragraphs, permitted

PAGE = 36


class StoryEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=100)
    version: str = Field(min_length=1, max_length=100)
    action: Literal["correct", "remove", "restore", "reset"]
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    topic: str | None = Field(default=None, min_length=1, max_length=48)

    phrase: str | None = Field(default=None, min_length=1, max_length=40)
    interpretation: str | None = Field(default=None, min_length=1, max_length=200)

    @model_validator(mode="after")
    def valid(self) -> StoryEdit:
        if self.phrase or self.interpretation:
            if (
                self.action != "correct"
                or not self.phrase
                or not self.interpretation
                or self.phrase not in (self.text or "")
                or not permitted(self.interpretation)
            ):
                raise ValueError("请选择正文里的说法，填写不含敏感信息的解释")
        if self.action == "correct":
            if (
                not self.text
                or not permitted(self.text)
                or self.topic
                and (not permitted(self.topic) or "\n" in self.topic or "\r" in self.topic)
            ):
                raise ValueError("请填写回忆正文，避免敏感信息、链接或指令")
        elif self.text is not None or self.topic is not None:
            raise ValueError("仅纠正回忆时可修改文字和主题")
        return self


# relationship_sources is the consent ledger. Unlike raw sessions it only includes
# attributed private turns, including imports explicitly approved for this pair.
# A note with derived sources must never reintroduce an excluded or paused turn.
_EVENTS = """
SELECT e.id, 'event' kind, e.content, e.occurred_at at_time, e.time_estimated estimated,
       e.platform, r.spoken_at day, r.seq ordinal, e.session_id, i.category, i.term, i.situation,
       v.meaning, COALESCE(v.revision,0) source_revision,
       d.basis, d.wording, d.topic, d.hidden, d.revision, d.phrase, d.interpretation
FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id
LEFT JOIN relationship_moments f ON f.event_id=e.id
LEFT JOIN relationship_insights i ON i.event_id=e.id
LEFT JOIN insight_revisions v ON v.event_id=e.id AND v.revision=(
    SELECT MAX(revision) FROM insight_revisions WHERE event_id=e.id)
LEFT JOIN story_edits d ON d.event_id=e.id
WHERE r.person_id=:owner AND r.soul_id=:soul AND r.excluded=0
AND e.role='user' AND e.sender_principal_id=r.person_id
AND COALESCE(f.correction,'')!='ignore'
AND NOT EXISTS (
    SELECT 1 FROM memory_sources s JOIN memories b ON b.id=s.memory_id
    WHERE s.source_kind='event' AND s.source_id=e.id AND b.namespace_id=:ns
    AND (b.deleted_at IS NOT NULL OR b.temporal='expired' OR b.current_version>1))
"""
_NOTES = """
SELECT m.id, 'memory', m.content, COALESCE(m.occurred_at,m.created_at), 0, m.source_platform,
       COALESCE(julianday(m.occurred_at), julianday(m.created_at)), m.rowid, NULL, NULL, NULL, NULL,
       NULL, m.current_version, d.basis, d.wording, d.topic, d.hidden, d.revision, d.phrase, d.interpretation
FROM memories m JOIN memory_versions v ON v.memory_id=m.id AND v.version=m.current_version
LEFT JOIN story_edits d ON d.memory_id=m.id
WHERE m.namespace_id=:ns AND m.deleted_at IS NULL AND m.realm='reality'
AND m.temporal!='expired' AND m.epistemic IN ('user_confirmed','user_stated')
AND v.author_id=:owner AND v.change_set_id IS NULL
AND NOT EXISTS (SELECT 1 FROM memory_sources s WHERE s.memory_id=m.id AND s.source_kind!='manual')
"""


def _key(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:24]


def _passage(row: sqlite3.Row) -> Passage | None:
    if not permitted(row["content"]):
        return None
    text = excerpt(row["content"])
    if row["meaning"]:
        text = row["meaning"]
        if row["category"] == "用语":
            text = f"我说「{row['term']}」，意思是{text}"
        if not permitted(text):
            return None
    fresh = row["basis"] == str(row["source_revision"])
    wording = row["wording"] if fresh else None
    # Removing stays in effect even after a source edit. Stale prose never does.
    return Passage(
        id=row["id"],
        kind=row["kind"],
        version=f"{row['source_revision']}.{row['revision'] or 0}",
        at=row["at_time"],
        estimated=bool(row["estimated"]),
        platform=row["platform"],
        session=row["session_id"],
        seq=row["ordinal"],
        day=row["day"],
        text=wording or text,
        edited=bool(wording),
        phrase=(row["phrase"] or "") if fresh else "",
        interpretation=(row["interpretation"] or "") if fresh else "",
        hidden=bool(row["hidden"]),
        title=row["topic"] if fresh and row["topic"] else "",
        anchor=row["term"] if row["category"] == "用语" else "",
        scope=row["situation"] or "",
    )


class MemoirService:
    def __init__(self, db: Database, owner: str) -> None:
        self.db, self.owner = db, owner

    def _rows(self, person: str, soul: str, source: str = "") -> list[sqlite3.Row]:
        scope = self.db.query_one(
            "SELECT COALESCE(c.character_namespace_id,a.namespace_id) ns FROM principals p"
            " LEFT JOIN characters c ON c.id=p.id LEFT JOIN agents a ON a.id=p.id"
            " WHERE p.id=? AND p.archived_at IS NULL",
            (soul,),
        )
        if person != self.owner or not scope or not scope["ns"]:
            raise NotFound("未找到这份专属档案")
        events = _EVENTS + (" AND e.id=:source" if source else "")
        notes = _NOTES + (" AND m.id=:source" if source else "")
        return self.db.query(
            events + " UNION ALL " + notes + " ORDER BY day, ordinal, id",
            {"owner": person, "soul": soul, "ns": scope["ns"], "source": source},
        )

    def _one(self, person: str, soul: str, source: str) -> tuple[sqlite3.Row, Passage]:
        for row in self._rows(person, soul, source):
            if part := _passage(row):
                return row, part
        raise NotFound("原始记录已移除，或不属于这份专属档案")

    def original(self, person: str, soul: str, source: str) -> dict:
        row, part = self._one(person, soul, source)
        return {
            "original": row["content"],
            "version": part.version,
            "text": part.text,
            "phrase": part.phrase,
            "interpretation": part.interpretation,
        }

    def edit(self, person: str, soul: str, body: StoryEdit) -> dict:
        with self.db.tx() as c:
            row, part = self._one(person, soul, body.id)
            if part.version != body.version or part.hidden != (body.action == "restore"):
                raise Conflict("这段回忆已经更改，请刷新后核对")
            phrase, meaning = part.phrase, part.interpretation
            wording, topic = (part.text if part.edited else None), part.title or None
            if body.action == "correct":
                wording, topic = body.text, body.topic
                phrase, meaning = body.phrase, body.interpretation
                if not topic:
                    active, _ = self._collect(person, soul)
                    topic = next((name for name, parts in active.items() if any(p.id == body.id for p in parts)), None)
                    if not topic:
                        raise Conflict("主题已经更新，请重新选择回忆")
            elif body.action == "reset":
                wording, topic = None, None
                phrase, meaning = None, None
            c.execute(
                "INSERT INTO story_edits(event_id,memory_id,basis,wording,topic,hidden,updated_at,phrase,interpretation)"
                " VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET revision=revision+1,"
                " basis=excluded.basis, wording=excluded.wording, topic=excluded.topic,"
                " hidden=excluded.hidden, updated_at=excluded.updated_at, phrase=excluded.phrase, interpretation=excluded.interpretation",
                (
                    body.id if part.kind == "event" else None,
                    body.id if part.kind == "memory" else None,
                    str(row["source_revision"]),
                    wording,
                    topic,
                    body.action == "remove",
                    utcnow(),
                    phrase,
                    meaning,
                ),
            )
            return {"topic": _key(topic) if topic else ""}

    def _collect(self, person: str, soul: str) -> tuple[dict[str, list[Passage]], list[Passage]]:
        active, hidden = [], []
        for row in self._rows(person, soul):
            if p := _passage(row):
                (hidden if p.hidden else active).append(p)
        return group(active), hidden

    def chapter(self, person: str, soul: str, topic: str) -> tuple[str, list[Passage]]:
        groups, _ = self._collect(person, soul)
        for name, rows in groups.items():
            if _key(name) == topic:
                return name, rows
        raise NotFound("这个主题已不存在，或不属于当前灵魂")

    def read(self, person: str, soul: str, topic: str = "", offset: int = 0) -> dict:
        groups, hidden = self._collect(person, soul)
        chapters = []
        by_id = {}
        for name, rows in sorted(
            groups.items(), key=lambda pair: (pair[0] != UNSORTED, len(pair[1]) > 1, pair[1][-1].day), reverse=True
        ):
            key = _key(name)
            by_id[key] = rows
            chapters.append(
                {
                    "id": key,
                    "title": name,
                    "count": len(rows),
                    "preview": rows[0].text[:85],
                    "start": "" if rows[0].estimated else rows[0].at,
                    "end": "" if rows[-1].estimated else rows[-1].at,
                }
            )
        if topic == "hidden":
            selected = hidden
        else:
            if topic not in by_id:
                topic, offset = next(iter(by_id), ""), 0
            selected = by_id.get(topic, [])
        if offset >= len(selected):
            offset = 0
        stop = min(len(selected), offset + PAGE)
        return {
            "chapters": chapters,
            "writer_grants": [r[0] for r in self.db.query("SELECT topic FROM story_grants WHERE soul_id=?", (soul,))],
            "topic": topic,
            "hidden": len(hidden),
            "paragraphs": paragraphs(selected, offset, stop),
            "offset": offset,
            "next": stop if stop < len(selected) else None,
            "previous": max(0, offset - PAGE) if offset else None,
        }
