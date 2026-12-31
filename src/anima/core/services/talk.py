"""The built-in chat: one saved thread per companion and occasion, and what each reply was based on.

A turn is one line from the owner and its answer. Both carry the same turn key, so sending a turn
again after a failure never stores the owner's words twice, and the outbound log can be traced back
to the reply it produced.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.services.events import EventService
from anima.core.services.pictures import PictureService
from anima.core.services.reminders import ReminderService
from anima.core.services.stickers import StickerService
from anima.core.services.tiers import tier_of

PLATFORM = "playground"
PURPOSE = "soul_playground"
THREAD_CHARS = 12_000
TURN_KEY = r"^[0-9A-Za-z_-]{8,64}$"
_OLD_TITLE = "交互体验台（%"
_WEEK = "一二三四五六日"


class RetryWithout(BaseModel):
    """The owner selects one source on a specific, saved answer. This is never a standing preference."""

    model_config = ConfigDict(strict=True, extra="forbid")
    answer_id: str = Field(pattern=r"^evt_[0-9A-Za-z_-]{1,64}$")
    memory_id: str = Field(pattern=r"^mem_[0-9A-Za-z_-]{1,64}$")


def session_key(soul: str, audience: str) -> str:
    return f"pg:{soul}:{audience}"


def line_key(soul: str, turn: str, who: str) -> str:
    return f"{soul}:{turn}:{who}"


def title_for(name: str, audience: str) -> str:
    return f"和{name}的对话" if audience == "dm" else f"{name} · {'群聊' if audience == 'group' else '公开场合'}预演"


def thread(history: Iterable[dict[str, str]]) -> list[dict[str, str]]:
    """The newest lines that fit, starting with something the user said."""
    kept: list[dict[str, str]] = []
    room = THREAD_CHARS
    for line in reversed(list(history)):
        room -= len(line["content"])
        if room < 0:
            break
        kept.insert(0, {"role": line["role"], "content": line["content"]})
    while kept and kept[0]["role"] != "user":
        kept.pop(0)
    # A companion that spoke first may have two lines in a row, which some models refuse.
    for i in range(len(kept) - 1, 0, -1):
        if kept[i]["role"] == kept[i - 1]["role"] == "assistant":
            kept[i - 1]["content"] += "\n" + kept.pop(i)["content"]
    return kept


def spoke_first(history: Iterable[dict[str, str]] | None) -> str:
    """A conversation the companion began. Most models only accept a thread that starts with the user."""
    lines = list(history or [])
    if not lines or any(line["role"] == "user" for line in lines):
        return ""
    return f"刚才是你先开口的，你说：「{lines[-1]['content'][:400]}」对方现在回你了。"


def imagined(scene: str) -> str:
    return f"你们正在一起想象这个场景：「{scene}」。顺着它说话，但它不是真的发生过。" if scene else ""


def retry(old: str | None) -> str:
    return "对方想听另一种回答。" + (f"上一次你说的是「{old[:300]}」。换个角度重新说，不要只改几个字。" if old else "换个角度说。")


def clock(offset: int | None, last: str | None, now: datetime | None = None) -> str:
    """What time it is for the owner, and how long the two have not spoken."""
    now = now or datetime.now(timezone.utc)
    here = now.astimezone() if offset is None else now + timedelta(minutes=offset)
    text = f"现在是{here.year}年{here.month}月{here.day}日，星期{_WEEK[here.weekday()]}，{here:%H:%M}。"
    if last:
        gap = (now - datetime.fromisoformat(last)).total_seconds()
        if gap >= 86_400:
            text += f"距离你们上一次在这里说话已经过了 {int(gap // 86_400)} 天。"
        elif gap >= 3 * 3600:
            text += f"距离你们上一次在这里说话已经过了 {int(gap // 3600)} 小时。"
    return text


def sent_refs(compiled: dict[str, Any]) -> list[str]:
    """Only what really stands in the context, not everything the search found."""
    return [ref for section in compiled["sections"] for ref in section.get("refs", ())]


def receipt_refs(soul: str, audience: str, turn: str, rec: dict, level: str | None) -> list[str]:
    sent = sent_refs(rec["compiled_context"])
    revisions = [f"revision:{m['id']}:{m['revision']}" for m in rec["memories"]
                 if m["id"] in sent and "revision" in m]
    return [*sent, f"turn:{turn}", f"thread:{session_key(soul, audience)}", *revisions,
            *([f"asked:{level}"] if level else [])]


class Talk:
    def __init__(self, db: Database, events: EventService, pictures: PictureService) -> None:
        self.db = db
        self.pictures = pictures
        self.stickers: StickerService | None = None
        self.reminders: ReminderService | None = None
        self.events = events

    def page(self, soul: str, audience: str, *, limit: int = 40, skip: int = 0) -> dict[str, Any]:
        """The latest saved lines in reading order. ``skip`` counts lines back from the end."""
        row = self.db.query_one("SELECT id FROM sessions WHERE platform=? AND external_session_id=?",
                                (PLATFORM, session_key(soul, audience)))
        if not row:
            return {"session_id": None, "lines": [], "more": False}
        rows = self.db.query(
            "SELECT id, role, content, occurred_at, external_event_id AS key FROM raw_events"
            " WHERE session_id=? AND role IN ('user','assistant')"
            " ORDER BY occurred_at DESC, seq DESC, rowid DESC LIMIT ? OFFSET ?", (row["id"], limit + 1, skip))
        lines = [dict(r) for r in reversed(rows[:limit])]
        for line in lines:
            parts = (line.pop("key") or "").split(":")
            line["turn"] = parts[1] if len(parts) == 3 else None
        turns = {line["turn"]: line["id"] for line in lines if line["turn"] and line["role"] == "assistant"}
        receipts = self._receipts(soul, audience, turns, lines[0]["occurred_at"], lines[-1]["occurred_at"]) if turns else {}
        pictures = self.pictures.of_events([line["id"] for line in lines])
        stickers = self.stickers.of_events([line["id"] for line in lines]) if self.stickers else {}
        kept = self.reminders.of_turns({f"talk:{soul}:{turn}": turn for turn in turns}) if self.reminders else {}
        for line in lines:
            line["reminders"] = kept.get(line["turn"], []) if line["role"] == "assistant" else []
            line["pictures"] = pictures.get(line["id"], [])
            line["sticker"] = stickers.get(line["id"])
            line["receipt"] = receipts.get(line["turn"]) if line["role"] == "assistant" and line["turn"] else None
        return {"session_id": row["id"], "more": len(rows) > limit, "lines": lines}

    def before(self, soul: str, audience: str, count: int, turn: str | None) -> tuple[frozenset[str], str | None]:
        """Lines the model gets anyway, so searching old chats must not bring them up again, and the last time."""
        key = line_key(soul, turn, "me") if turn else ""
        rows = self.db.query(
            "SELECT e.id, e.occurred_at, e.external_event_id AS key FROM raw_events e JOIN sessions s ON s.id=e.session_id"
            " WHERE s.platform=? AND s.external_session_id=? ORDER BY e.occurred_at DESC, e.rowid DESC LIMIT ?",
            (PLATFORM, session_key(soul, audience), count + 1))
        own = [r for r in rows if key and r["key"] == key]
        rest = [r for r in rows if r not in own]
        return frozenset(r["id"] for r in own + rest[:count]), rest[0]["occurred_at"] if rest else None

    def confirmed_history(self, soul: str, audience: str, owner: str, turn: str,
                          history: list[dict[str, str]]) -> tuple[list[dict[str, str]], dict[tuple[str, str], str]]:
        """Legacy clients send plain lines, even from a tab that has not yet seen a withdrawal.

        Match a chronological subsequence of recent saved events. Never replace a missing line with
        another line from storage, or pass its orphaned response on its own. Only IDs stay local.
        """
        rows = self.db.query(
            "SELECT e.id,e.role,e.content,e.sender_principal_id FROM raw_events e"
            " JOIN sessions s ON s.id=e.session_id WHERE s.platform=? AND s.external_session_id=?"
            " AND s.soul_id=? AND e.role IN ('user','assistant') AND e.import_batch_id IS NULL"
            " AND coalesce(e.external_event_id,'') NOT IN (?,?)"
            " ORDER BY e.occurred_at DESC,e.seq DESC,e.rowid DESC LIMIT 48",
            (PLATFORM, session_key(soul, audience), soul, line_key(soul, turn, "me"), line_key(soul, turn, "ta")))
        matches = {}
        offset = 0
        for index in range(len(history) - 1, -1, -1):
            line = history[index]
            sender = owner if line["role"] == "user" else soul
            for i in range(offset, len(rows)):
                row = rows[i]
                if row["role"] == line["role"] and row["sender_principal_id"] == sender and row["content"] == line["content"]:
                    matches[index] = row["id"]
                    offset = i + 1
                    break
        confirmed, ids = [], {}
        missing = False
        for index, line in enumerate(history):
            if line["role"] == "user":
                missing = index not in matches
            if not missing and index in matches:
                confirmed.append(line)
                ids[line["role"], line["content"]] = matches[index]
        return confirmed, ids

    def check_retry(self, soul: str, audience: str, turn: str, message: str) -> None:
        rows = self.db.query(
            "SELECT e.role,e.content,s.external_session_id FROM raw_events e JOIN sessions s ON s.id=e.session_id"
            " WHERE e.platform=? AND e.external_event_id IN (?,?)",
            (PLATFORM, line_key(soul, turn, "me"), line_key(soul, turn, "ta")))
        if any(r["external_session_id"] != session_key(soul, audience)
               or r["role"] == "user" and r["content"] != message for r in rows):
            raise Conflict("这轮对话已经用过，请重新发送。")

    def answered(self, soul: str, turn: str) -> str | None:
        row = self.db.query_one("SELECT content FROM raw_events WHERE platform=? AND external_event_id=?",
                                (PLATFORM, line_key(soul, turn, "ta")))
        return row["content"] if row else None

    def newest(self, soul: str, audience: str, turn: str) -> bool:
        lines = self.page(soul, audience, limit=1)["lines"]
        return bool(lines) and lines[0]["turn"] == turn

    def retry_sources(
        self, soul: str, turn: str, message: str, omit: RetryWithout | None
    ) -> frozenset[str] | None:
        """Re-read the receipt and grants. Accept neither a client-supplied source list nor a stale tab."""
        lines = self.page(soul, "dm", limit=2)["lines"]
        if len(lines) == 2:
            question, answer = lines
            receipt = answer.get("receipt") or {}
            if (question["role"] == "user" and question["turn"] == answer["turn"] == turn
                    and question["content"] == message and receipt.get("can_retry_without")):
                ids = frozenset(m["id"] for m in receipt["memories"])
                if omit and answer["id"] == omit.answer_id and omit.memory_id in ids:
                    return ids - {omit.memory_id}
                # A previous answer can itself repeat the old version of an edited fact.
                if not omit and (receipt["gone"] or any(m["corrected"] for m in receipt["memories"])):
                    return ids
        if omit:
            raise Conflict("这句话或它的依据有变化，请重新打开最近一句的依据。")
        return None

    def saved(self, soul: str, turn: str) -> dict[str, Any]:
        keys = {who: line_key(soul, turn, who) for who in ("me", "ta")}
        rows = {r["key"]: r for r in self.db.query(
            "SELECT id, session_id, external_event_id AS key FROM raw_events WHERE platform=? AND external_event_id IN (?,?)",
            (PLATFORM, *keys.values()))}
        mine, answer = rows.get(keys["me"]), rows.get(keys["ta"])
        return {"session_id": mine["session_id"] if mine else None, "mine": mine["id"] if mine else None,
                "answer": answer["id"] if answer else None}

    def rename_old(self, soul: str, audience: str, title: str) -> None:
        """Chats begun in earlier versions were filed under the name of a test bench."""
        with self.db.tx() as c:
            c.execute("UPDATE sessions SET title=? WHERE platform=? AND external_session_id=? AND title LIKE ?",
                      (title, PLATFORM, session_key(soul, audience), _OLD_TITLE))

    def withdraw(self, soul: str, ids: list[str]) -> dict[str, int]:
        """Take back lines said on the companion's own page, with everything learned from them alone."""
        wanted = list(dict.fromkeys(ids))
        marks = ",".join("?" * len(wanted))
        with self.db.tx() as c:
            found = c.execute(
                f"SELECT COUNT(*) FROM raw_events e JOIN sessions s ON s.id=e.session_id WHERE e.id IN ({marks})"
                " AND s.platform=? AND s.external_session_id IN (?,?,?)",
                (*wanted, PLATFORM, *(session_key(soul, a) for a in ("dm", "group", "public")))).fetchone()[0]
            if not wanted or found != len(wanted):
                raise NotFound("找不到这些话，可能已经收回了。")
            # A suggestion that rests on nothing else would still show the words in the review list.
            from anima.core.services.corrections import KIND

            for r in c.execute("SELECT c.id, c.source_event_ids_json,x.kind AS origin FROM memory_candidates c"
                               " LEFT JOIN change_sets x ON x.id=c.change_set_id WHERE c.status='pending'").fetchall():
                sources = json.loads(r["source_event_ids_json"] or "[]")
                if sources and (set(sources) <= set(wanted) or r["origin"] == KIND and set(sources).intersection(wanted)):
                    c.execute("UPDATE memory_candidates SET status='reverted', resolved_at=? WHERE id=?", (utcnow(), r["id"]))
            shown = [p["id"] for found in self.pictures.of_events(wanted).values() for p in found]
            # A reminder asked for in these words goes with them.
            for r in c.execute(f"SELECT external_event_id AS key FROM raw_events WHERE id IN ({marks}) AND role='user'", tuple(wanted)).fetchall():
                parts = (r["key"] or "").split(":")
                if len(parts) == 3:
                    c.execute("DELETE FROM reminders WHERE soul_id=? AND source_key=?", (soul, f"talk:{soul}:{parts[1]}"))
            result = self.events.drop(c, f"id IN ({marks})", tuple(wanted))
        self.pictures.sweep(only=shown)
        return result

    def bind_receipt(self, call_id: str, answer_id: str) -> None:
        """Add only the saved event ID in the same transaction as the answer. Failed attempts still count."""
        with self.db.tx() as c:
            c.execute("UPDATE egress_log SET item_refs_json=json_insert(item_refs_json,'$[#]',?)"
                      " WHERE id=? AND purpose=? AND status='ok'", (f"answer:{answer_id}", call_id, PURPOSE))

    def receipt(self, soul: str, audience: str, turn: str, since: str, *,
                answer_id: str | None = None, preview_call: str | None = None) -> dict[str, Any] | None:
        if answer_id:
            row = self.db.query_one("SELECT occurred_at FROM raw_events WHERE id=?", (answer_id,))
            if not row:
                return None
            since = row[0]
        elif not preview_call:
            return None
        return self._receipts(soul, audience, {turn: answer_id}, since, since if answer_id else utcnow(),
                              preview_call=preview_call).get(turn)

    def _receipts(self, soul: str, audience: str, turns: dict[str, str | None], first: str, last: str, *,
                  preview_call: str | None = None) -> dict[str, dict[str, Any]]:
        """What the outbound log says about these answers. A memory deleted since then is only counted."""
        if not turns:
            return {}
        since = datetime.fromisoformat(first) - timedelta(minutes=10)
        until = datetime.fromisoformat(last) + timedelta(minutes=10)
        found: dict[str, dict[str, Any]] = {}
        for r in self.db.query(
            "SELECT id, provider, model, tokens_in, tokens_out, duration_ms, item_refs_json FROM egress_log"
            " WHERE purpose=? AND status='ok' AND at BETWEEN ? AND ? ORDER BY at,rowid",
            (PURPOSE, since.isoformat(timespec="milliseconds"), until.isoformat(timespec="milliseconds"))):
            call = dict(r)
            call_id = call.pop("id")
            if preview_call and call_id != preview_call:
                continue
            refs = json.loads(call.pop("item_refs_json") or "[]")
            turn = next((ref[5:] for ref in refs if ref.startswith("turn:")), None)
            thread_id = next((ref[7:] for ref in refs if ref.startswith("thread:")), None)
            if turn not in turns or thread_id and thread_id != session_key(soul, audience):
                continue
            if thread_id and not preview_call and f"answer:{turns[turn]}" not in refs:
                continue
            if not thread_id:
                # Legacy receipts have no scope. Do not guess if the turn is ambiguous.
                matches = self.db.query(
                    "SELECT DISTINCT s.external_session_id FROM raw_events e JOIN sessions s ON s.id=e.session_id"
                    " WHERE e.platform=? AND e.external_event_id LIKE ? LIMIT 2", (PLATFORM, f"%:{turn}:ta"))
                if len(matches) != 1 or matches[0][0] != session_key(soul, audience):
                    continue
            versions = {key: int(version) for ref in refs if ref.startswith("revision:") and ref.count(":") == 2
                        for _, key, version in [ref.split(":")] if version.isdecimal() and len(version) < 20}
            asked = next((ref[6:] for ref in refs if ref.startswith("asked:")), None)
            found[turn] = {**call, "asked": asked, "versions": versions, "refs": [ref for ref in refs if ref.startswith("mem_")]}
            if thread_id and audience == "dm" and not preview_call:
                found[turn]["can_retry_without"] = True
        wanted = {ref for call in found.values() for ref in call["refs"]}
        known: dict[str, dict[str, Any]] = {}
        if wanted:
            marks = ",".join("?" * len(wanted))
            known = {r["id"]: {"id": r["id"], "content": r["content"], "level": tier_of(r), "revision": r["revision"]}
                     for r in self.db.query(
                         "SELECT id,content,kind,pinned,tier,epistemic,emotion_intensity,revision FROM memories"
                         f" WHERE deleted_at IS NULL AND id IN ({marks}) AND namespace_id IN (SELECT target_id FROM grants"
                         " WHERE target_kind='namespace' AND principal_id=? AND can_read=1 AND revoked_at IS NULL)"
                         " AND (?='dm' OR visibility='public' OR (?='group' AND visibility='shareable'))",
                         (*wanted, soul, audience, audience))}
        from anima.core.services.corrections import pending

        disputed = pending(self.db, soul) if wanted and audience == "dm" else {}
        for call in found.values():
            refs = call.pop("refs")
            versions = call.pop("versions")
            call["memories"] = [{**known[ref], "corrected": ref in disputed or ref in versions and versions[ref] != known[ref]["revision"]}
                                for ref in refs if ref in known]
            call["gone"] = sum(ref not in known for ref in refs)
        return found


def check_turn(turn: str | None) -> str | None:
    if turn is not None and not re.fullmatch(TURN_KEY, turn):
        raise PolicyViolation("这一轮对话的编号不正确。")
    return turn
