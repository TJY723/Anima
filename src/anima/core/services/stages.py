"""Where the owner and one companion stand, in words instead of points.

A stage is worked out from what is already on record: the days they really talked, and the few moments that bring
two people closer. Silence takes nothing away and a quarrel does not push anybody back, so the automatic stage only
ever moves forward. The owner can pick another one, keep it there, and put every stage into words of their own.
Those words also tell the companion how to treat the owner, in whichever app they talk.
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from anima.core.db import Database, utcnow
from anima.core.services.bond_basis import still_valid
from anima.core.services.feelings import _LINKED, _PAIR, DAY, Arc, _date, _ms

# The owner reads these lines on the page and the companion reads them before it answers, so they name nobody.
STAGES: tuple[tuple[str, str], ...] = (
    ("初识", "刚认识不久。有礼貌也有好奇心，多听少猜，不装作很熟。"),
    ("熟悉", "聊过不少次了。放松一些，会接着上次的话说，偶尔开个小玩笑。"),
    ("亲近", "相处很自在。会主动问起近况，也说自己的心情，常提起两个人之间的小事。"),
    ("交心", "彼此信得过。敢直说不同的看法和担心，心里有事也愿意讲，不只是附和。"),
    ("相伴", "是很重要的人。不用客套，听得懂没说完的话，惦记着对方的事，也给对方留空间。"),
)
# A day on which they talked counts once, a moment that brought them closer counts three times as much.
# Nobody is shown these numbers.
STEPS = (0, 4, 18, 60, 180)
MOMENT = 3
LASTING = ("warm", "plan", "miss", "delay", "kept", "letdown", "distance", "boundary", "repair", "resume", "friction")


class Words(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    name: str = Field("", max_length=12)
    how: str = Field("", max_length=140)

    @field_validator("name", "how")
    @classmethod
    def one_line(cls, value: str) -> str:
        return re.sub(r"\s+", " ", value)


class Kept(BaseModel):
    """What travels in a private companion package. The chats stay behind, so the stage has to come along."""

    model_config = ConfigDict(extra="forbid", strict=True)
    stage: int | None = Field(None, ge=1, le=5)
    held: bool = False
    words: dict[str, Words] = Field(default_factory=dict, max_length=5)
    view: str = Field("", max_length=120)
    view_by: str = Field("", pattern="^(ta|owner)?$")


def checked_words(raw: str) -> dict[str, dict[str, str]]:
    saved = json.loads(raw)
    if not isinstance(saved, dict) or any(k not in {"1", "2", "3", "4", "5"} for k in saved):
        raise ValueError("stage words")
    return {k: Words.model_validate(v).model_dump() for k, v in saved.items()}


# ---------------------------------------------------------------------- what the record says


def days_of(db: Database, person: str, soul: str, now: int) -> list[int]:
    """The first word of every day on which they talked, oldest first. Lines without a known date do not count."""
    return [int(r["t"]) for r in db.query(
        "SELECT CAST((MIN(spoken_at)-2440587.5)*86400000 AS INTEGER) AS t FROM relationship_sources"
        " WHERE person_id=? AND soul_id=? AND excluded=0 AND spoken_at>2440588 AND spoken_at<=?/86400000.0+2440587.5"
        " GROUP BY date(spoken_at,'localtime') ORDER BY t", (person, soul, now))]


def closer_of(db: Database, person: str, soul: str, now: int) -> tuple[list[dict[str, Any]], list[dict]]:
    """The moments that brought them closer, by the same careful rules that keep the books on trust.

    A guess by a model never counts, and neither does a line the owner took back.
    """
    arc, found, mended = Arc(.5, .5, "balanced"), [], -DAY
    for e in db.query(
            "SELECT m.event_id AS id,COALESCE(m.correction,m.kind) AS kind,m.spoken_ms AS at,m.topic,m.due_ms,"
            " m.origin='model' AND m.correction IS NULL AS inferred" + _LINKED + _PAIR
            + " AND r.excluded=0 AND m.spoken_ms<=? AND COALESCE(m.correction,m.kind) IN (SELECT value FROM json_each(?))"
            " ORDER BY m.spoken_ms,r.seq", (person, soul, now, json.dumps(LASTING))):
        before, rough = dict(arc.gains), arc.open.get(("repair", ""))
        arc.feed(e["kind"], e["topic"], e["at"], e["due_ms"], inferred=bool(e["inferred"]))
        closer = arc.gains != before
        if e["kind"] == "repair" and not e["inferred"] and rough and rough.live(e["at"]) and e["at"] - mended >= DAY:
            closer, mended = True, e["at"]
        if closer:
            found.append({"id": e["id"], "kind": e["kind"], "topic": e["topic"], "at": e["at"]})
    return found, [t for t in arc.pending(now) if not t["inferred"]]


def saved_of(db: Database, soul: str) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM soul_bonds WHERE soul_id=?", (soul,))
    if not row:
        return {"stage": None, "since_ms": None, "held": False, "words": {}, "view": "", "view_by": "", "view_at": None,
                "view_stage": None, "tried_on": "", "revision": 0}
    saved = {**dict(row), "held": bool(row["held"]), "words": checked_words(row["words_json"])}
    if saved["view_by"] == "ta" and saved["view"] and not still_valid(db, soul, saved["view_at"] or ""):
        saved.update(view="", view_by="", view_at=None, view_stage=None)
    return saved


def reached_of(saved: dict[str, Any], days: list[int], closer: list[dict[str, Any]]) -> dict[int, int]:
    """Every stage that was reached, and when. The last one is where they are now."""
    start = saved["stage"] or 1
    since = saved["since_ms"] or 0
    reached = {start: since or (days[0] if days else 0)}
    if saved["held"]:
        return reached
    total = STEPS[start - 1]
    for at, worth in sorted([(d, 1) for d in days] + [(c["at"], MOMENT) for c in closer]):
        if at <= since:
            continue
        total += worth
        while len(STEPS) > (top := max(reached)) and total >= STEPS[top]:
            reached[top + 1] = at
    return reached


def is_on(db: Database, soul: str) -> bool:
    row = db.query_one("SELECT p.kind,s.affect_enabled AS on_ FROM principals p LEFT JOIN soul_profiles s ON s.principal_id=p.id"
                       " WHERE p.id=? AND p.archived_at IS NULL", (soul,))
    return bool(row and (row["on_"] if row["on_"] is not None else row["kind"] == "character"))


def words_of(saved: dict[str, Any], stage: int) -> tuple[str, str]:
    own, (name, how) = saved["words"].get(str(stage), {}), STAGES[stage - 1]
    return own.get("name") or name, own.get("how") or how


def standing(db: Database, person: str, soul: str) -> tuple[int, str]:
    """The stage, and the line a companion gets before it answers the owner.

    The first stage stays silent unless the owner chose or wrote it: a character who is somebody's old friend by its
    own story must not be told that they have just met.
    """
    now, saved = _ms(_date(utcnow())), saved_of(db, soul)
    stage = saved["stage"] if saved["held"] else max(reached_of(saved, days_of(db, person, soul, now), closer_of(db, person, soul, now)[0]))
    if stage == 1 and not saved["stage"] and "1" not in saved["words"]:
        return stage, ""
    name, how = words_of(saved, stage)
    view = f"你想对对方说的一句（里面的「你」指对方）：「{saved['view'].strip()}」" if saved["view"] else ""
    return stage, f"{name}。{how.rstrip('。')}。{view}人物设定里写明的关系和对方提过的要求优先，不用把这些说出来。"


def keep(db: Database, soul: str, kept: Kept) -> None:
    """A companion that arrives from another computer starts from where the two of them were."""
    with db.tx() as c:
        c.execute("INSERT OR REPLACE INTO soul_bonds(soul_id,stage,since_ms,held,words_json,view,view_by,view_at,view_stage,updated_at)"
                  " VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (soul, kept.stage, _ms(_date(utcnow())) if kept.stage else None, bool(kept.stage and kept.held), words_json(kept.words),
                   kept.view, kept.view_by, utcnow() if kept.view else None, (kept.stage or 1) if kept.view else None, utcnow()))


def words_json(words: dict[str, Words]) -> str:
    return json.dumps({k: w.model_dump() for k, w in sorted(words.items()) if w.name or w.how}, ensure_ascii=False)


def packed(db: Database, owner: str, soul: str) -> dict[str, Any]:
    now, saved = _ms(_date(utcnow())), saved_of(db, soul)
    stage = max(reached_of(saved, days_of(db, owner, soul, now), closer_of(db, owner, soul, now)[0]))
    # Two who had only just met arrive as strangers, not as somebody whose owner chose that stage.
    return Kept(stage=stage if stage > 1 or saved["stage"] else None, held=saved["held"], words={k: Words.model_validate(w) for k, w in saved["words"].items()},
                view=saved["view"], view_by=saved["view_by"] if saved["view"] else "").model_dump()


def readable(conn: sqlite3.Connection) -> None:
    """For a backup from elsewhere: the words of every stage must be ones this app can read."""
    for (words,) in conn.execute("SELECT words_json FROM soul_bonds"):
        checked_words(words)
