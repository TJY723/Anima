"""An explicit reply to one plan is provisional until reviewed. No reminder is rescheduled here."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING

from anima.core.db import Database
from anima.core.services.chat_scope import private_chat_text
from anima.core.services.handoff_text import restricted

if TYPE_CHECKING:
    from anima.core.instance import Anima

DAY = re.compile(r"(?:周|星期|礼拜)[一二三四五六日天]")
ORIGINAL = re.compile(r"原定|原来|原先|最初|本来|之前定|一开始")
_MOVE = re.compile(
    rf"(?:不对[，, ]*)?(?:时间|日期|现在|那就|我们|已经|我)?"
    rf"(?:(?:(?:把|从)?(?P<old>{DAY.pattern})[，, ]*)?(?:改到|改成|换到|换成|推迟到|提前到)了?|"
    rf"不是(?P<denied>{DAY.pattern})[，, ]*是)(?P<new>{DAY.pattern})(?:了|吧)?[。！!]*"
)
_DENY = re.compile(r"(?:不对[，, ]*)?我(?:从来)?没(?:有)?说过(?:我)?(?:想|要|会|打算)?去(?:的)?[。！!]*")
KIND = "conversation_correction"
_STATED = re.compile(
    r"我(?:约好|打算|准备|计划|决定|想|要)?(?:周|星期|礼拜)[一二三四五六日天](?:要|会|准备|打算)?去([一-鿿a-zA-Z0-9]{0,26})[。！!]?"
)
_DATE_QUERY = re.compile(r"周几|星期几|哪天|时间|日期|几号")


def standalone_change(text: str) -> bool:
    return bool(_MOVE.fullmatch(text) or _DENY.fullmatch(text))


def _weekdays(text: str) -> set[str]:
    return {value[-1].replace("天", "日") for value in DAY.findall(text)}


def _stated(text: str) -> str | None:
    match = _STATED.fullmatch(text)
    if (
        not match
        or len(DAY.findall(text)) != 1
        or restricted(text)
        or re.search(r"还要|然后|或者|还是|和|以及|顺便|同时|再去|别|吗|没|不|可能|如果|比如|假如|每周|提醒", text)
    ):
        return None
    return text.replace("我", "用户", 1)


def related_reminders(a: Anima, namespace: str, text: str) -> list[dict]:
    """A conservative list for the manager. Do not infer a write permission from a topic match."""
    soul = a.db.query_one("SELECT id FROM characters WHERE character_namespace_id=?", (namespace,))
    if not soul:
        return []
    rows = a.db.query("SELECT id,what FROM reminders WHERE soul_id=? AND state='waiting'", (soul[0],))
    return a.reminders.shown([row["id"] for row in rows if len(row["what"]) >= 2 and row["what"] in text])


@dataclass(frozen=True)
class Change:
    soul: str
    mid: str | None
    revision: int
    previous: str
    content: str
    disputed: bool
    original_event: str | None = None

    @property
    def hint(self) -> str:
        if self.disputed:
            return "对方明确否认了刚才提到的计划。先承认可能记错了，不再假定会去。没有改动任何提醒。"
        return "这次明确更正了刚说的计划，以新时间为准。长期记忆待确认，独立提醒没有改动。"

    def checked_reply(self, reply: str) -> str:
        """The review queue cannot confirm a calendar action or a different weekday."""
        mentions_action = re.search(r"提醒|闹钟|通知|日历|日程表|同步|已经保存|永久记住|删掉|删除", reply)
        if self.disputed:
            if mentions_action or DAY.search(reply) or re.search(r"你说过|你要去|肯定会去|明明", reply):
                return "可能是我记错了，先不当作你要去。"
        elif mentions_action or _weekdays(reply) - _weekdays(self.content):
            day = DAY.search(self.content)[0]
            return f"好，先按{day}。提醒没有改。" if mentions_action else f"好，先按{day}。"
        return reply


def proposed(a: Anima, soul: str, text: str) -> Change | None:
    """Only a short, explicit reply to one recently cited plan in the same private conversation."""
    move = _MOVE.fullmatch(text)
    if not move and not _DENY.fullmatch(text):
        return None
    rows = a.talk.page(soul, "dm", limit=2)["lines"]
    if not rows or rows[-1]["role"] != "assistant" or not rows[-1].get("receipt"):
        return None
    previous = rows[-1]
    if (
        not timedelta(0)
        <= datetime.now(timezone.utc) - datetime.fromisoformat(previous["occurred_at"])
        <= timedelta(minutes=15)
    ):
        return None
    refs = [m for m in previous["receipt"]["memories"] if DAY.search(m["content"])]
    prior = rows[0] if len(rows) == 2 and rows[0]["role"] == "user" and rows[0]["turn"] == previous["turn"] else None
    said = _stated(prior["content"]) if prior and not prior["pictures"] and not previous["reminders"] else None
    original_event = None
    if len(refs) == 1 and not refs[0]["corrected"]:
        ref = refs[0]
        original = ref["content"]
        if not a.db.query_one(
            "SELECT 1 FROM memories m JOIN characters ch ON ch.character_namespace_id=m.namespace_id"
            " WHERE m.id=? AND ch.id=? AND m.revision=? AND m.temporal!='expired' AND m.deleted_at IS NULL"
            " AND m.realm='reality' AND m.epistemic IN ('user_confirmed','user_stated')",
            (ref["id"], soul, ref["revision"]),
        ):
            return None
        if not said and not _weekdays(original).intersection(_weekdays(previous["content"])):
            return None
        if said and _plain(said) != _plain(original):
            return None
        mid, revision = ref["id"], ref["revision"]
    elif not refs and said:
        original, original_event = said, prior["id"]
        mid, revision = None, 0
    else:
        return None
    if (
        restricted(original)
        or len(DAY.findall(original)) != 1
        or _weekdays(previous["content"]) - _weekdays(original)
        or not re.search(r"要|去|准备|计划|约好|安排|打算|出发|参加", original)
        or re.search(r"不去|没去|没说|取消|改到|原定|每周|提醒|朋友|同事|他去|她去|同学|可能|也许|假如|如果", original)
    ):
        return None
    if move and (old := move["old"] or move["denied"]) and _weekdays(old) != _weekdays(original):
        return None
    replacement = DAY.sub(move["new"], original) if move else "用户否认曾表示要去，这项计划尚未确认。"
    if move and _weekdays(replacement) == _weekdays(original):
        return None
    return Change(soul, mid, revision, previous["id"], replacement, not move, original_event)


def record(a: Anima, change: Change, event: str) -> dict | None:
    """Called in the commit transaction, after the real owner line has been saved."""
    if change.original_event:
        target = a.db.query_one(
            "SELECT ch.character_namespace_id AS namespace_id,e.content,'fact' AS kind,'planned' AS temporal,0.5 AS importance"
            " FROM characters ch JOIN raw_events e ON e.session_id=(SELECT session_id FROM raw_events WHERE id=?)"
            " WHERE e.id=? AND e.role='user' AND e.sender_principal_id=? AND ch.id=?",
            (event, change.original_event, a.owner_id, change.soul),
        )
    else:
        target = a.db.query_one(
            "SELECT m.* FROM memories m JOIN characters ch ON ch.character_namespace_id=m.namespace_id"
            " WHERE m.id=? AND ch.id=? AND m.revision=? AND m.temporal!='expired' AND m.deleted_at IS NULL"
            " AND m.realm='reality' AND m.epistemic IN ('user_confirmed','user_stated')",
            (change.mid, change.soul, change.revision),
        )
    if not target or not a.permissions.can(change.soul, target["namespace_id"], "read"):
        return None
    previous = a.db.query_one(
        "SELECT id FROM raw_events WHERE session_id=(SELECT session_id FROM raw_events WHERE id=?)"
        " AND rowid<(SELECT rowid FROM raw_events WHERE id=?) AND role IN ('user','assistant')"
        " ORDER BY rowid DESC LIMIT 1",
        (event, event),
    )
    if not previous or previous[0] != change.previous:
        return None
    cid = a.dreaming.propose_correction(change, dict(target), event)
    if not cid:
        return None
    with a.db.tx() as c:
        c.execute(
            "UPDATE care_notes SET state='dismissed' WHERE soul_id=? AND state='waiting' AND (source_id=? OR source_id IN"
            " (SELECT source_id FROM memory_sources WHERE memory_id=? AND source_kind='event'))",
            (change.soul, change.original_event, change.mid),
        )
    return {
        "candidate_id": cid,
        "memory_id": change.mid,
        "disputed": change.disputed,
        "affected_reminders": related_reminders(a, target["namespace_id"], target["content"]),
    }


def pending(db: Database, soul: str) -> dict[str, dict]:
    """Only live, owner-authored corrections to the current version, never an extraction model's guess."""
    rows = db.query(
        "SELECT c.id,c.conflict_memory_id,c.content,x.stats_json,e.id AS event,coalesce(m.revision,0) AS revision,"
        " coalesce(m.content,first.content) AS original, first.id AS original_event,m.locked,coalesce(m.cues,'') AS cues"
        " FROM memory_candidates c"
        " JOIN change_sets x ON x.id=c.change_set_id AND x.kind=? AND x.reverted_at IS NULL"
        " LEFT JOIN memories m ON m.id=c.conflict_memory_id AND m.namespace_id=c.namespace_id"
        " JOIN characters ch ON ch.id=c.character_id AND ch.character_namespace_id=c.namespace_id"
        " JOIN grants g ON g.target_kind='namespace' AND g.target_id=c.namespace_id AND g.principal_id=ch.id"
        " AND g.revoked_at IS NULL AND g.can_read=1"
        " JOIN raw_events e ON e.id=json_extract(c.source_event_ids_json,'$[0]') AND e.role='user'"
        " JOIN instance_meta o ON o.key='owner_id' AND e.sender_principal_id=o.value"
        " LEFT JOIN raw_events first ON first.id=json_extract(c.source_event_ids_json,'$[1]') AND first.role='user'"
        " AND first.session_id=e.session_id AND first.sender_principal_id=o.value"
        " JOIN sessions s ON s.id=e.session_id AND s.soul_id=ch.id AND s.separate_senders=0 AND s.platform='playground'"
        " AND s.external_session_id='pg:'||ch.id||':dm'"
        " WHERE c.status='pending' AND c.character_id=?"
        " AND ((m.deleted_at IS NULL AND m.temporal!='expired') OR (c.conflict_memory_id IS NULL AND first.id IS NOT NULL))"
        " ORDER BY c.rowid",
        (KIND, soul),
    )
    entries = {}
    for r in rows:
        stats = json.loads(r["stats_json"])
        if stats.get("revision") == r["revision"]:
            entries[r["conflict_memory_id"] or r["original_event"]] = {**dict(r), "disputed": stats["disputed"]}
    return entries


def recent(updates: dict[str, dict], query: str) -> tuple[str, tuple[str, str]] | None:
    """Do not create a fictitious long-term memory when the first sentence was just said."""
    if not _DATE_QUERY.search(query):
        return None
    matches = []
    for change in updates.values():
        if not change["original_event"] or change["disputed"]:
            continue
        original = _stated(change["original"])
        if not original:
            continue
        topic = _STATED.fullmatch(change["original"])[1]
        if topic and topic not in query:
            continue
        if not topic and not re.fullmatch(
            r"(?:那|所以|我|现在|原定|原来|本来|到底|是|周几|星期几|哪天|去|呢|啊|[?？。 ])+", query
        ):
            continue
        text = "原定" + original if ORIGINAL.search(query) else change["content"]
        matches.append((text, (change["original_event"], change["event"])))
    return matches[0] if len(matches) == 1 else None


def _plain(text: str) -> str:
    return re.sub(r"用户|本人|对方|[我你您要了]|[^\w]", "", text.replace("星期", "周").replace("礼拜", "周"))


@dataclass(frozen=True)
class Superseded:
    """Withhold the exact old assertion, including copies in the transcript and relationship tips."""

    old: tuple[str, ...]

    def __call__(self, text: str) -> bool:
        if not self.old:
            return False
        line = _plain(text)
        return any(part in line for part in self.old)


def superseded(db: Database, soul: str, updates: dict[str, dict]) -> Superseded:
    texts = [entry["original"] for entry in updates.values()]
    # Accepted changes keep the original as an expired edition. A rejected change no longer blocks it.
    rows = db.query(
        "SELECT coalesce(m.content,e.content) FROM memory_candidates c JOIN change_sets x ON x.id=c.change_set_id"
        " LEFT JOIN memories m ON m.id=c.conflict_memory_id AND m.temporal='expired'"
        " LEFT JOIN raw_events e ON e.id=json_extract(c.source_event_ids_json,'$[1]')"
        " WHERE c.character_id=? AND c.status='accepted' AND x.kind=? AND (m.id IS NOT NULL OR e.id IS NOT NULL)",
        (soul, KIND),
    )
    texts.extend(row[0] for row in rows)
    return Superseded(tuple(key for text in texts if len(key := _plain(text)) >= 3))


def _old_day(db: Database, hit: dict, owner: str) -> str | None:
    """Only recover a weekday on the same subject. Never resend arbitrary deleted text from snapshots."""
    if len(DAY.findall(hit["content"])) != 1:
        return None
    current_topic = DAY.sub("", hit["content"])
    stated = db.query_one(
        "SELECT e.content FROM memory_candidates c JOIN change_sets x ON x.id=c.change_set_id AND x.kind=?"
        " JOIN raw_events e ON e.id=json_extract(c.source_event_ids_json,'$[1]') AND e.sender_principal_id=?"
        " WHERE c.status='accepted' AND c.resolved_memory_id=? AND c.namespace_id=?",
        (KIND, owner, hit["id"], hit["namespace_id"]),
    )
    if stated and (original := _stated(stated[0])) and DAY.sub("", original) == current_topic:
        return DAY.search(original)[0]
    if hit.get("supersedes_id"):
        prior = db.query_one(
            "SELECT content FROM memories WHERE id=? AND namespace_id=? AND deleted_at IS NULL AND temporal='expired'"
            " AND realm='reality' AND epistemic IN ('user_stated','user_confirmed')",
            (hit["supersedes_id"], hit["namespace_id"]),
        )
        if (
            prior
            and len(DAY.findall(prior[0])) == 1
            and DAY.sub("", prior[0]) == current_topic
            and not private_chat_text(prior[0])
        ):
            return DAY.search(prior[0])[0]
    for row in db.query(
        "SELECT snapshot_json FROM memory_versions WHERE memory_id=? AND version<?"
        " AND author_kind='principal' AND author_id=? ORDER BY version LIMIT 20",
        (hit["id"], hit["current_version"], owner),
    ):
        snapshot = json.loads(row[0])
        content = snapshot.get("content", "")
        if (
            snapshot.get("namespace_id") == hit["namespace_id"]
            and snapshot.get("realm") == "reality"
            and snapshot.get("epistemic") in ("user_stated", "user_confirmed")
            and len(DAY.findall(content)) == 1
            and DAY.sub("", content) == current_topic
            and not private_chat_text(content)
        ):
            return DAY.search(content)[0]
    return None


def for_chat(db: Database, updates: dict[str, dict], owner: str, query: str, hits: list[dict]) -> list[dict]:
    """Overlay a saved personal correction only for this companion and only in its private chat."""
    past = ORIGINAL.search(query) and _DATE_QUERY.search(query)
    out = []
    for hit in hits:
        change = updates.get(hit["id"])
        if change and change["disputed"]:
            continue
        if change and not past:
            hit = {**hit, "content": change["content"], "correction_event": change["event"], "corrected": True}
        elif past and hit.get("namespace_kind") == "character" and DAY.search(hit["content"]):
            day = DAY.search(hit["content"])[0] if change else _old_day(db, hit, owner)
            if not day:
                continue
            hit = {**hit, "content": "原定" + DAY.sub(day, hit["content"]), "historical": True}
            if change:
                hit["correction_event"] = change["event"]
        out.append(hit)
    return out


def paused(db: Database, soul: str, source: str) -> bool:
    """Recheck before writing a note, including a model reply that was already in flight."""
    mids = db.query(
        "SELECT m.id,m.deleted_at,m.temporal,m.current_version FROM memory_sources s"
        " JOIN memories m ON m.id=s.memory_id WHERE s.source_kind='event' AND s.source_id=?",
        (source,),
    )
    changes = pending(db, soul)
    if any(row[0] in changes or row[1] or row[2] == "expired" or row[3] > 1 for row in mids):
        return True
    line = db.query_one("SELECT content FROM raw_events WHERE id=?", (source,))
    return not line or superseded(db, soul, changes)(line[0])
