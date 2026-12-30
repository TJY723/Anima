"""One companion's room, opened from the page our plugin brings into AstrBot.

Everything here belongs to exactly one companion. The caller has already checked that the owner opened this
room for the connection. No step takes another companion's name, and every id is checked against this one.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from anima.core.errors import NotFound, PolicyViolation
from anima.core.services import connections
from anima.core.services.aloud import SAMPLE, AloudIn
from anima.core.services.bond import BondEdit
from anima.core.services.chat_scope import personal_memories, private_chat_text
from anima.core.services.dates import DateIn, local_today
from anima.core.services.feelings import feelings
from anima.core.services.journal import EntryPatch, WriteIn
from anima.core.services.life import LifeIn
from anima.core.services.manner import MannerIn
from anima.core.services.memory_actions import Batch, MemoryActions, SelectedMemory
from anima.core.services.outside import CityIn, OutsideIn
from anima.core.services.reminders import NewReminder, ReminderEdit, ReminderRules
from anima.core.services.stickers import LookAt, Several, StickerEdit, StickerRules

if TYPE_CHECKING:
    from anima.core.instance import Anima

PAGE = 30
_FIELDS = "id,content,kind,pinned,locked,temporal,epistemic,cues,revision,occurred_at,created_at,updated_at,source_platform"


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class Step(Shape):
    do: str = Field(min_length=1, max_length=24, pattern=r"^[a-z_]+$")
    tz: int = Field(0, ge=-840, le=840)
    data: dict[str, Any] = Field(default_factory=dict, max_length=40)
    # Set for words typed in a chat, so that they only ever work for the owner.
    sender_tag: str | None = Field(None, pattern="^[a-f0-9]{64}$")


class Nothing(Shape):
    pass


class One(Shape):
    id: str = Field(min_length=1, max_length=120)


class Look(Shape):
    q: str = Field("", max_length=200)
    show: Literal["all", "pinned", "trash"] = "all"
    offset: int = Field(0, ge=0, le=100_000)


class Remember(Shape):
    content: str = Field(min_length=1, max_length=4000)
    pinned: bool = False
    cues: str = Field("", max_length=300)


class Change(SelectedMemory):
    content: str | None = Field(None, min_length=1, max_length=4000)
    cues: str | None = Field(None, max_length=300)


class Mark(SelectedMemory):
    action: Literal["pin", "unpin", "lock", "unlock", "trash", "restore"]


class Settle(One):
    content: str | None = Field(None, min_length=1, max_length=4000)
    replace: bool = False


class Line(Shape):
    view: Literal["all", "key", "diary"] = "all"
    before: str = Field("", max_length=160)


class Entry(One, EntryPatch):
    pass


class DateChange(DateIn):
    id: str = Field(min_length=1, max_length=120)


class Words(Shape):
    personality: str = Field("", max_length=4000)
    speaking_style: str = Field("", max_length=4000)
    background: str = Field("", max_length=8000)


class Mood(Shape):
    mood: str = Field(min_length=1, max_length=24)
    note: str = Field("", max_length=160)


class Say(Shape):
    message: str = Field(min_length=1, max_length=2000)


class Dismiss(One):
    never: bool = False


class Send(Shape):
    on: bool


class NewSticker(Shape):
    name: str = Field("", max_length=300)
    data: str = Field(min_length=16, max_length=2_700_000)


class LookSticker(One, LookAt):
    pass


class ChangeSticker(One, StickerEdit):
    pass


class Stickers(Several, Shape):
    pass


class ReminderChange(One, ReminderEdit):
    pass


class Room:
    def __init__(self, core: Anima, link: dict[str, Any], tz: int, *, may_deliver: bool,
                 deliver: Callable[[bool], Any], wake: Callable[[], Any] | None = None) -> None:
        self.a, self.link, self.tz = core, link, tz
        self.soul: str = link["soul_id"]
        self.space: str = core.characters.get(self.soul)["character_namespace_id"]
        self.may_deliver, self._deliver, self._wake = may_deliver, deliver, wake

    def act(self, step: Step) -> dict[str, Any]:
        found = STEPS.get(step.do)
        if not found:
            raise PolicyViolation("插件比 Anima 新，请先更新 Anima")
        shape, work = found
        try:
            body = shape.model_validate(step.data)
        except ValidationError as error:
            first = error.errors()[0]
            text = str(first["msg"]).removeprefix("Value error, ")
            raise PolicyViolation(text if any("一" <= c <= "鿿" for c in text) else "有一项填得不对，请核对后再保存") from None
        return work(self, body)

    # ------------------------------------------------------------------ the first page

    def look(self, _: Nothing) -> dict[str, Any]:
        a, soul = self.a, self.soul
        state = feelings(a.db, a.owner_id, soul)
        card = a.characters.get(soul)
        count = a.db.query_one(
            "SELECT (SELECT COUNT(*) FROM memories WHERE namespace_id=:n AND deleted_at IS NULL AND temporal!='expired') AS memories,"
            " (SELECT COUNT(*) FROM memory_candidates WHERE namespace_id=:n AND status='pending') AS waiting,"
            " (SELECT COUNT(*) FROM soul_journal WHERE soul_id=:s AND removed=0) AS diary", {"n": self.space, "s": soul})
        felt = state.get("felt")
        return {
            "name": card["name"], "address": a.people.address(a.owner_id, soul, "dm"), "met_at": a.chronicle.met_at(soul),
            "mood": {k: state.get(k) for k in ("enabled", "locked", "mood", "reason", "warmth", "trust", "strength", "current",
                                                "inferred", "disposition")} | {"felt": felt and {k: felt[k] for k in ("id", "tint", "why")}},
            "counts": dict(count), "dates": [d for d in a.dates.all(soul, local_today(self.tz)) if d["days"] >= 0][:3],
            "places": a.chronicle.places(soul), "steps": connections.first_steps(a, soul), "model": connections.model_state(a),
            "deliver": {"on": bool(self.link["deliver"]), "can": self.may_deliver, "hint": self.link["deliver_note"]},
            "bond": a.bond.read(soul), **a.life.home(soul, self.tz),
        }

    # ------------------------------------------------------------------ memories

    def _mine(self, mid: str) -> None:
        if not self.a.db.query_one("SELECT 1 FROM memories WHERE id=? AND namespace_id=?", (mid, self.space)):
            raise NotFound("这条记忆不在 TA 这里")

    def _fresh(self, mid: str) -> dict[str, Any]:
        self.a.digests.refresh_for_namespace(self.space, use_llm=False)
        return {"memory": dict(self.a.db.query_one(f"SELECT {_FIELDS} FROM memories WHERE id=?", (mid,)))}

    def memories(self, body: Look) -> dict[str, Any]:
        if body.q and body.show != "trash":
            hits = self.a.memories.search(self.a.owner_id, body.q, limit=60, namespaces=[self.space], include_expired=True, log_access=False)
            keep = _FIELDS.split(",")
            return {"items": [{k: h.get(k) for k in keep} for h in hits if body.show == "all" or h.get("pinned")], "more": False}
        where = {"all": "deleted_at IS NULL", "pinned": "deleted_at IS NULL AND pinned=1", "trash": "deleted_at IS NOT NULL"}[body.show]
        rows = self.a.db.query(
            f"SELECT {_FIELDS} FROM memories WHERE namespace_id=? AND {where} AND instr(lower(content),lower(?))>0"
            " ORDER BY COALESCE(deleted_at,updated_at) DESC,id DESC LIMIT ? OFFSET ?",
            (self.space, body.q, PAGE + 1, body.offset))
        return {"items": [dict(r) for r in rows[:PAGE]], "more": len(rows) > PAGE}

    def remember(self, body: Remember) -> dict[str, Any]:
        if private_chat_text(body.content):
            raise PolicyViolation("这句话里像是有密码、密钥，或者你说了不要记，这次没有保存")
        mid = self.a.memories.add(self.a.owner_id, self.space, body.content, pinned=body.pinned, cues=body.cues,
                                  epistemic="user_confirmed", sources=[("manual", self.a.owner_id)], reason="在 AstrBot 里添加",
                                  source_platform="manual")
        return self._fresh(mid)

    def change(self, body: Change) -> dict[str, Any]:
        self._mine(body.id)
        changes = {k: v for k in ("content", "cues") if (v := getattr(body, k)) is not None}
        self.a.memories.update(self.a.owner_id, body.id, changes, reason="在 AstrBot 里修改", revision=body.revision)
        return self._fresh(body.id)

    def mark(self, body: Mark) -> dict[str, Any]:
        self._mine(body.id)
        MemoryActions(self.a.memories).apply(Batch(items=[SelectedMemory(id=body.id, revision=body.revision)], action=body.action))
        return self._fresh(body.id)

    def waiting(self, _: Nothing) -> dict[str, Any]:
        rows = self.a.db.query(
            "SELECT c.id,c.content,c.rationale AS reason,c.created_at,m.content AS instead,substr(e.content,1,240) AS said,e.role AS by"
            " FROM memory_candidates c LEFT JOIN memories m ON m.id=c.conflict_memory_id AND m.deleted_at IS NULL"
            " LEFT JOIN raw_events e ON e.id=json_extract(c.source_event_ids_json,'$[0]')"
            " WHERE c.namespace_id=? AND c.status='pending' ORDER BY c.created_at DESC LIMIT 60", (self.space,))
        return {"items": [dict(r) for r in rows]}

    def _candidate(self, cid: str) -> None:
        if not self.a.db.query_one("SELECT 1 FROM memory_candidates WHERE id=? AND namespace_id=?", (cid, self.space)):
            raise NotFound("这一条不在等你核对的里面")

    def accept(self, body: Settle) -> dict[str, Any]:
        self._candidate(body.id)
        done = self.a.dreaming.accept_candidate(body.id, overrides={"content": body.content} if body.content else None,
                                                supersede_conflict=body.replace)
        return {"id": done["id"]}

    def reject(self, body: One) -> dict[str, Any]:
        self._candidate(body.id)
        self.a.dreaming.reject_candidate(body.id)
        return {"id": body.id}

    def recall(self, body: Say) -> dict[str, Any]:
        """What this message would bring back in a private chat. Nothing is sent to a model."""
        room = 3000
        found = personal_memories(self.a, self.soul, body.message, include_global=True,
                                  fits=lambda items: sum(3 + len(t) for t in items) <= room)
        return {"items": found}

    # ------------------------------------------------------------------ the time you share

    def line(self, body: Line) -> dict[str, Any]:
        return self.a.chronicle.page(self.soul, view=body.view, before=body.before, limit=20, tz=self.tz)

    def diary(self, _: Nothing) -> dict[str, Any]:
        rows = self.a.db.query("SELECT id,kind,first_day,title,mood,substr(body,1,120) AS opening FROM soul_journal"
                               " WHERE soul_id=? AND removed=0 ORDER BY first_day DESC,kind LIMIT 60", (self.soul,))
        return {"entries": [dict(r) for r in rows], **self.a.life.journal.shelf(self.soul, self.a.life.here(self.soul, self.tz)),
                "life": self.a.life.read(self.soul)}

    def entry(self, body: One) -> dict[str, Any]:
        return self.a.life.journal.get(self.soul, body.id)

    def write(self, body: WriteIn) -> dict[str, Any]:
        return self.a.life.write_entry(self.soul, body, self.tz)

    def edit_entry(self, body: Entry) -> dict[str, Any]:
        return self.a.life.journal.edit(self.soul, body.id, EntryPatch(title=body.title, body=body.body))

    def drop_entry(self, body: One) -> dict[str, Any]:
        self.a.life.journal.remove(self.soul, body.id)
        return {"id": body.id}

    def dates(self, _: Nothing) -> dict[str, Any]:
        return {"items": self.a.dates.all(self.soul, local_today(self.tz))}

    def add_date(self, body: DateIn) -> dict[str, Any]:
        self.a.dates.add(self.soul, body)
        return self.dates(Nothing())

    def change_date(self, body: DateChange) -> dict[str, Any]:
        self.a.dates.change(self.soul, body.id, DateIn(**body.model_dump(exclude={"id"})))
        return self.dates(Nothing())

    def drop_date(self, body: One) -> dict[str, Any]:
        self.a.dates.remove(self.soul, body.id)
        return self.dates(Nothing())

    def reminders(self, _: Nothing) -> dict[str, Any]:
        return self.a.reminders.shelf(self.soul, self.tz)

    def add_reminder(self, body: NewReminder) -> dict[str, Any]:
        """Written here, so it comes back through this bot."""
        made = self.a.reminders.add(self.soul, body, self.tz, place=f"{self.link['platform']}:{self.link['adapter_id']}")
        return {**self.reminders(Nothing()), "added": made}

    def change_reminder(self, body: ReminderChange) -> dict[str, Any]:
        self.a.reminders.edit(self.soul, body.id, ReminderEdit(**body.model_dump(exclude={"id"}, exclude_unset=True)), self.tz)
        return self.reminders(Nothing())

    def drop_reminder(self, body: One) -> dict[str, Any]:
        self.a.reminders.remove(self.soul, body.id)
        return self.reminders(Nothing())

    def save_reminders(self, body: ReminderRules) -> dict[str, Any]:
        self.a.reminders.configure(self.soul, body)
        return self.reminders(Nothing())

    # ------------------------------------------------------------------ who TA is and how TA talks

    def manner(self, _: Nothing) -> dict[str, Any]:
        found, persona = self.a.manner.read(self.soul), self.a.characters.get(self.soul)["persona"]
        return {**{k: found[k] for k in ("manner", "address", "revision", "tics")},
                "words": {k: persona[k] if isinstance(persona.get(k), str) else "" for k in Words.model_fields}}

    def save_manner(self, body: MannerIn) -> dict[str, Any]:
        self.a.manner.save(self.soul, body)
        return self.manner(Nothing())

    def save_words(self, body: Words) -> dict[str, Any]:
        old = self.a.characters.get(self.soul)["persona"]
        changed = {k: v for k, v in body.model_dump().items() if v != (old.get(k) or "")}
        if any(not isinstance(old.get(k, ""), str) for k in changed):
            raise PolicyViolation("这段设定的格式比较特别，请到 Anima 里修改")
        if changed:
            self.a.characters.update_persona(self.soul, changes=changed, reason="在 AstrBot 里修改")
        return self.manner(Nothing())

    def mood(self, body: Mood) -> dict[str, Any]:
        self.a.souls.update_affect(self.soul, mood=body.mood, mood_note=body.note, reason="在 AstrBot 里改过")
        return self.look(Nothing())

    def forget_mood(self, body: One) -> dict[str, Any]:
        self.a.moods.forget(self.soul, body.id)
        return self.look(Nothing())

    def save_bond(self, body: BondEdit) -> dict[str, Any]:
        return self.a.bond.edit(self.soul, body)

    def say_bond(self, _: Nothing) -> dict[str, Any]:
        return self.a.bond.write(self.soul)

    # ------------------------------------------------------------------ stickers

    def stickers(self, _: Nothing) -> dict[str, Any]:
        return {k: v for k, v in self.a.stickers.box(self.soul).items() if k != "others"}  # No other companion is named here.

    def save_stickers(self, body: StickerRules) -> dict[str, Any]:
        self.a.stickers.configure(self.soul, body)
        return self.stickers(Nothing())

    def sticker(self, body: One) -> dict[str, Any]:
        data, mime = self.a.stickers.picture(self.soul, body.id)
        # AstrBot unwraps an answer that has a "data" of its own.
        return {"picture": f"data:{mime};base64,{base64.b64encode(data).decode()}"}

    def add_sticker(self, body: NewSticker) -> dict[str, Any]:
        try:
            data = base64.b64decode(body.data.partition("base64,")[2] or body.data, validate=True)
        except (binascii.Error, ValueError):
            raise PolicyViolation("这张图读不出来，请换一张") from None
        return self.a.stickers.add(self.soul, data, body.name)

    def look_sticker(self, body: LookSticker) -> dict[str, Any]:
        return self.a.stickers.look(self.soul, body.id, body)

    def change_sticker(self, body: ChangeSticker) -> dict[str, Any]:
        return self.a.stickers.edit(self.soul, body.id, body)

    def drop_stickers(self, body: Stickers) -> dict[str, Any]:
        return {"removed": self.a.stickers.remove(self.soul, body.ids)}

    # ------------------------------------------------------------------ a voice in QQ

    def aloud(self, _: Nothing) -> dict[str, Any]:
        return self.a.aloud.read(self.soul)

    def save_aloud(self, body: AloudIn) -> dict[str, Any]:
        return self.a.aloud.save(self.soul, body)

    def try_aloud(self, _: Nothing) -> dict[str, Any]:
        """One fixed line in the voice that is used now. The bot brings its own when that one was chosen."""
        own = self.a.aloud.read(self.soul)["source"] == "own"
        return {"words": SAMPLE, "sound": base64.b64encode(self.a.aloud.sample(self.soul)).decode() if own else None}

    def attempt(self, body: Say) -> dict[str, Any]:
        """One answer from the model Anima itself uses. Neither line is kept."""
        turn = self.a.simulate_soul_turn(self.soul, body.message, audience="dm", use_llm=True, tz=self.tz)
        said = turn["generated_by"] == "llm"
        return {"reply": turn["reply"] if said else None,
                "note": "" if said else next(iter(turn["meta"].get("notes", [])[-1:]), "模型没有回话")}

    # ------------------------------------------------------------------ TA's own time, and speaking first

    def life(self, _: Nothing) -> dict[str, Any]:
        rules, here = self.a.life.read(self.soul), self.a.life.here(self.soul, self.tz)
        return {"life": rules, "standing": self.a.life.care.standing(self.soul, rules, here),
                "deliver": {"on": bool(self.link["deliver"]), "can": self.may_deliver, "hint": self.link["deliver_note"]}}

    def save_life(self, body: LifeIn) -> dict[str, Any]:
        self.a.life.configure(self.soul, body, self.tz)
        if self._wake and (body.day or body.journal or body.care):
            self._wake()
        return self.life(Nothing())

    def outside(self, _: Nothing) -> dict[str, Any]:
        return self.a.outside.read(self.soul, self.a.life.here(self.soul, self.tz))

    def save_outside(self, body: OutsideIn) -> dict[str, Any]:
        """Where this one lives. The city of the owner is shared by everybody, so it is only chosen in Anima."""
        self.a.outside.set_own(self.soul, body)
        self.a.outside.tick()
        return self.outside(Nothing())

    def find_city(self, body: CityIn) -> dict[str, Any]:
        return self.a.outside.search(body.q)

    def new_day(self, _: Nothing) -> dict[str, Any]:
        return {"today": self.a.life.rewrite_day(self.soul, self.tz)}

    def answer(self, body: One) -> dict[str, Any]:
        self.a.answer_note(self.soul, body.id)
        return {"id": body.id}

    def dismiss(self, body: Dismiss) -> dict[str, Any]:
        self.a.life.dismiss(self.soul, body.id, never=body.never)
        return {"id": body.id}

    def deliver(self, body: Send) -> dict[str, Any]:
        self._deliver(body.on)
        self.link = {**self.link, "deliver": body.on, "deliver_note": ""}
        return self.life(Nothing())


# What can be done here. Anything that is not on this list does not exist for the plugin.
STEPS: dict[str, tuple[type[BaseModel], Callable[[Room, Any], dict[str, Any]]]] = {
    "look": (Nothing, Room.look),
    "reminders": (Nothing, Room.reminders), "add_reminder": (NewReminder, Room.add_reminder),
    "change_reminder": (ReminderChange, Room.change_reminder), "drop_reminder": (One, Room.drop_reminder),
    "save_reminders": (ReminderRules, Room.save_reminders),
    "memories": (Look, Room.memories), "remember": (Remember, Room.remember), "change": (Change, Room.change),
    "mark": (Mark, Room.mark), "waiting": (Nothing, Room.waiting), "accept": (Settle, Room.accept),
    "reject": (One, Room.reject), "recall": (Say, Room.recall),
    "line": (Line, Room.line), "diary": (Nothing, Room.diary), "entry": (One, Room.entry), "write": (WriteIn, Room.write),
    "edit_entry": (Entry, Room.edit_entry), "drop_entry": (One, Room.drop_entry),
    "dates": (Nothing, Room.dates), "add_date": (DateIn, Room.add_date), "change_date": (DateChange, Room.change_date),
    "drop_date": (One, Room.drop_date),
    "manner": (Nothing, Room.manner), "save_manner": (MannerIn, Room.save_manner), "save_words": (Words, Room.save_words),
    "mood": (Mood, Room.mood), "forget_mood": (One, Room.forget_mood), "attempt": (Say, Room.attempt),
    "save_bond": (BondEdit, Room.save_bond), "say_bond": (Nothing, Room.say_bond),
    "stickers": (Nothing, Room.stickers), "save_stickers": (StickerRules, Room.save_stickers), "sticker": (One, Room.sticker),
    "add_sticker": (NewSticker, Room.add_sticker), "look_sticker": (LookSticker, Room.look_sticker),
    "change_sticker": (ChangeSticker, Room.change_sticker), "drop_stickers": (Stickers, Room.drop_stickers),
    "aloud": (Nothing, Room.aloud), "save_aloud": (AloudIn, Room.save_aloud), "try_aloud": (Nothing, Room.try_aloud),
    "life": (Nothing, Room.life), "save_life": (LifeIn, Room.save_life), "new_day": (Nothing, Room.new_day),
    "outside": (Nothing, Room.outside), "save_outside": (OutsideIn, Room.save_outside), "find_city": (CityIn, Room.find_city),
    "answer": (One, Room.answer), "dismiss": (Dismiss, Room.dismiss), "deliver": (Send, Room.deliver),
}
# What the owner may ask for in a chat. Reading, and one line to keep.
IN_CHAT = frozenset({"look", "memories", "remember", "diary", "entry", "dates", "recall", "reminders", "add_reminder"})
