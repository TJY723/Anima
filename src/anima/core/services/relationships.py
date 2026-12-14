"""Pair-specific interaction memory. Only the owner UI sees original evidence."""

from __future__ import annotations

import sqlite3
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core.db import Database
from anima.core.errors import Conflict, NotFound
from anima.core.services.relationship_signals import WINDOW, infer


class Correction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    revision: int = Field(ge=0)
    impression: str | None = Field(None, max_length=280)
    attitude: str | None = Field(None, max_length=280)
    paused: bool | None = None
    source_id: str | None = Field(None, min_length=1, max_length=100)
    excluded: bool | None = None

    @model_validator(mode="after")
    def validate_change(self) -> Correction:
        if "paused" in self.model_fields_set and self.paused is None:
            raise ValueError("请选择是否暂停学习")
        if {"source_id", "excluded"} & self.model_fields_set:
            if not self.source_id or self.excluded is None:
                raise ValueError("请指定消息和是否忽略")
        if self.model_fields_set == {"revision"}:
            raise ValueError("请选择要修改的内容")
        return self


def observe(c: sqlite3.Connection, person: str, soul: str, event_id: str) -> None:
    """Called in the raw event transaction for a new, attributed direct message only."""
    c.execute("INSERT OR IGNORE INTO relationship_settings(person_id,soul_id) VALUES (?,?)", (person, soul))
    c.execute(
        "INSERT INTO relationship_sources(event_id,person_id,soul_id) SELECT ?,person_id,soul_id"
        " FROM relationship_settings WHERE person_id=? AND soul_id=? AND paused=0",
        (event_id, person, soul),
    )


_PAIR = " WHERE person_id=? AND soul_id=?"
_SOURCES = (
    "SELECT e.id,e.platform,e.occurred_at AS at,substr(e.content,1,501) AS content,r.excluded"
    " FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
    " WHERE r.person_id=? AND r.soul_id=? AND r.excluded=? ORDER BY r.seq DESC LIMIT ?"
)


class RelationshipService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def _validate(self, person: str, soul: str) -> None:
        if not self.db.query_one(
            "SELECT 1 FROM principals p, principals s WHERE p.id=? AND p.kind='user' AND p.archived_at IS NULL"
            " AND s.id=? AND s.kind IN ('character','agent','app') AND s.archived_at IS NULL",
            (person, soul),
        ):
            raise NotFound("未找到人物或伙伴")

    def _read(self, person: str, soul: str, *, detail: bool) -> dict[str, Any]:
        pair = (person, soul)
        row = self.db.query_one("SELECT * FROM relationship_settings" + _PAIR, pair)
        sources = self.db.query(_SOURCES, (*pair, 0, WINDOW)) if row else []
        auto = infer([(r["id"], r["content"]) for r in sources])
        evidence = auto.pop("evidence")
        manual = {k: row[k] if row else None for k in ("impression", "attitude")}
        if not detail:
            # The host receives prose only. An explicitly empty field suppresses that observation.
            return {k: auto[k] if v is None else v for k, v in manual.items()}
        labels: dict[str, list[str]] = {}
        for entry in evidence:
            labels.setdefault(entry["id"], []).append(entry["label"])
        excluded = self.db.query(_SOURCES, (*pair, 1, WINDOW))
        return {
            "revision": row["revision"] if row else 0,
            "paused": bool(row and row["paused"]),
            "messages": self.db.query_one(
                "SELECT COUNT(*) FROM relationship_sources" + _PAIR + " AND excluded=0", pair
            )[0],
            "manual": manual,
            "automatic": auto,
            "evidence": [
                {
                    "id": r["id"],
                    "at": r["at"],
                    "platform": r["platform"],
                    "excluded": bool(r["excluded"]),
                    "excerpt": r["content"][:140] + ("…" if len(r["content"]) > 140 else ""),
                    "label": "已忽略" if r["excluded"] else " · ".join(labels[r["id"]]),
                }
                for r in [*sources, *excluded]
                if r["id"] in labels or r["excluded"]
            ],
        }

    def get(self, person: str, soul: str) -> dict[str, Any]:
        with self.db.tx():
            self._validate(person, soul)
            return self._read(person, soul, detail=True)

    def hint(self, person: str, soul: str) -> str:
        with self.db.tx():
            values = self._read(person, soul, detail=False)
        return "\n".join(
            f"{label}：{values[k]}" for k, label in (("impression", "相处印象"), ("attitude", "回应倾向")) if values[k]
        )

    def edit(self, person: str, soul: str, body: Correction) -> dict[str, Any]:
        pair = (person, soul)
        with self.db.tx() as c:
            self._validate(*pair)
            c.execute("INSERT OR IGNORE INTO relationship_settings(person_id,soul_id) VALUES (?,?)", pair)
            old = c.execute("SELECT * FROM relationship_settings" + _PAIR, pair).fetchone()
            if old["revision"] != body.revision:
                raise Conflict("这段关系已在其他窗口修改，请核对最新内容后再保存")
            if (
                body.source_id
                and not c.execute(
                    "UPDATE relationship_sources SET excluded=?" + _PAIR + " AND event_id=?",
                    (body.excluded, *pair, body.source_id),
                ).rowcount
            ):
                raise NotFound("这条消息不属于当前人物和伙伴")
            patch = body.model_dump(exclude_unset=True)
            c.execute(
                "UPDATE relationship_settings SET impression=?,attitude=?,paused=?,revision=revision+1" + _PAIR,
                (*[patch.get(k, old[k]) for k in ("impression", "attitude", "paused")], *pair),
            )
            return self._read(*pair, detail=True)
