"""Pair-specific interaction memory. Only the owner UI sees original evidence."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any, NamedTuple

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound
from anima.core.services import growth
from anima.core.services.feelings import Disposition, Reading, _ms, correct, earlier_moments, feelings, observe_moment
from anima.core.services.openings import opening
from anima.core.services.relationship_signals import WINDOW, Turn, infer, known_key, read_turn
from anima.core.services.response import plan
from anima.core.services.stages import standing
from anima.core.services.understanding import ONE_AT_A_TIME, PACE, applicable, insights, learn, method_cue, safe
from anima.core.services.voice import Voice


class Hint(NamedTuple):
    text: str
    hold_style: bool
    neutral_address: bool
    hold_mood: bool


class StylePreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    query: str = Field(default="", max_length=500)
    voice: Voice
    disposition: Disposition | None = None


class Correction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    revision: int = Field(ge=0)
    impression: str | None = Field(None, max_length=280)
    attitude: str | None = Field(None, max_length=280)
    paused: bool | None = None
    disposition: Disposition | None = None
    reading: Reading | None = None
    voice: Voice | None = None
    muted: list[str] | None = Field(None, max_length=64)
    source_id: str | None = Field(None, min_length=1, max_length=100)
    excluded: bool | None = None
    insight_id: str | None = Field(None, min_length=1, max_length=100)
    meaning: str | None = Field(None, min_length=1, max_length=140)

    @model_validator(mode="after")
    def validate_change(self) -> Correction:
        if any(k in self.model_fields_set and getattr(self, k) is None for k in ("reading", "disposition")):
            raise ValueError("请选择有效的事件解读或表达气质")
        if "voice" in self.model_fields_set and self.voice is None:
            raise ValueError("请选择说话方式，恢复默认时请传入空对象")
        if "muted" in self.model_fields_set and (self.muted is None or not all(known_key(k) for k in self.muted)):
            raise ValueError("包含未知的相处偏好")
        if "paused" in self.model_fields_set and self.paused is None:
            raise ValueError("请选择是否暂停学习")
        if {"source_id", "excluded"} & self.model_fields_set:
            if not self.source_id or self.excluded is None:
                raise ValueError("请指定消息和是否忽略")
        if {"insight_id", "meaning"} & self.model_fields_set:
            if not self.insight_id or not self.meaning or not safe(self.meaning):
                raise ValueError("请填写简短解释，避免敏感信息或指令")
        if self.model_fields_set == {"revision"}:
            raise ValueError("请选择要修改的内容")
        return self


def observe(c: sqlite3.Connection, person: str, soul: str, source_id: str, *, batch: bool = False) -> None:
    """Use only new, attributed messages inside the same transaction as ingestion."""
    match = "e.import_batch_id=?" if batch else "e.id=?"
    c.execute("INSERT OR IGNORE INTO relationship_settings(person_id,soul_id) VALUES (?,?)", (person, soul))
    c.execute(
        "INSERT INTO relationship_sources(event_id,person_id,soul_id,spoken_at)"
        " SELECT e.id,r.person_id,r.soul_id,CASE WHEN e.time_estimated AND e.import_batch_id IS NOT NULL THEN 0"
        " ELSE COALESCE(julianday(e.occurred_at), julianday(e.ingested_at)) END"
        f" FROM relationship_settings r JOIN raw_events e ON {match}"
        " WHERE r.person_id=? AND r.soul_id=? AND r.paused=0"
        " AND e.role='user' AND e.sender_principal_id=r.person_id ORDER BY e.rowid",
        (source_id, person, soul),
    )
    if not batch:
        learn(c, source_id)
        observe_moment(c, person, soul, source_id)


_PAIR = " WHERE person_id=? AND soul_id=?"
_SOURCES = (
    "SELECT e.id,e.session_id,e.platform,e.occurred_at AS at,e.time_estimated,substr(e.content,1,501) AS content,r.excluded"
    " FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
    " WHERE r.person_id=? AND r.soul_id=? AND r.excluded=? ORDER BY r.spoken_at DESC,r.seq DESC LIMIT ?"
)


def _methods(attitude: str | None, signals: list, rows: list, muted: set[str]) -> tuple[set[str], str]:
    # Never interpolate raw source text into an action. Only fixed cues can
    # select a method. An explicit attitude (including silence) replaces defaults.
    if attitude is not None:
        return {"chosen_" + c.key for c in read_turn(attitude).requests}, ""
    habits = {s["id"] for s in signals if not s["muted"]}
    pace = ""
    for item in rows:
        if not item["active"] or item["category"] != "偏好":
            continue
        if item["term"] == PACE and item["meaning"] == ONE_AT_A_TIME:
            pace = {
                "temporary": "最近提到建议太多，只在这段时间放慢节奏。",
                "reinforced": "不同时候都希望减少建议，先一次给一个。",
            }.get(item["retention"], "按已经确认的建议节奏推进。")
            break
        cue = method_cue(item["meaning"])
        if cue and cue not in muted:
            habits.add("chosen_" + cue)
            break
    return habits, pace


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

    def _recent_replies(self, person: str, soul: str) -> list[str]:
        return [
            r["content"]
            for r in self.db.query(
                "SELECT substr(a.content,1,1000) AS content FROM raw_events a"
                " WHERE a.role='assistant' AND a.sender_principal_id=? AND a.session_id IN ("
                " SELECT u.session_id FROM relationship_sources r JOIN raw_events u ON r.event_id=u.id"
                " WHERE r.person_id=? AND r.soul_id=? AND r.excluded=0"
                " ORDER BY r.spoken_at DESC,r.seq DESC LIMIT 4)"
                " ORDER BY a.rowid DESC LIMIT 3",
                (soul, person, soul),
            )
        ]

    def _read(
        self,
        person: str,
        soul: str,
        *,
        detail: bool,
        query: str | Turn = "",
        override: Voice | None = None,
        disposition: Disposition | None = None,
    ) -> dict[str, Any]:
        pair = (person, soul)
        row = self.db.query_one("SELECT * FROM relationship_settings" + _PAIR, pair)
        sources = self.db.query(_SOURCES, (*pair, 0, WINDOW)) if row else []
        voice = override or (Voice.model_validate_json(row["voice_json"]) if row else Voice())
        muted = set(json.loads(row["muted_json"])) if row else set()
        turn = read_turn(query) if isinstance(query, str) else query
        now = datetime.now(timezone.utc)
        state = feelings(self.db, person, soul, detail=detail, setting=disposition, voice=voice.model_dump(), now=now)
        history = self.db.query(
            "SELECT e.id,e.session_id,e.platform,e.occurred_at AS at,e.time_estimated,"
            " substr(e.content,1,501) AS content,r.excluded FROM relationship_sources r"
            " JOIN relationship_insights i ON i.event_id=r.event_id JOIN raw_events e ON e.id=r.event_id"
            " WHERE r.person_id=? AND r.soul_id=? AND r.excluded=0 AND i.category='style'"
            " ORDER BY r.spoken_at DESC,r.seq DESC LIMIT 128", pair,
        ) if len(sources) == WINDOW else []
        observations = insights(self.db, pair, detail=detail) if row else []
        episodic = {i["id"] for i in observations if i["retention"] in ("temporary", "past")}
        auto = infer([(r["id"], r["content"]) for r in sources if r["id"] not in episodic],
                     muted=muted, turn=turn, detail=detail,
                     history=[(r["id"], r["content"]) for r in history])
        evidence = auto.pop("evidence")
        signals = auto.pop("signals")
        current = auto.pop("current")
        manual = {k: row[k] if row else None for k in ("impression", "attitude")}
        if not detail:
            # The host receives prose only. An explicitly empty field suppresses that observation.
            # A request to listen or step back takes priority over standing style notes for this turn.
            replies = self._recent_replies(person, soul) if sources and (voice.phrases or state["threads"]) else []
            stage, bond = standing(self.db, person, soul) if state["enabled"] and state["owner"] else (0, "")
            state["close"] = stage >= 3
            habits, pace = _methods(manual["attitude"], signals, observations, muted)
            direction = plan(state, query if isinstance(query, str) else "", turn, replies, habits=habits, pace=pace)
            if direction.restrained:
                turn = turn._replace(serious=True, no_phrases=True)
            values = {k: auto[k] if v is None or turn.quiet else v for k, v in manual.items()}
            if direction.restrained:
                values.update(impression="", attitude="")
            turns = (
                self.db.query_one("SELECT COUNT(*) FROM relationship_sources" + _PAIR + " AND excluded=0", pair)[0]
                if voice.phrases
                else 0
            )
            if direction.restrained and (voice.initiative != "auto" or voice.initiative_own):
                voice = voice.model_copy(update={"initiative": "auto", "initiative_own": ""})
            # Right after a quarrel or a wish to be left alone, being close is nothing to act on.
            tense = any(t["kind"] in ("space", "repair") and not t["inferred"] for t in state["threads"])
            values["bond"] = "" if direction.restrained or tense else bond
            values["growth"] = ""
            if (state["owner"] and state["enabled"] and not state["locked"] and not state["paused"]
                    and not tense and not direction.restrained and not turn.serious and not turn.denied
                    and manual["attitude"] is None and isinstance(query, str)):
                values["growth"] = growth.for_turn(self.db, person, soul, _ms(now), direction.intent, query)
            values["voice"] = voice.guidance(turn, turns=turns, recent_replies=replies)
            values.update(
                disposition=state["disposition"],
                intent=direction.intent,
                direction=direction.text,
                method=direction.method,
                step=direction.step if override is not None else "",
                why=direction.why,
                example=opening(direction.opening, state["disposition"], direction.subject)
                if override is not None
                else "",
                hold_style=turn.no_phrases,
                neutral_address=direction.neutral_address,
                hold_mood=bool(direction.method or direction.text or state["current"] or state["threads"] or state["felt"] or turn.quiet),
            )
            values["understanding"] = applicable(observations, query) if isinstance(query, str) and not turn.quiet else ""
            values["current"] = current
            felt = state["felt"]
            values["felt"] = (f"{felt['mood']}。" + (f"{felt['why'].rstrip('。')}。" if felt["why"] else "")
                              + "让它自然影响你的语气，不用说出来。") if felt else ""
            return values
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
            "feelings": state,
            "growth": growth.patterns(self.db, person, soul, _ms(now)) if state["owner"] else [],
            "voice": voice.model_dump(),
            "muted": sorted(muted),
            "insights": observations,
            "signals": signals,
            "automatic": auto,
            "evidence": [
                {
                    "id": r["id"],
                    "session_id": r["session_id"],
                    "at": r["at"],
                    "time_estimated": bool(r["time_estimated"]),
                    "platform": r["platform"],
                    "excluded": bool(r["excluded"]),
                    "excerpt": r["content"][:140] + ("…" if len(r["content"]) > 140 else ""),
                    "label": "已忽略" if r["excluded"] else " · ".join(labels[r["id"]]),
                }
                for r in {s["id"]: s for s in [*sources, *history, *excluded]}.values()
                if r["id"] in labels or r["excluded"]
            ],
        }

    def get(self, person: str, soul: str) -> dict[str, Any]:
        with self.db.tx():
            self._validate(person, soul)
            return self._read(person, soul, detail=True)

    def earlier(self, person: str, soul: str, before: str) -> dict[str, Any]:
        with self.db.tx():
            self._validate(person, soul)
            return earlier_moments(self.db, person, soul, before)

    def preview(self, person: str, soul: str, request: StylePreview) -> dict[str, Any]:
        with self.db.tx():
            self._validate(person, soul)
            return self._read(
                person, soul, detail=False, query=request.query, override=request.voice, disposition=request.disposition
            )

    def hint(self, person: str, soul: str, query: str | Turn = "") -> str:
        return self.for_turn(person, soul, query).text

    def for_turn(
        self, person: str, soul: str, query: str | Turn = "", *, blocked: Callable[[str], bool] | None = None
    ) -> Hint:
        with self.db.tx():
            self._validate(person, soul)
            values = self._read(person, soul, detail=False, query=query)
        text = "\n".join(
            f"{label}：{values[k]}"
            for k, label in (
                ("felt", "你此刻的心情"),
                ("direction", "这次怎么回应"),
                ("bond", "你们现在"),
                ("method", "这次怎么解决"),
                ("growth", "相处中养成的习惯"),
                ("understanding", "默契线索"),
                ("impression", "相处印象"),
                ("attitude", "回应倾向"),
                ("voice", "说话方式"),
                ("current", "这一次优先"),
            )
            if values[k] and not (blocked and blocked(values[k]))
        )
        return Hint(text, values["hold_style"], values["neutral_address"], values["hold_mood"])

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
            if body.insight_id:
                if not c.execute(
                    "INSERT INTO insight_revisions(event_id,revision,meaning,corrected_at)"
                    " SELECT r.event_id,?,?,? FROM relationship_sources r JOIN relationship_insights i"
                    " ON i.event_id=r.event_id WHERE r.person_id=? AND r.soul_id=? AND r.event_id=?"
                    " AND i.category!='style'", (body.revision + 1, body.meaning, utcnow(), *pair, body.insight_id),
                ).rowcount:
                    raise NotFound("找不到这段关系里的线索")
            if body.reading:
                correct(c, person, soul, body.reading)
            patch = body.model_dump(exclude_unset=True)
            c.execute(
                "UPDATE relationship_settings SET impression=?,attitude=?,paused=?,voice_json=?,muted_json=?,"
                " disposition=?,revision=revision+1" + _PAIR,
                (
                    *[patch.get(k, old[k]) for k in ("impression", "attitude", "paused")],
                    body.voice.model_dump_json() if body.voice else old["voice_json"],
                    json.dumps(sorted(set(body.muted))) if body.muted is not None else old["muted_json"],
                    body.disposition or old["disposition"],
                    *pair,
                ),
            )
            return self._read(*pair, detail=True)
