"""What everything a companion writes on its own has in common: who writes, with which approved model, and when."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, ModelGatewayError, NotFound, PolicyViolation
from anima.core.services.gateway import ModelGateway, extract_json_object
from anima.core.services.manner import saved, writing_note
from anima.core.services.story_writer import StoryWriter
from anima.core.services.storytelling import permitted


def moment(value: str) -> datetime:
    at = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


@dataclass(frozen=True)
class Here:
    """The owner's wall clock. ``tz`` is minutes east of UTC, or None for this computer's own."""

    tz: int | None = None
    now: datetime = field(default_factory=lambda: moment(utcnow()))

    def local(self, at: datetime | None = None) -> datetime:
        at = at or self.now
        return (at.astimezone() if self.tz is None else at.astimezone(timezone(timedelta(minutes=self.tz))))

    @property
    def today(self) -> date:
        return self.local().date()

    @property
    def shift(self) -> float:
        """The distance from UTC as a fraction of a day, for SQLite's day numbers."""
        return self.local().utcoffset() / timedelta(days=1)

    def end_of(self, day: date) -> datetime:
        """The last moment of a calendar day, in UTC."""
        midnight = datetime(day.year, day.month, day.day, tzinfo=self.local().tzinfo) + timedelta(days=1)
        return midnight.astimezone(timezone.utc) - timedelta(seconds=1)


@dataclass(frozen=True)
class Author:
    id: str
    name: str
    card: dict[str, str]
    style: dict[str, Any]
    paused: bool

    @property
    def intro(self) -> str:
        lines = [f"{k}：{v}" for k, v in self.card.items()]
        if self.style.get("guidance"):
            lines.append(self.style["guidance"])
        if self.style.get("avoid"):
            lines.append("不使用这些说法：" + "、".join(self.style["avoid"]))
        return "你的设定：\n" + "\n".join(lines) if lines else ""


class Pen:
    def __init__(self, db: Database, gateway: ModelGateway, writer: StoryWriter, owner_id: str) -> None:
        self.db = db
        self.gateway = gateway
        self.writer = writer
        self.owner = owner_id

    # ------------------------------------------------------------------ the approved model

    def target(self) -> dict[str, str] | None:
        return self.gateway.writing_target("chat") or self.gateway.writing_target("extraction")

    @staticmethod
    def key(target: dict[str, str]) -> str:
        """Short enough for a page to send back what it showed."""
        return hashlib.sha256(json.dumps(target, sort_keys=True).encode()).hexdigest()[:16]

    def approved(self, key: str) -> dict[str, str]:
        target = self.target()
        if not target:
            raise PolicyViolation("请先设置一个对话模型")
        if key != self.key(target):
            raise Conflict("对话模型刚刚换过，请核对后再确认一次")
        return target

    # ------------------------------------------------------------------ the one who writes

    def author(self, soul: str) -> Author:
        row = self.db.query_one(
            "SELECT p.display_name AS name,p.kind,v.fields_json,s.modules_json,s.self_narrative FROM principals p"
            " LEFT JOIN characters c ON c.id=p.id"
            " LEFT JOIN persona_versions v ON v.character_id=p.id AND v.version=c.current_persona_version"
            " LEFT JOIN soul_profiles s ON s.principal_id=p.id WHERE p.id=? AND p.archived_at IS NULL", (soul,))
        if not row or row["kind"] not in ("character", "agent", "app"):
            raise NotFound("未找到这位伙伴")
        on = json.loads(row["modules_json"] or "{}")
        fallback = row["kind"] == "character"
        if not any(on.get(m, fallback) for m in ("persona_facets", "values_self", "affect")):
            raise PolicyViolation("这个助手只管理记忆，没有自己的生活。需要时可以在「设置」里换一种使用方式")
        said: list[tuple[str, Any]] = []
        if on.get("persona_facets", True):
            fields = json.loads(row["fields_json"] or "{}")
            said += [(label, fields.get(key)) for key, label in (
                ("description", "身份"), ("personality", "性格"), ("speaking_style", "说话方式"), ("background", "背景"))]
        if on.get("values_self", fallback):
            said.append(("自我认知", row["self_narrative"]))
        card: dict[str, str] = {}
        for label, value in said:
            text = self._field(value, row["name"])
            if text and text not in card.values():
                card[label] = text
        style, paused = self.writer.style(soul)
        if manner := saved(self.db, soul):
            style["guidance"] = (style.get("guidance") or "") + manner.habits()
        return Author(soul, row["name"], card, style, paused)

    @staticmethod
    def _field(text: Any, name: str) -> str:
        """Character cards may hold placeholders. A field with anything sensitive stays out as a whole."""
        if not isinstance(text, str) or not permitted(text):
            return ""
        return re.sub(r"\{\{user\}\}", "对方", re.sub(r"\{\{char\}\}", name, text, flags=re.I), flags=re.I).strip()[:400]

    def souls(self) -> set[str]:
        return {r["id"] for r in self.db.query("SELECT id FROM principals WHERE archived_at IS NULL")}

    # ------------------------------------------------------------------ one call

    def ask(self, rules: str, author: Author, material: str, target: dict[str, str], *, purpose: str,
            refs: list[str] | tuple[str, ...] = (), as_json: bool = True, heat: float = .7) -> str:
        return self.gateway.chat(
            [{"role": "system", "content": "\n\n".join(p for p in (rules, author.intro,
                                                                  writing_note(self.db, target["model"], [saved(self.db, author.id)])) if p)},
             {"role": "user", "content": material}],
            role=target["role"], purpose=purpose, json_mode=as_json, temperature=heat, item_refs=refs,
            approved=target).content

    @staticmethod
    def read(raw: str, shape: Any, what: str) -> Any:
        try:
            return shape.model_validate(extract_json_object(raw))
        except (ModelGatewayError, ValueError):
            raise ModelGatewayError(f"模型没有写出完整的{what}，这次没有保留") from None
