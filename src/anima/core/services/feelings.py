"""A private, replayable interpretation of relationship events.

A row refers to exactly one attributed primary-source message. Time and corrections
are applied at read time, so viewing and reindexing cannot award trust.
"""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from anima.core.db import Database
from anima.core.errors import NotFound
from anima.core.services.appraisal import SIGNALS, appraise, eligible_text

Disposition = Literal["auto", "balanced", "gentle", "frank", "calm", "playful"]
HOUR = 3_600_000
DAY = 24 * HOUR
GREETING_WINDOW = 12 * HOUR
PACES = {"calm": 0.85, "gentle": 1.25, "playful": 0.8, "frank": 0.95}
TOPICS = {
    "sleep": ("睡眠", r"睡|熬夜|失眠|梦魇|\bsleep|insomnia"),
    "health": ("身体状况", r"感冒|头疼|身体|过敏|发烧|手术|生病|难受|医院|康复|\bsick\b"),
    "study": ("学习", r"考试|学习|复习|学校|考研|备考|论文|期末|成绩|答辩|申请|\bexam|school"),
    "project": ("项目", r"项目|代码|开发|测试|上线|文档|程序|作业|修复|服务器|接口|project|\bcode\b"),
    "creative": (
        "创作",
        r"稿子|创作|画画|分镜|写作|写歌|录音|编曲|画稿|视频|小说|作品|写(?:一首|首)歌|song|drawing|novel|storyboard|arrangement",
    ),
    "work": ("工作", r"工作|面试|加班|入职|离职|同事|上班|公司|job|office"),
    "meeting": ("见面", r"等你|演出|电影|约会|散场|见面|餐厅|咖啡|吃饭|日出|旅行|meet|cinema"),
}
TOPIC_LABELS = {k: v[0] for k, v in TOPICS.items()} | {"": "这件事"}
_PATTERNS = [(k, re.compile(v[1], re.I)) for k, v in TOPICS.items()]

# A plan may use a finer, closed vocabulary. Free-form titles, names and instructions
# never become emotional cues. Parent scopes remain compatible with earlier events.
_PLAN_SUBJECTS = {
    "creative.novel": ("小说", r"小说|\bnovel\b"),
    "creative.novel.opening": ("小说开头", r"开头|开篇|序章|\bopening\b"),
    "creative.novel.ending": ("小说结尾", r"结尾|结局|收尾|\bending\b"),
    "creative.storyboard": ("分镜", r"分镜|storyboard"),
    "creative.arrangement": ("编曲", r"编曲|\barrangement\b"),
    "creative.song": ("写歌", r"写(?:一首|首)?歌|写(?:一首|首)?曲|write (?:a )?song"),
    "creative.drawing": ("绘画", r"画画|画稿|drawing"),
    "study.exam": ("考试", r"考试|备考|\bexam\b"),
    "study.thesis": ("论文", r"论文|thesis"),
    "study.application": ("申请", r"申请"),
    "project.api": ("接口", r"接口|\bapi\b"),
    "project.docs": ("文档", r"文档|documentation"),
    "project.tests": ("测试", r"测试|\btests?\b"),
    "project.launch": ("上线", r"上线|发布"),
    "meeting.movie": ("电影", r"电影|cinema"),
    "meeting.meal": ("吃饭", r"吃饭"),
    "meeting.travel": ("旅行", r"旅行"),
}
TOPIC_LABELS.update({k: v[0] for k, v in _PLAN_SUBJECTS.items()})
_PLAN_PATTERNS = [(k, re.compile(v[1], re.I)) for k, v in _PLAN_SUBJECTS.items()]
_NEGATIVE_SUBJECT = re.compile(r"(?:不|别|没|无需|跳过|排除|without|except|\bnot\b)[^，。！？,!?]{0,8}$", re.I)


class Reading(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    id: str = Field(min_length=1, max_length=100)
    kind: str = Field(min_length=1, max_length=24)

    @field_validator("kind")
    @classmethod
    def known(cls, value: str) -> str:
        if value not in SIGNALS and value not in ("ignore", "auto"):
            raise ValueError("请选择可用的事件解读")
        return value


def topic_of(text: str, *, specific: bool = False) -> str:
    topic = next((key for key, pattern in _PATTERNS if pattern.search(text)), "")
    if not specific or not topic:
        return topic
    # Stop at the common parent if several subjects are equally plausible.
    while True:
        children = [
            key
            for key, pattern in _PLAN_PATTERNS
            if key.rpartition(".")[0] == topic
            and (hit := pattern.search(text))
            and not _NEGATIVE_SUBJECT.search(text[: hit.start()])
        ]
        if len(children) != 1:
            return topic
        topic = children[0]


def _date(value: str) -> datetime:
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


def _iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="milliseconds")


def _due(text: str, start: datetime) -> int | None:
    """Only infer a window when time is explicit. An expired window proves no fault."""
    clean = text.casefold()
    days = None
    if "后天" in clean:
        days = 2
    elif "明天" in clean or "明晚" in clean or "tomorrow" in clean:
        days = 1
    elif "下周" in clean or "next week" in clean:
        days = 7
    elif "今晚" in clean or "今天" in clean or "tonight" in clean:
        days = 0
    else:
        rel = re.search(r"([1-9]\d?)天后", clean)
        if rel:
            days = int(rel[1])
    end = start.replace(hour=23, minute=59, second=59, microsecond=0)
    if days is not None:
        return _ms(end + timedelta(days=days))
    absolute = re.search(r"(?<!\d)(?:(\d{4})[年/-])?(\d{1,2})月(\d{1,2})[号日]", text)
    if absolute:
        try:
            d = end.replace(year=int(absolute[1] or start.year), month=int(absolute[2]), day=int(absolute[3]))
            if not absolute[1] and d < start:
                d = d.replace(year=start.year + 1)
            if start <= d <= start + timedelta(days=366):
                return _ms(d)
        except ValueError:
            return None
    return None


def observe_moment(c: sqlite3.Connection, person: str, soul: str, event_id: str) -> None:
    """Called inside ingest only after the relationship consent and audience checks."""
    src = c.execute(
        "SELECT e.content,e.occurred_at,e.ingested_at,COALESCE(s.affect_enabled,p.kind='character') AS enabled,"
        " COALESCE(s.affect_locked,0) AS locked, m.value AS owner"
        " FROM relationship_sources r JOIN raw_events e ON r.event_id=e.id JOIN principals p ON p.id=r.soul_id"
        " LEFT JOIN soul_profiles s ON s.principal_id=p.id JOIN instance_meta m ON m.key='owner_id'"
        " WHERE r.person_id=? AND r.soul_id=? AND r.event_id=? AND r.excluded=0"
        " AND e.sender_principal_id=r.person_id AND e.role='user' AND e.import_batch_id IS NULL",
        (person, soul, event_id),
    ).fetchone()
    if not src or not src["enabled"] or (src["locked"] and src["owner"] == person):
        return
    text = src["content"]
    kind = appraise(text)
    captured = _date(src["ingested_at"])
    try:
        spoken = _date(src["occurred_at"])
        if abs(spoken.year - captured.year) > 100 or spoken > captured + timedelta(minutes=5):
            return
    except (TypeError, ValueError, OverflowError):
        return
    if not kind:
        if src["owner"] == person and eligible_text(text):
            c.execute(
                "UPDATE relationship_sources SET interpretation_ms=? WHERE event_id=?",
                (min(_ms(spoken), _ms(captured)), event_id),
            )
        return
    due = _due(text, spoken) if kind == "plan" else None
    topic = topic_of(text, specific=kind in {"plan", "miss", "delay", "letdown", "kept"})
    c.execute(
        "INSERT INTO relationship_moments(event_id,person_id,soul_id,spoken_ms,kind,topic,due_ms,origin)"
        " VALUES(?,?,?,?,?,?,?,'local')",
        (event_id, person, soul, min(_ms(spoken), _ms(captured)), kind, topic, due),
    )


def correct(c: sqlite3.Connection, person: str, soul: str, reading: Reading) -> None:
    if not c.execute(
        "UPDATE relationship_moments SET correction=? WHERE event_id=? AND person_id=? AND soul_id=?",
        (None if reading.kind == "auto" else reading.kind, reading.id, person, soul),
    ).rowcount:
        raise NotFound("这条相处记录不属于当前人物和角色")


def _disposition(db: Database, soul: str, setting: str, voice: dict, persona_enabled: bool) -> str:
    if setting != "auto":
        return setting
    if voice.get("tone", "auto") != "auto":
        return voice["tone"]
    if persona_enabled:
        row = db.query_one(
            "SELECT v.fields_json FROM characters c JOIN persona_versions v"
            " ON v.character_id=c.id AND v.version=c.current_persona_version WHERE c.id=?",
            (soul,),
        )
        if row:
            fields = json.loads(row[0])
            description = " ".join(str(fields.get(k) or "")[:500] for k in ("personality", "speaking_style")).casefold()
            for style, pattern in [
                ("calm", r"内敛|安静|沉静|克制|寡言|慢热|冷静|含蓄|reserved|quiet|calm"),
                ("frank", r"直率|坦率|直爽|直接|直白|坦诚|独立|直言|frank|blunt|direct"),
                ("gentle", r"温柔|温和|体贴|细腻|善解人意|耐心|gentle|tender"),
                ("playful", r"俏皮|活泼|调皮|活力|幽默|开朗|playful|cheerful"),
            ]:
                if re.search(pattern, description):
                    return style
    return "balanced"


def related_topics(left: str, right: str) -> bool:
    if not left or not right:
        return True
    return left == right or left.startswith(right + ".") or right.startswith(left + ".")


@dataclass
class Thread:
    kind: str
    topic: str
    start: int
    due: int | None = None
    cause: str = ""
    inferred: bool = False
    greeting_at: int | None = None

    def public(self, now: int) -> dict[str, Any]:
        overdue = self.kind == "plan" and self.due is not None and self.due < now
        return {
            "kind": self.kind,
            "topic": self.topic,
            "topic_label": TOPIC_LABELS.get(self.topic, "") if self.topic else "",
            "since": _iso(self.start),
            "due": _iso(self.due) if self.due is not None else None,
            "status": "overdue" if overdue else "open",
            "cause": self.cause,
            "inferred": self.inferred,
            "recent_greeting": self.greeting_at is not None and now - self.greeting_at <= GREETING_WINDOW,
        }

    def live(self, now: int) -> bool:
        days = {"space": 2, "repair": 14, "plan": 21, "care": 5}[self.kind]
        return now - (self.due or self.start) < (DAY if self.inferred else days * DAY)


@dataclass
class Arc:
    """Reduce verified events in spoken order; a new topic cannot close an unrelated one."""

    warmth: float
    trust: float
    disposition: str
    open: dict[tuple[str, str], Thread] = field(default_factory=dict)
    gains: dict[str, int] = field(default_factory=dict)
    current: str = ""
    last: int = 0
    topic: str = ""
    strength: float = 0
    trajectory: list[tuple[str, int]] = field(default_factory=list)
    inferred: bool = False

    def _close(self, name: str, topic: str, when: int) -> bool:
        matches = [
            (key, thread)
            for key, thread in self.open.items()
            if thread.kind == name and related_topics(thread.topic, topic) and thread.live(when)
        ]
        if not matches or (len(matches) > 1 and not (topic and (name, topic) in self.open)):
            return False
        key, _ = max(matches, key=lambda x: (x[1].topic == topic, x[1].start))
        del self.open[key]
        return True

    def _gain(self, axis: str, amount: float, at: int) -> None:
        # Repetition is not corroboration. Even separate events are bounded per day.
        last = self.gains.get(axis)
        if last is not None and at - last < DAY:
            return
        self.gains[axis] = at
        value = getattr(self, axis)
        setattr(self, axis, round(value + min(1.0 - value, amount * min(1.0, (1.0 - value) * 3)), 4))

    def feed(self, kind: str, topic: str, at: int, due: int | None, *, inferred: bool) -> None:
        def remember(name: str, scope: str, deadline: int | None = None) -> None:
            previous = self.open.get((name, scope))
            if not (inferred and previous and previous.live(at) and not previous.inferred):
                self.open[name, scope] = Thread(name, scope, at, deadline, kind, inferred)

        if kind == "return":
            # A completed greeting can be observed even when an adapter does not save replies.
            # It is an opportunity for a check-in, never proof that a model actually asked.
            for thread in self.open.values():
                if thread.live(at) and (thread.greeting_at is None or at - thread.greeting_at > GREETING_WINDOW):
                    thread.greeting_at = at
            # Repeated greetings in one conversation do not restart the mood's decay clock.
            if self.current == "return" and at - self.last <= GREETING_WINDOW:
                return
        elif kind == "resume":
            self._close("space", "", at)
        elif kind == "plan":
            remember("plan", topic, due)
        elif kind in ("delay", "letdown", "kept"):
            existed = self._close("plan", topic, at)
            if existed and kind == "kept" and not inferred:
                self._gain("trust", 0.025, at)
                self._gain("warmth", 0.012, at)
        elif kind in ("miss", "friction"):
            remember("repair", "")
            if kind == "miss":
                self._close("plan", topic, at)
        elif kind in ("apology", "tentative") and not inferred:
            # Acknowledgement changes the next conversation, without resetting
            # the original deadline or claiming that the conflict was resolved.
            pending = self.open.get(("repair", ""))
            if pending and pending.live(at):
                pending.cause = kind
        elif kind == "repair":
            self._close("repair", "", at)
            self._close("space", "", at)
        elif kind == "distance":
            remember("space", "")
        elif kind in ("loss", "care"):
            remember("care", topic)
        elif kind == "relief" and not inferred:
            self._close("care", topic, at)
        elif kind == "warm" and not inferred:
            self._gain("warmth", 0.018, at)
        elif kind == "boundary" and not inferred:
            if self._close("space", "", at):
                self._gain("trust", 0.012, at)

        # A small contextual aside doesn't instantly undo a strong earlier feeling.
        strength = {"thanks": 0.22, "return": 0.18, "focus": 0.45, "uncertain": 0.42, "plan": 0.75}.get(kind, 1.0)
        if inferred:
            strength *= 0.6
        important = kind in ("care", "mixed") and self.current in ("joy", "warm", "focus", "return")
        if self.current and not important and strength < self.level(at) * 0.75:
            return
        mood = SIGNALS[kind].mood
        if not self.trajectory or self.trajectory[-1][0] != mood:
            self.trajectory = [*self.trajectory[-3:], (mood, at)]
        self.inferred = inferred
        self.current, self.last, self.topic, self.strength = kind, at, topic, strength

    def level(self, now: int) -> float:
        if not self.current:
            return 0.0
        pace = PACES.get(self.disposition, 1.0)
        return self.strength * 2 ** (-max(0, now - self.last) / (HOUR * SIGNALS[self.current].hours * pace))

    def pending(self, now: int) -> list[dict]:
        order = {"space": 0, "repair": 1, "care": 2, "plan": 3}
        active = [t for t in self.open.values() if t.live(now)]
        active.sort(key=lambda t: (order[t.kind], -t.start))
        return [t.public(now) for t in active]


def _felt(db: Database, person: str, soul: str, clock: int, cursor: int) -> list[dict]:
    """What the companion said it felt, newest first. An empty mood means that it looked and nothing had changed."""
    if not db.query_one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='soul_moods'"):
        return []  # A library that has not been brought up to date yet.
    return [dict(r) for r in db.query(
        "SELECT m.event_id AS id,m.at_ms,m.mood,m.why,m.strength,m.hours,m.tint FROM soul_moods m"
        " JOIN relationship_sources r ON r.event_id=m.event_id LEFT JOIN relationship_moments x ON x.event_id=m.event_id"
        " WHERE m.person_id=? AND m.soul_id=? AND r.excluded=0 AND r.seq>? AND x.correction IS NULL AND m.at_ms BETWEEN ? AND ?"
        " ORDER BY m.at_ms DESC,r.seq DESC LIMIT 12", (person, soul, cursor, clock - 21 * DAY, clock))]


_LINKED = (
    " FROM relationship_moments m JOIN relationship_sources r"
    " ON r.event_id=m.event_id AND r.soul_id=m.soul_id AND r.person_id=m.person_id"
)
_PAIR = " WHERE m.person_id=? AND m.soul_id=?"
_PAGE = 12


def moment_page(db: Database, person: str, soul: str, clock: int, cursor: int, before: str = "") -> dict:
    """Use a time and sequence cursor. New messages arriving above the page do not shift it."""
    extra, params = "", [person, soul, clock]
    if before:
        anchor = db.query_one(
            "SELECT m.spoken_ms,r.seq" + _LINKED + _PAIR + " AND m.event_id=? AND m.spoken_ms<=?",
            (person, soul, before, clock),
        )
        if not anchor:
            raise NotFound("找不到这条相处记录，请重新打开列表")
        extra = " AND (m.spoken_ms,r.seq)<(?,?)"
        params.extend(anchor)
    rows = db.query(
        "SELECT m.*,r.seq,r.excluded,substr(e.content,1,140) AS excerpt,e.session_id,e.platform"
        + _LINKED
        + " JOIN raw_events e ON e.id=r.event_id"
        + _PAIR
        + " AND m.spoken_ms<=?"
        + extra
        + " ORDER BY m.spoken_ms DESC,r.seq DESC LIMIT ?",
        (*params, _PAGE + 1),
    )
    timeline = []
    for event in rows[:_PAGE]:
        original = event["kind"]
        kind = event["correction"] or original
        disabled = bool(event["excluded"] or kind == "ignore")
        if kind == "ignore":
            kind = original
        if kind not in SIGNALS:
            continue
        timeline.append(
            {
                "id": event["event_id"],
                "at": _iso(event["spoken_ms"]),
                "session_id": event["session_id"],
                "kind": kind,
                "label": SIGNALS[kind].label,
                "reason": SIGNALS[kind].reason,
                "mood": SIGNALS[kind].mood,
                "original": original,
                "ignored": disabled,
                "excluded": bool(event["excluded"]),
                "calibrated": bool(event["seq"] <= cursor),
                "excerpt": event["excerpt"],
                "correction": event["correction"],
                "origin": event["origin"],
                "platform": event["platform"],
                "topic_label": TOPIC_LABELS.get(event["topic"], "") if event["topic"] else "",
            }
        )
    return {"timeline": timeline, "more": len(rows) > _PAGE}


def earlier_moments(db: Database, person: str, soul: str, before: str) -> dict:
    row = db.query_one(
        "SELECT r.revision, s.affect_from_seq, m.value AS owner"
        " FROM relationship_settings r LEFT JOIN soul_profiles s ON s.principal_id=r.soul_id"
        " JOIN instance_meta m ON m.key='owner_id' JOIN principals p ON p.id=r.soul_id"
        " WHERE r.person_id=? AND r.soul_id=? AND COALESCE(s.affect_enabled,p.kind='character')=1",
        (person, soul),
    )
    if not row:
        raise NotFound("找不到这条相处记录")
    cursor = (row["affect_from_seq"] or 0) if row["owner"] == person else 0
    return {
        **moment_page(db, person, soul, _ms(datetime.now(timezone.utc)), cursor, before),
        "revision": row["revision"],
    }


def _replay(db: Database, arc: Arc, person: str, soul: str, clock: int, cursor: int) -> None:
    # Keep older evidence for durable changes, even if there have been thousands of greetings.
    # The other kinds have no surviving effect after 21 days. Stream only the fields needed
    # by the reducer and never scan a transcript to produce model context.
    with db.tx() as c:
        rows = c.execute(
            "SELECT COALESCE(m.correction,m.kind) AS reading,m.spoken_ms,m.topic,m.due_ms,"
            " m.origin='model' AND m.correction IS NULL AS inferred"
            + _LINKED
            + _PAIR
            + " AND r.excluded=0 AND r.seq>? AND m.spoken_ms<=?"
            " AND (m.spoken_ms>=? OR COALESCE(m.correction,m.kind) IN "
            " ('warm','plan','miss','delay','kept','letdown','distance','boundary','repair','resume'))"
            " ORDER BY m.spoken_ms,r.seq",
            (person, soul, cursor, clock, clock - 21 * DAY),
        )
        for event in rows:
            kind = event["reading"]
            if kind in SIGNALS:
                arc.feed(kind, event["topic"], event["spoken_ms"], event["due_ms"], inferred=bool(event["inferred"]))


def feelings(
    db: Database,
    person: str,
    soul: str,
    *,
    detail: bool = False,
    now: datetime | None = None,
    setting: Disposition | None = None,
    voice: dict | None = None,
) -> dict:
    """A deterministic snapshot. Only the management view is allowed to see evidence."""
    clock = _ms(now or datetime.now(timezone.utc))
    row = db.query_one(
        "SELECT s.*,p.kind AS actor_type,m.value AS owner,r.disposition,r.voice_json,r.paused"
        " FROM principals p JOIN instance_meta m ON m.key='owner_id'"
        " LEFT JOIN soul_profiles s ON s.principal_id=p.id"
        " LEFT JOIN relationship_settings r ON r.soul_id=p.id AND r.person_id=? WHERE p.id=?",
        (person, soul),
    )
    if not row:
        raise NotFound("未找到这位伙伴")
    owner = row["owner"] == person
    enabled = bool(row["affect_enabled"]) if row["principal_id"] else row["actor_type"] == "character"
    locked = bool(row["affect_locked"] and owner)
    modules = json.loads(row["modules_json"] or "{}")
    manual = setting or row["disposition"] or "auto"
    disposition = _disposition(
        db,
        soul,
        manual,
        voice if voice is not None else json.loads(row["voice_json"] or "{}"),
        modules.get("persona_facets", True),
    )
    baseline = bool(owner and row["principal_id"])
    character = row["actor_type"] == "character"
    warmth, trust = ((0.60, 0.62) if character else (0.45, 0.65)) if owner else (0.34, 0.44)
    if baseline:
        warmth, trust = float(row["warmth"]), float(row["trust"])
    arc = Arc(warmth, trust, disposition)
    cursor = (row["affect_from_seq"] or 0) if baseline else 0
    if enabled and not locked:
        _replay(db, arc, person, soul, clock, cursor)
    history = moment_page(db, person, soul, clock, cursor) if detail and enabled else {"timeline": [], "more": False}
    if detail:
        history["choices"] = {k: {"label": v.label, "mood": v.mood} for k, v in SIGNALS.items()}
    readings = _felt(db, person, soul, clock, cursor) if enabled and not locked else []
    said = [r for r in readings if r["mood"]]
    if detail:
        # Where the companion spoke for itself, the quick guess about the same stretch is left out.
        since = min((r["at_ms"] for r in readings), default=clock + 1)
        points = [{"mood": r["mood"], "at": _iso(r["at_ms"]), **({"why": r["why"], "tint": r["tint"]} if r["why"] else {})} for r in reversed(said)]
        points = [{"mood": m, "at": _iso(at)} for m, at in arc.trajectory if at < since or at > readings[0]["at_ms"]] + points
        points.sort(key=lambda p: p["at"])
        history["trajectory"] = [p for i, p in enumerate(points) if not i or points[i - 1]["mood"] != p["mood"]][-4:]
    level = arc.level(clock)
    current = arc.current if level >= 0.12 else ""
    threads = arc.pending(clock)
    pending = threads[0] if threads else None
    # A clock alone neither breaks a promise nor changes trust.
    mood = row["mood"] if baseline else ("专注" if owner and not character else "平静")
    reason = row["mood_note"] if baseline else ""
    if owner and not baseline:
        reason = "静静等待下一次对话。" if character else "随时待命，按你的习惯协同工作。"
    if current:
        mood, reason = SIGNALS[current].mood, SIGNALS[current].reason
    elif arc.current:
        mood, reason = "平静", "时间过去，先前的感受已经缓和。"
    # Its own words count once they are at least as new as the last thing the rules noticed.
    felt, own = None, 0.0
    if said and readings[0]["at_ms"] >= arc.last:
        top = said[0]
        own = top["strength"] * 2 ** (-max(0, clock - top["at_ms"]) / (HOUR * top["hours"] * PACES.get(disposition, 1.0)))
        if own >= 0.12:
            felt = {"id": top["id"], "mood": top["mood"], "why": top["why"], "tint": top["tint"], "at": _iso(top["at_ms"])}
            mood, reason = top["mood"], top["why"]
            if top["at_ms"] - arc.last > HOUR:
                current = ""  # The rules last noticed something in an earlier conversation.
        elif not current:
            mood, reason = "平静", "时间过去，先前的感受已经缓和。"
    return {
        "enabled": enabled,
        "owner": owner,
        "locked": locked,
        "paused": bool(row["paused"]),
        "setting": manual,
        "disposition": disposition,
        "mood": mood,
        "reason": reason,
        "warmth": arc.warmth,
        "trust": arc.trust,
        "current": current,
        "inferred": bool(current and arc.inferred and not felt),
        "felt": felt,
        "topic": arc.topic if current else "",
        "strength": round(own, 3) if felt else round(level, 3) if current else 0,
        "pending": pending,
        "threads": threads,
        "last_at": _iso(max(arc.last, said[0]["at_ms"] if said else 0)) if arc.current or said else None,
        **history,
    }
