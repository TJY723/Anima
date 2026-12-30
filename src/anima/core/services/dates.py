"""Birthdays, anniversaries and appointments a companion keeps in mind.

Days are calendar days where the owner lives, so every reader says how far that is from UTC.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, timedelta, timezone
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core import textsearch
from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.chat_scope import whose
from anima.core.services.permissions import PermissionService

LIMIT = 100
_DAY = re.compile(r"(?<!\d)(?:(\d{4})\s*[年/-]\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]")
_LUNAR = re.compile(r"(?:农历|阴历|旧历)\s*$")
_EVERY_YEAR = re.compile(r"生日|纪念日|周年|诞辰|忌日")
_FILLER = re.compile(r"我们?的?|你们?的?|一起|的|和|去")
_ANY_DAY = re.compile(r"(?:什么|哪些|重要|特别).{0,4}(?:日子|日期|安排)|纪念日")


class DateIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=40)
    month: int = Field(ge=1, le=12)
    day: int = Field(ge=1, le=31)
    year: int | None = Field(None, ge=1900, le=2200)
    yearly: bool = True
    lead_days: int = Field(7, ge=0, le=60)
    memory_id: str | None = Field(None, max_length=100)

    @model_validator(mode="after")
    def real(self) -> DateIn:
        if not self.yearly and self.year is None:
            raise ValueError("只过一次的日子需要写上年份")
        try:
            date(self.year or 2000, self.month, self.day)
        except ValueError:
            raise ValueError("没有这一天，请核对月份和日期") from None
        return self


def local_today(offset: int | None = None) -> date:
    """Today for someone ``offset`` minutes east of UTC, or on this computer."""
    now = datetime.now(timezone.utc)
    return (now.astimezone() if offset is None else now + timedelta(minutes=offset)).date()


def _in_year(year: int, month: int, day: int) -> date:
    try:
        return date(year, month, day)
    except ValueError:  # Born on 29 February: the last day of the month in other years.
        return date(year, 2, 28)


def next_on(row: dict[str, Any], today: date) -> date:
    """The coming occurrence. A day that happens only once may already be over."""
    if not row["yearly"]:
        return date(row["year"], row["month"], row["day"])
    year = max(today.year, row["year"] or 0)
    on = _in_year(year, row["month"], row["day"])
    return on if on >= today else _in_year(year + 1, row["month"], row["day"])


class DateService:
    def __init__(self, db: Database, permissions: PermissionService, owner_id: str, global_namespace_id: str) -> None:
        self.db = db
        self.permissions = permissions
        self.owner = owner_id
        self.global_ns = global_namespace_id

    def _spaces(self, soul: str) -> list[str]:
        """The companion's own memories about the owner, then "about me" when it may read that."""
        row = self.db.query_one(
            "SELECT COALESCE(c.character_namespace_id,a.namespace_id) AS ns FROM principals p"
            " LEFT JOIN characters c ON c.id=p.id LEFT JOIN agents a ON a.id=p.id"
            " WHERE p.id=? AND p.archived_at IS NULL", (soul,))
        if not row or not row["ns"]:
            raise NotFound("未找到这位伙伴")
        return [row["ns"], *([self.global_ns] if self.permissions.can(soul, self.global_ns, "read") else [])]

    @staticmethod
    def _public(row: Any, today: date) -> dict[str, Any]:
        item = {k: row[k] for k in ("id", "title", "month", "day", "year", "lead_days", "memory_id")}
        on = next_on(dict(row), today)
        return {**item, "yearly": bool(row["yearly"]), "next_on": on.isoformat(), "days": (on - today).days,
                "turns": on.year - row["year"] if row["yearly"] and row["year"] and on.year > row["year"] else None}

    def all(self, soul: str, today: date) -> list[dict[str, Any]]:
        self._spaces(soul)
        rows = [self._public(r, today) for r in self.db.query("SELECT * FROM soul_dates WHERE soul_id=?", (soul,))]
        # What is coming first, then what is over, the most recent of it on top.
        return sorted(rows, key=lambda r: (r["days"] < 0, abs(r["days"]), r["title"]))

    def _checked(self, soul: str, body: DateIn) -> tuple:
        spaces = self._spaces(soul)
        if body.memory_id:
            row = self.db.query_one("SELECT namespace_id FROM memories WHERE id=? AND deleted_at IS NULL", (body.memory_id,))
            if not row or row["namespace_id"] not in spaces:
                raise PolicyViolation("这条记忆不属于当前伙伴，不能作为来源")
        return (body.title, body.month, body.day, body.year, int(body.yearly), body.lead_days, body.memory_id)

    def add(self, soul: str, body: DateIn) -> str:
        with self.db.tx() as c:
            values = self._checked(soul, body)
            if c.execute("SELECT COUNT(*) FROM soul_dates WHERE soul_id=?", (soul,)).fetchone()[0] >= LIMIT:
                raise PolicyViolation(f"每位伙伴最多记 {LIMIT} 个日子，请先移除不再需要的")
            did, now = new_id("date"), utcnow()
            c.execute("INSERT INTO soul_dates(id,soul_id,title,month,day,year,yearly,lead_days,memory_id,created_at,"
                      "updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", (did, soul, *values, now, now))
        return did

    def change(self, soul: str, date_id: str, body: DateIn) -> None:
        with self.db.tx() as c:
            values = self._checked(soul, body)
            if not c.execute("UPDATE soul_dates SET title=?,month=?,day=?,year=?,yearly=?,lead_days=?,memory_id=?,"
                             "updated_at=? WHERE id=? AND soul_id=?", (*values, utcnow(), date_id, soul)).rowcount:
                raise NotFound("这个日子已经移除")

    def remove(self, soul: str, date_id: str) -> None:
        with self.db.tx() as c:
            if not c.execute("DELETE FROM soul_dates WHERE id=? AND soul_id=?", (date_id, soul)).rowcount:
                raise NotFound("这个日子已经移除")

    # ------------------------------------------------------------------ found in memories, added only by the owner

    def suggestions(self, soul: str, today: date, met: date | None = None) -> list[dict[str, Any]]:
        spaces = self._spaces(soul)
        rows = self.db.query("SELECT month,day,yearly,year,memory_id FROM soul_dates WHERE soul_id=?", (soul,))
        used = {r["memory_id"] for r in rows}
        known = {(r["month"], r["day"]) for r in rows}
        found: list[dict[str, Any]] = []

        def offer(title: str, month: int, day: int, year: int | None, yearly: bool, memory: str | None, text: str) -> None:
            try:
                body = DateIn(title=title[:40], month=month, day=day, year=year, yearly=yearly, memory_id=memory)
            except ValueError:
                return
            if (month, day) in known or (not yearly and next_on(body.model_dump(), today) < today):
                return
            known.add((month, day))
            found.append({**body.model_dump(exclude={"lead_days"}), "text": text[:120]})

        marks = ",".join("?" * len(spaces))
        for m in self.db.query(
            f"SELECT id,content,kind FROM memories WHERE namespace_id IN ({marks}) AND deleted_at IS NULL AND realm='reality'"
            " AND temporal!='expired' AND epistemic IN ('user_confirmed','user_stated') AND content GLOB '*[0-9０-９]*月*'"
            " ORDER BY updated_at DESC, id DESC LIMIT 400", tuple(spaces)):
            text = unicodedata.normalize("NFKC", m["content"])
            hit = _DAY.search(text)
            if m["id"] in used or not hit or _LUNAR.search(text[:hit.start()]):
                continue
            yearly = bool(_EVERY_YEAR.search(text))
            year = int(hit[1]) if hit[1] else None
            if not yearly and year is None:
                try:  # "10 月 3 日去看海" means the coming one.
                    year = next_on({"yearly": 1, "year": None, "month": int(hit[2]), "day": int(hit[3])}, today).year
                except ValueError:
                    continue
            clause = "我的生日" if re.search(r"我的?生日", text) else re.split(r"[\n。！？!?；;]", text.strip(), maxsplit=1)[0]
            offer(clause.strip(), int(hit[2]), int(hit[3]), year, yearly, m["id"], m["content"])
        if met and (today - met).days >= 7:
            offer("相识纪念日", met.month, met.day, met.year, True, None, "你们认识的那一天")
        return found[:8]

    # ------------------------------------------------------------------ what a companion has in mind while talking

    def for_turn(self, soul: str, message: str, today: date | None = None) -> str:
        """Days that are near, or that this message is about. Only used in the owner's private chats."""
        rows = [dict(r) for r in self.db.query("SELECT * FROM soul_dates WHERE soul_id=?", (soul,))]
        if not rows:
            return ""
        today = today or local_today()
        any_day = bool(_ANY_DAY.search(message))
        near = []
        for row in rows:
            on = next_on(row, today)
            left = (on - today).days
            asked = any_day or textsearch.overlap_score(_FILLER.sub(" ", row["title"]), message) >= 0.3
            if 0 <= left <= row["lead_days"] or asked:
                near.append((not asked, abs(left), on, left, row))
        lines = []
        for _, _, on, left, row in sorted(near, key=lambda x: (x[0], x[1], x[4]["id"]))[:4]:
            when = "就是今天" if not left else "明天" if left == 1 else f"{left} 天后" if left > 0 else f"{-left} 天前"
            turns = on.year - row["year"] if row["yearly"] and row["year"] else 0
            lines.append(f"- {on.year}年{on.month}月{on.day}日（{when}）：{whose(row['title'])}" + (f"，第 {turns} 年" if turns > 0 else ""))
        return f"今天是 {today.year}年{today.month}月{today.day}日。\n" + "\n".join(lines) if lines else ""
