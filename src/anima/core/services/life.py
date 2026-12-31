"""A companion's own life: an imagined day, a diary of what was really said, and a first word now and then.

The day, diary, messages and interest sharing each start off. Turning one on approves exactly the model
shown on that screen; another model needs another yes.
"""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from anima.core.db import Database, utcnow
from anima.core.errors import AnimaError, Conflict, NotFound, PolicyViolation
from anima.core.services.care import TALKING, TOPICS, Care, Topic
from anima.core.services.daily import Daily
from anima.core.services.dates import DateService
from anima.core.services.feelings import feelings
from anima.core.services.gateway import ModelGateway
from anima.core.services.journal import Journal, WriteIn
from anima.core.services.outside import OutsideService
from anima.core.services.pen import Author, Here, Pen, moment
from anima.core.services.story_writer import StoryWriter
from anima.core.services.storytelling import permitted
from anima.core.services.world import clip

log = logging.getLogger("anima.life")
RETRY = timedelta(minutes=30)
TRIES = 6  # Calls a day for one companion, failures included. Three are enough on an ordinary day.


class Ask(BaseModel):
    """Something the owner wants to be asked about, such as practising on Wednesdays."""

    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    id: str = Field(pattern=r"^[0-9A-Za-z_-]{1,24}$")
    text: str = Field(min_length=1, max_length=60)
    days: list[int] = Field(default_factory=list, max_length=7)
    hour: int = Field(default=9, ge=0, le=23)

    @field_validator("text")
    @classmethod
    def plain(cls, value: str) -> str:
        if "\n" in value or not permitted(value):
            raise ValueError("只写一行，也不要包含密码、密钥这类内容")
        return value

    @field_validator("days")
    @classmethod
    def real(cls, value: list[int]) -> list[int]:
        if any(not 0 <= d <= 6 for d in value):
            raise ValueError("星期几写错了")
        return sorted(set(value))


class LifeIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    day: bool
    journal: bool
    care: bool
    share: bool | None = None
    care_paused: bool | None = None
    revision: int | None = Field(default=None, ge=0)
    weekly: int = Field(default=2, ge=1, le=7)
    quiet_from: int = Field(default=22, ge=0, le=23)
    quiet_to: int = Field(default=8, ge=0, le=23)
    topics: list[Topic] = Field(default_factory=lambda: list(TOPICS), max_length=len(TOPICS))
    asks: list[Ask] | None = Field(default=None, max_length=8)  # Left out by older pages, which must not clear them.
    model: str = Field(default="", max_length=40)

    @field_validator("asks")
    @classmethod
    def unique(cls, value: list[Ask] | None) -> list[Ask] | None:
        if value and len({a.id for a in value}) != len(value):
            raise ValueError("每件事需要不同的编号，请刷新后再试")
        return value


class LifeService:
    def __init__(self, db: Database, gateway: ModelGateway, writer: StoryWriter, dates: DateService, outside: OutsideService,
                 owner_id: str) -> None:
        self.db = db
        self.gateway = gateway
        self.outside = outside
        self.owner = owner_id
        self.pen = Pen(db, gateway, writer, owner_id)
        self.day = Daily(db, self.pen)
        self.journal = Journal(db, self.pen)
        self.care = Care(db, self.pen, dates, outside, self.day, self._saved)
        self._active = threading.Lock()
        self._retry: dict[str, datetime] = {}

    # ------------------------------------------------------------------ settings

    def _save_options(self, soul: str, revision: int, share: bool, paused: bool) -> None:
        # These settings stay out of topics_json, which remains readable by 1.5.
        with self.db.tx() as c:
            c.execute("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key)"
                      " DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
                      ("life.options." + soul, json.dumps({"revision": revision + 1, "share": share, "care_paused": paused}), utcnow()))

    def _saved(self, soul: str) -> dict[str, Any]:
        row = self.db.query_one("SELECT l.*,o.value_json AS options FROM soul_life l"
                                " LEFT JOIN settings o ON o.key='life.options.'||l.soul_id WHERE l.soul_id=?", (soul,))
        if not row:
            return {"day": False, "journal": False, "care": False, "share": False, "care_paused": False, "revision": 0,
                    "weekly": 2, "quiet_from": 22, "quiet_to": 8,
                    "topics": list(TOPICS), "asks": [], "tz": None, "target": None, "since": None, "notice": ""}
        flags = json.loads(row["options"] or "{}")
        return {"day": bool(row["day_on"]), "journal": bool(row["journal_on"]), "care": bool(row["care_on"]),
                "share": flags.get("share") is True, "care_paused": flags.get("care_paused") is True, "revision": flags.get("revision", 0),
                **{k: row[k] for k in ("weekly", "quiet_from", "quiet_to", "tz", "since", "notice")},
                "topics": json.loads(row["topics_json"]), "asks": json.loads(row["asks_json"]), "target": json.loads(row["target_json"] or "null")}

    def here(self, soul: str, tz: int | None = None) -> Here:
        return Here(tz if tz is not None else self._saved(soul)["tz"])

    def read(self, soul: str) -> dict[str, Any]:
        author, saved, target = self.pen.author(soul), self._saved(soul), self.pen.target()
        on = saved["day"] or saved["journal"] or saved["care"]
        stale = on and saved["target"] != target
        if stale:
            notice = "对话模型换过了，确认后再继续" if target else "对话模型已移除，先停在这里"
        elif on and self.gateway.get_policy()["paused"]:
            notice = "你在「整理规则」里暂停了后台任务，TA 也跟着休息"
        elif author.paused and (saved["journal"] or saved["care"]):
            notice = "你暂停了 TA 从聊天里学习，日记和主动关心也跟着停下"
        else:
            notice = saved["notice"] if on else ""
        return {**{k: saved[k] for k in ("day", "journal", "care", "share", "care_paused", "revision",
                                         "weekly", "quiet_from", "quiet_to", "topics", "asks")},
                "model": target and {"key": self.pen.key(target), "provider_name": target["provider_name"],
                                     "model": target["model"]},
                "stale": bool(stale), "notice": notice, "tries": TRIES}

    def configure(self, soul: str, body: LifeIn, tz: int) -> dict[str, Any]:
        with self.db.tx() as c:
            self.pen.author(soul)
            saved = self._saved(soul)
            if body.revision is not None and body.revision != saved["revision"]:
                raise Conflict("另一端刚改过生活设置，已重新读取，请核对后再保存")
            share = saved["share"] if body.share is None else body.share
            paused = saved["care_paused"] if body.care_paused is None else body.care_paused
            asks = saved["asks"] if body.asks is None else [a.model_dump() for a in body.asks]
            on = body.day or body.journal or body.care
            # Revoking a switch or pausing must still work after the model was removed or changed.
            reduce = (not body.model and saved["target"] and not (share and not saved["share"])
                      and not (saved["care_paused"] and not paused)
                      and all(not getattr(body, k) or saved[k] for k in ("day", "journal", "care"))
                      and all(getattr(body, k) == saved[k] for k in ("weekly", "quiet_from", "quiet_to", "topics"))
                      and asks == saved["asks"])
            target = (saved["target"] if reduce else self.pen.approved(body.model)) if on else None
            if body.care and not body.topics and not asks and not share and saved["topics"] and not saved["asks"] and not saved["share"]:
                raise PolicyViolation("至少留一类可以提起的事，或者直接关掉主动开口")
            since = saved["since"] if saved["journal"] else None
            if body.journal and not since:
                # Days before this moment are only written about when the owner picks them.
                since = Here(tz).today.isoformat()
            # The day's count stays, so switching off and on does not allow more calls.
            c.execute(
                "INSERT INTO soul_life(soul_id,day_on,journal_on,care_on,weekly,quiet_from,quiet_to,topics_json,"
                "asks_json,tz,target_json,since,notice,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'',?) ON CONFLICT(soul_id) DO UPDATE SET "
                + ",".join(f"{k}=excluded.{k}" for k in ("day_on", "journal_on", "care_on", "weekly", "quiet_from", "quiet_to",
                                                         "topics_json", "asks_json", "tz", "target_json", "since", "notice", "updated_at")),
                (soul, body.day, body.journal, body.care, body.weekly, body.quiet_from, body.quiet_to,
                 json.dumps([t for t in TOPICS if t in body.topics]), json.dumps(asks, ensure_ascii=False), tz,
                 json.dumps(target, ensure_ascii=False) if target else None, since, utcnow()))
            self._save_options(soul, saved["revision"], share, paused)
            if not body.care or paused or saved["target"] != target:
                self.care.silence(soul)
            else:
                self.care.waiting(soul, Here(tz))  # Invalidate a removed topic or appointment immediately.
        self._retry.pop(soul, None)
        return self.read(soul)

    def _note(self, soul: str, text: str) -> None:
        with self.db.tx() as c:
            c.execute("UPDATE soul_life SET notice=? WHERE soul_id=? AND notice!=?", (text, soul, text))

    # ------------------------------------------------------------------ what the pages show

    def home(self, soul: str, tz: int) -> dict[str, Any]:
        """For the first page. ``life`` says which switches are on, so the page can offer the others."""
        saved, here = self._saved(soul), Here(tz)
        if saved["tz"] is not None and saved["tz"] != tz:
            # Travel and summer time: the companion's evenings follow the owner's.
            with self.db.tx() as c:
                c.execute("UPDATE soul_life SET tz=? WHERE soul_id=?", (tz, soul))
        return {"life": {k: saved[k] for k in ("day", "journal", "care")}, "outside": self.outside.page(soul, here),
                "today": self.day.read(soul, here) if saved["day"] else None,
                "note": self.care.waiting(soul, here) if saved["care"] else None}

    def for_turn(self, soul: str, message: str) -> str:
        """The caller must ensure a private conversation with the owner."""
        saved = self._saved(soul)
        return self.day.for_turn(soul, message, Here(saved["tz"])) if saved["day"] else ""

    def around(self, soul: str, message: str) -> str:
        """What is true outside today. The caller must ensure a private conversation with the owner."""
        return self.outside.for_turn(soul, message, Here(self._saved(soul)["tz"]))

    # ------------------------------------------------------------------ writing now, because the owner asked

    def _now(self, soul: str, work) -> Any:
        if not self._active.acquire(blocking=False):
            raise Conflict("正在写，请等一会儿再试")
        try:
            return work(self.pen.author(soul))
        finally:
            self._active.release()

    def rewrite_day(self, soul: str, tz: int) -> dict[str, Any] | None:
        saved, here = self._saved(soul), Here(tz)
        if not saved["day"] or not saved["target"]:
            raise PolicyViolation("请先打开「TA 的一天」")
        if saved["target"] != self.pen.target():
            raise Conflict("对话模型换过了，请重新确认生活设置")
        self._now(soul, lambda author: self._write_day(
            author, here, saved["target"], lambda: self._saved(soul)["revision"] == saved["revision"]
            and self.pen.target() == saved["target"] and Here(tz).today == here.today))
        return self.day.read(soul, here)

    def write_entry(self, soul: str, body: WriteIn, tz: int) -> dict[str, Any]:
        try:
            day = date.fromisoformat(body.day)
        except ValueError:
            raise PolicyViolation("没有这一天，请核对日期") from None
        target = self.pen.approved(body.model)
        entry = self._now(soul, lambda author: self.journal.write(author, body.kind, day, Here(tz), target))
        return self.journal.get(soul, entry)

    def dismiss(self, soul: str, note: str, *, never: bool = False) -> None:
        with self.db.tx() as c:
            row = c.execute("SELECT topic,cause FROM care_notes WHERE id=? AND soul_id=?", (note, soul)).fetchone()
            self.care.close(soul, note, "dismissed")
            if not never or not row:
                return
            saved = self._saved(soul)
            topics, asks, share = saved["topics"], saved["asks"], saved["share"]
            if row["cause"].startswith("ask:"):
                asks = [a for a in asks if a["id"] != row["cause"].split(":")[1]]
            elif row["cause"].startswith("interest:"):
                share = False
            else:
                topic = "weather" if row["cause"].startswith("sky:") else row["topic"]
                topics = [t for t in topics if t != topic]
            c.execute("UPDATE soul_life SET topics_json=?,asks_json=?,care_on=?,updated_at=? WHERE soul_id=?",
                      (json.dumps(topics), json.dumps(asks, ensure_ascii=False), int(bool(topics or asks or share)), utcnow(), soul))
            self._save_options(soul, saved["revision"], share, saved["care_paused"])

    # ------------------------------------------------------------------ writing by itself

    def _allowed(self, soul: str, here: Here) -> bool:
        """Count one call before it is made. A model that keeps failing must not run up a bill."""
        today = here.today.isoformat()
        with self.db.tx() as c:
            return c.execute(
                "UPDATE soul_life SET tries=CASE WHEN tried_on=? THEN tries+1 ELSE 1 END,tried_on=?"
                " WHERE soul_id=? AND (tried_on!=? OR tries<?)", (today, today, soul, today, TRIES)).rowcount > 0

    def _write_day(self, author: Author, here: Here, target: dict[str, str], current: Callable[[], bool]) -> None:
        self.day.write(author, here, target, self._mood(author.id, here), self.outside.for_day(author.id, here),
                       self.outside.suits(author.id, here), current=current)

    def _mood(self, soul: str, here: Here) -> str:
        state = feelings(self.db, self.owner, soul, now=here.now)
        return state["mood"] if state["enabled"] and not state["inferred"] else ""

    def tick(self, cancel: threading.Event | None = None) -> None:
        """Called by the background worker, which already checked the pause switch and quiet price hours."""
        now = moment(utcnow())
        target = self.pen.target()
        for row in self.db.query("SELECT l.soul_id FROM soul_life l JOIN principals p ON p.id=l.soul_id AND p.archived_at IS NULL"
                                 " WHERE l.day_on OR l.journal_on OR l.care_on ORDER BY l.soul_id"):
            soul = row["soul_id"]
            if cancel and cancel.is_set():
                return
            saved = self._saved(soul)
            if saved["target"] != target or not target or now < self._retry.get(soul, now):
                continue
            if not self._active.acquire(blocking=False):
                return
            try:
                self._live(soul, saved, target, cancel)
                self._note(soul, "")
            except AnimaError as exc:
                log.info("A companion could not write (%s)", type(exc).__name__)
                self._retry[soul] = now + RETRY
                if not isinstance(exc, (Conflict, NotFound)):
                    self._note(soul, clip(str(exc), 160))
            finally:
                self._active.release()

    def _live(self, soul: str, saved: dict[str, Any], target: dict[str, str], cancel: threading.Event | None) -> None:
        here, author = Here(saved["tz"]), self.pen.author(soul)

        def go_on() -> bool:
            current = self._saved(soul)
            return (not (cancel and cancel.is_set()) and self.gateway.background_allowed()
                    and current["revision"] == saved["revision"] and current["tz"] == saved["tz"]
                    and Here(current["tz"]).today == here.today and self.pen.target() == target
                    and self.pen.author(soul) == author)

        if saved["day"] and self.day.missing(soul, here) and go_on() and self._allowed(soul, here):
            self._write_day(author, here, target, go_on)
        if author.paused:
            return
        if saved["journal"] and saved["since"] and go_on():
            last = self.care.last_said(soul)
            idle = not last or here.now - moment(last["occurred_at"]) > TALKING / 4
            found = self.journal.due(soul, date.fromisoformat(saved["since"]), here, idle=idle)
            if found and self._allowed(soul, here):
                self.journal.write(author, *found, here, target, current=go_on)
        if saved["care"] and not saved["care_paused"] and go_on():
            # The day or diary may have taken minutes. Start with a fresh local clock.
            here = Here(saved["tz"])
            reason = self.care.due(soul, saved, here)
            if reason and self._allowed(soul, here):
                self.care.write(author, reason, here, target, current=go_on)
