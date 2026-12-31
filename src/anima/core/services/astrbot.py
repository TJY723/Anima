"""Private, explicitly granted AstrBot links. They never receive a general API credential."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
from collections.abc import Callable
from typing import TYPE_CHECKING, Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core.db import utcnow
from anima.core.errors import NotFound, PermissionDenied, PolicyViolation
from anima.core.services import aloud, corrections
from anima.core.services.chat_scope import personal_memories, private_chat_text
from anima.core.services.continuity import optional
from anima.core.services.events import EventIn
from anima.core.services.interaction import declines_address
from anima.core.services.remembering import ROOM, Asked, asks, told
from anima.core.services.room import IN_CHAT, Room, Step
from anima.core.services.stickers import Exchange
from anima.core.services.wishes import wants

if TYPE_CHECKING:
    from anima.core.instance import Anima

PAIR_SECONDS = 300
FRESH = f"(julianday('now') - julianday(t.created_at)) * 86400 BETWEEN 0 AND {PAIR_SECONDS}"
CANNOT = "对方想让你到点提醒，但在这里你做不到。老实说做不到，不要答应，也不要假装记下了。"
SINGLE_LINE = r"^[^\x00-\x1f\x7f]+$"


class BridgeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    adapter_id: str = Field(min_length=1, max_length=96, pattern=SINGLE_LINE)


class Grant(BridgeInput):
    soul_id: str = Field(min_length=1, max_length=100)
    account_ids: list[str] = Field(min_length=1, max_length=64)
    mode: Literal["recall", "capture", "both"]
    persona: bool = False
    room: bool = False  # The page inside AstrBot may show and change what belongs to this companion.
    group_ids: list[Annotated[str, Field(pattern=r"^[0-9]{4,16}$")]] = Field(default_factory=list, max_length=32)


class Inquiry(BridgeInput):
    platform: Literal["qq", "wechat"]
    audience: Literal["dm", "group"]
    sender_tag: str = Field(pattern="^[a-f0-9]{64}$")
    group_tag: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")
    message: str = Field(min_length=1, max_length=4096)
    stickers: bool = False  # Whether this plugin can put a sticker behind the answer.
    # The platform's own id of this message, sent only by a plugin that can bring a reminder back here.
    remind: str | None = Field(default=None, min_length=1, max_length=256, pattern=SINGLE_LINE)
    # Whether this plugin can send a recording: one from here, also one of the bot's own, or the bot reads everything aloud already.
    voice: Literal["own", "bot", "host"] | None = None
    spoken: bool = False  # The owner said this instead of typing it.

    @model_validator(mode="after")
    def _one_place(self):
        if (self.audience == "group") != (self.group_tag is not None):
            raise ValueError("群聊需要群标识，私聊不能带群标识")
        return self


class Outbox(BridgeInput):
    # The private chats this bot can reach right now, as the same opaque marks used for every message.
    homes: list[Annotated[str, Field(pattern="^[a-f0-9]{64}$")]] = Field(default_factory=list, max_length=64)
    busy: bool = False


class Arrival(BridgeInput):
    note_id: str = Field(min_length=1, max_length=64, pattern=SINGLE_LINE)
    arrived: bool


class LostSticker(BridgeInput):
    line: str = Field(min_length=1, max_length=64, pattern=SINGLE_LINE)


class LostVoice(BridgeInput):
    why: Literal["bot", "platform"]


class CompletedTurn(Inquiry):
    message_id: str = Field(min_length=1, max_length=256, pattern=SINGLE_LINE)
    conversation_id: str = Field(min_length=1, max_length=256, pattern=SINGLE_LINE)
    reply: str = Field(min_length=1, max_length=8192)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _key(*items: str) -> str:
    return "astrbot:" + _digest(json.dumps(items, ensure_ascii=False))


class AstrBotLinks:
    def __init__(self, core: Anima):
        self.a = core

    def _accounts(self, ids: list[str]) -> list[dict]:
        # Never inherit an old grant after unbinding and relinking a platform account.
        rows = self.a.db.query(
            "SELECT e.* FROM external_identities e JOIN principals p ON p.id=e.principal_id"
            " WHERE e.confirmed=1 AND p.archived_at IS NULL AND p.kind='user'"
            " AND e.id IN (SELECT value FROM json_each(?)) ORDER BY e.rowid",
            (json.dumps(ids),),
        )
        return [dict(r) for r in rows]

    def create(self, body: Grant, *, pair: bool = False) -> dict:
        with self.a.db.tx() as c:
            self.a.characters.get(body.soul_id)
            actors = self._accounts(body.account_ids)
            if len(actors) != len(body.account_ids) or len({p["platform"] for p in actors}) != 1:
                raise PolicyViolation("请选择同一平台已确认的账号，不能重复选择")
            self._require(body.soul_id, body.mode)
            groups = list(dict.fromkeys(body.group_ids))
            if groups and actors[0]["platform"] != "qq":
                raise PolicyViolation("目前只支持 QQ 群")
            if body.room and not self._owned(body.account_ids):
                raise PolicyViolation("要在 AstrBot 里打开 TA 的房间，这条连接需要绑定你本人的账号")
            issued = self.a.agents.issue_token(
                body.soul_id, label="AstrBot · " + body.adapter_id, purpose="pair" if pair else "astrbot"
            )
            if pair:
                issued["expires_in"] = PAIR_SECONDS
            c.execute(
                "INSERT INTO astrbot_links(token_id, adapter_id, platform, account_ids, mode, persona, group_ids, room)"
                " VALUES(?,?,?,?,?,?,?,?)",
                (issued["id"], body.adapter_id, actors[0]["platform"], json.dumps(body.account_ids), body.mode,
                 int(body.persona), json.dumps(groups), int(body.room)),
            )
        return issued

    def exchange(self, code: str) -> str | None:
        if not re.fullmatch(r"abp_[A-Za-z0-9_-]{32}", code):
            return None
        with self.a.db.tx() as c:
            row = c.execute(
                "SELECT t.id,t.principal_id,l.account_ids,l.mode FROM app_tokens t"
                " JOIN astrbot_links l ON l.token_id=t.id"
                " JOIN principals p ON p.id=t.principal_id AND p.archived_at IS NULL"
                f" WHERE t.revoked_at IS NULL AND t.token_hash=? AND {FRESH}",
                (_digest(code),),
            ).fetchone()
            if not row or not self._accounts(json.loads(row["account_ids"])):
                return None
            self._require(row["principal_id"], row["mode"])
            # Only the plugin receives the replacement. Neither value is persisted in clear on Anima.
            token = "anb_" + secrets.token_urlsafe(24)
            c.execute(
                "UPDATE app_tokens SET token_hash=?,token_prefix=? WHERE id=?",
                (_digest(token), token[:10] + "…", row["id"]),
            )
            return token

    def list_active(self) -> list[dict]:
        out = []
        for row in self.a.db.query(
            "SELECT l.*, t.principal_id AS soul_id,t.token_prefix,t.created_at,t.last_used_at,"
            " CASE WHEN substr(t.token_prefix,1,4)='anb_' THEN 'paired'"
            f" WHEN {FRESH} THEN 'pending' ELSE 'expired' END AS state,"
            " p.display_name AS soul_name FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
            " JOIN principals p ON p.id=t.principal_id WHERE t.revoked_at IS NULL AND p.archived_at IS NULL"
            " ORDER BY t.created_at DESC, t.rowid DESC"
        ):
            item = dict(row)
            item["account_ids"] = [x["id"] for x in self._accounts(json.loads(item["account_ids"]))]
            item["group_ids"] = json.loads(item["group_ids"])
            item["persona"] = bool(item["persona"])
            item["deliver"] = bool(item["deliver"])
            item["can_deliver"] = self._may_deliver(item)
            item["room"] = bool(item["room"])
            item["can_room"] = self._owned(item["account_ids"])
            extra = optional(lambda row=row: self.a.continuity.grants.describe(row["soul_id"], row["token_id"]))
            if extra:
                item.update(extra)
            out.append(item)
        return out

    def _require(self, soul: str, mode: str) -> None:
        p = self.a.permissions
        if mode != "capture" and not p.may_use_personal_space(soul):
            raise PermissionDenied("此灵魂没有读取专属记忆的权限")
        if mode != "recall" and not p.may_use_personal_space(soul, "write"):
            raise PermissionDenied("此灵魂没有记录对话的权限")

    def _route(self, token_id: str, key: str) -> tuple[dict, dict]:
        # Check again under the transaction lock in case a revocation raced authentication.
        link = self.a.db.query_one(
            "SELECT l.*, t.principal_id AS soul_id FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
            " JOIN principals p ON p.id=t.principal_id WHERE l.token_id=? AND t.revoked_at IS NULL"
            " AND p.archived_at IS NULL AND p.kind='character'",
            (token_id,),
        )
        if not link:
            raise PermissionDenied("请重新连接 AstrBot")
        available = {}
        for account in self._accounts(json.loads(link["account_ids"])):
            if account["platform"] == link["platform"]:
                value = f"{link['platform']}\n{link['adapter_id']}\n{account['external_id']}"
                tag = hmac.digest(key.encode(), value.encode(), "sha256").hex()
                available[tag] = account
        return dict(link), available

    @staticmethod
    def _groups(link: dict, key: str) -> list[str]:
        # The trailing marker keeps a group from ever matching an account with the same number.
        return [
            hmac.digest(key.encode(), f"{link['platform']}\n{link['adapter_id']}\n{gid}\ngroup".encode(), "sha256").hex()
            for gid in json.loads(link["group_ids"])
        ]

    def _persona(self, soul: str) -> str:
        """Who is speaking. Background can hold private history, so it stays in Anima."""
        if not self.a.souls.get_soul(soul, include_history=False)["modules"].get("persona_facets"):
            return ""
        card = self.a.characters.get(soul)
        lines = [f"你是「{card['name']}」。"]
        for key, label in (("personality", "性格"), ("speaking_style", "说话方式")):
            text = card["persona"].get(key)
            if isinstance(text, str) and text.strip() and not private_chat_text(text):
                lines.append(f"{label}：{text.strip()[:320]}")
        return "\n".join(lines) if len(lines) > 1 else ""

    def status(self, token_id: str, key: str) -> dict:
        with self.a.db.tx():
            link, actors = self._route(token_id, key)
            self._require(link["soul_id"], link["mode"])
            # The adapter can filter out other senders before transmitting a message.
            return {
                "platform": link["platform"],
                "adapter_id": link["adapter_id"],
                "mode": link["mode"],
                "accounts": [_digest(tag) for tag in actors],
                "groups": [_digest(tag) for tag in self._groups(link, key)] if actors else [],
                "persona": self._persona(link["soul_id"]) if link["persona"] else "",
                "deliver": bool(link["deliver"]),
                # Whose private chat a sticker may go to. Nobody else is asked about one.
                "stickers": [_digest(tag) for tag, x in actors.items() if x["principal_id"] == self.a.owner_id]
                if self.a.stickers.ready(link["soul_id"]) else [],
                # Who may ask to be reminded here, and in how many seconds this bot has something to say.
                "reminders": {"who": [_digest(tag) for tag, x in actors.items() if x["principal_id"] == self.a.owner_id],
                              "next": self._until(link)},
                # Whose answers may be spoken. QQ only: the WeChat side of AstrBot cannot send a recording.
                "voice": [_digest(tag) for tag, x in actors.items() if x["principal_id"] == self.a.owner_id]
                if link["platform"] == "qq" else [],
                "room": self._opened(link),
                "name": self.a.characters.get(link["soul_id"])["name"],
            }

    # ------------------------------------------------------------------ TA's room, opened inside AstrBot

    def _owned(self, ids: list[str]) -> bool:
        return any(x["principal_id"] == self.a.owner_id for x in self._accounts(ids))

    def _opened(self, link: dict) -> bool:
        """Losing the owner's account closes the room as well, whatever was allowed before."""
        return bool(link["room"]) and self._owned(json.loads(link["account_ids"]))

    def set_room(self, token_id: str, on: bool) -> list[dict]:
        with self.a.db.tx() as c:
            link = c.execute("SELECT l.account_ids FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
                             " WHERE l.token_id=? AND t.revoked_at IS NULL", (token_id,)).fetchone()
            if not link:
                raise NotFound("这条连接已经不在了")
            if on and not self._owned(json.loads(link["account_ids"])):
                raise PolicyViolation("要在 AstrBot 里打开 TA 的房间，这条连接需要绑定你本人的账号")
            c.execute("UPDATE astrbot_links SET room=? WHERE token_id=?", (int(on), token_id))
        return self.list_active()

    def room(self, token_id: str, key: str, body: Step, wake: Callable[[], Any] | None = None) -> dict:
        # No transaction around it: some steps wait for a model, and each one guards its own writing.
        link, actors = self._route(token_id, key)
        if not self._opened(link):
            raise PermissionDenied("还没有允许在 AstrBot 里打开 TA 的房间。请到 Anima 的「连接应用 → QQ 和微信」里打开")
        if body.sender_tag is not None:
            who = actors.get(body.sender_tag)
            if not who or who["principal_id"] != self.a.owner_id or body.do not in IN_CHAT:
                raise PermissionDenied("这条指令只有你本人能用")
        return Room(self.a, link, body.tz, may_deliver=self._may_deliver(link), wake=wake,
                    deliver=lambda on: self.set_deliver(token_id, on)).act(body)

    def owner_home(self, token_id: str, key: str, body: Outbox) -> dict:
        """Which of the private chats this bot can reach is the owner's, for a delivery test."""
        link, actors = self._route(token_id, key)
        if not self._opened(link):
            raise PermissionDenied("还没有允许在 AstrBot 里打开 TA 的房间")
        return {"to": next((t for t, x in actors.items() if x["principal_id"] == self.a.owner_id and t in body.homes), None)}

    # ------------------------------------------------------------------ a first word, brought to the owner's own chat

    def _may_deliver(self, link: dict) -> bool:
        ids = link["account_ids"] if isinstance(link["account_ids"], list) else json.loads(link["account_ids"])
        return link["platform"] == "qq" and any(x["principal_id"] == self.a.owner_id for x in self._accounts(ids))

    def set_deliver(self, token_id: str, on: bool) -> list[dict]:
        with self.a.db.tx() as c:
            link = c.execute(
                "SELECT l.*,t.principal_id AS soul_id FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
                " WHERE l.token_id=? AND t.revoked_at IS NULL", (token_id,)).fetchone()
            if not link:
                raise NotFound("这条连接已经不在了")
            if on and not self._may_deliver(dict(link)):
                raise PolicyViolation("目前只能送到你自己的 QQ 私聊，请先在这条连接里绑定本人账号")
            if on:
                # One companion speaks first in one place only.
                c.execute("UPDATE astrbot_links SET deliver=0 WHERE token_id IN (SELECT id FROM app_tokens WHERE principal_id=?)",
                          (link["soul_id"],))
            c.execute("UPDATE astrbot_links SET deliver=?,deliver_note='' WHERE token_id=?", (int(on), token_id))
        return self.list_active()

    def outbox(self, token_id: str, key: str, body: Outbox) -> dict:
        """Hand out one waiting note, once. A lost answer never makes the companion say it twice."""
        with self.a.db.tx() as c:
            link, actors = self._route(token_id, key)
            if link["adapter_id"] != body.adapter_id:
                return {"note": None}
            soul = link["soul_id"]
            self._require(soul, link["mode"])
            home = next((tag for tag, x in actors.items() if x["principal_id"] == self.a.owner_id and tag in body.homes), None)
            # Asked for, so neither the night nor another plugin that talks first holds it back.
            if home and (call := self.a.reminders.hand_out(soul, self._place(link), token_id, any_place=bool(link["deliver"]))):
                return {"note": {**call, "to": home}, "next": self._until(link)}
            following = {"next": self._until(link)}
            if not link["deliver"]:
                return {"note": None, **following}
            state = "busy" if body.busy else "" if home else "home"
            c.execute("UPDATE astrbot_links SET deliver_note=? WHERE token_id=?", (state, token_id))
            rules = self.a.life.read(soul)
            here = self.a.life.here(soul)
            if state or not rules["care"] or rules["notice"] and rules["stale"] or self.a.life.care.disturbs(soul, rules, here):
                return {"note": None, **following}
            note = self.a.life.care.waiting(soul, here)
            if not note or private_chat_text(note["text"]):
                return {"note": None, **following}
            if not c.execute("INSERT OR IGNORE INTO care_deliveries(note_id,token_id,text,handed_at) VALUES (?,?,?,?)",
                             (note["id"], token_id, note["text"], utcnow())).rowcount:
                return {"note": None, **following}
            return {"note": {"id": note["id"], "text": note["text"], "to": home}, **following}

    def arrived(self, token_id: str, key: str, body: Arrival) -> dict:
        with self.a.db.tx() as c:
            link, actors = self._route(token_id, key)
            if link["adapter_id"] == body.adapter_id and body.note_id.startswith("rmc_"):
                if said := self.a.reminders.arrived(body.note_id, token_id, body.arrived):
                    self._log_first(link, actors, body.note_id, said["text"], utcnow())
                return {"ok": True}
            row = c.execute("SELECT * FROM care_deliveries WHERE note_id=? AND token_id=? AND arrived_at IS NULL",
                            (body.note_id, token_id)).fetchone()
            if not row or link["adapter_id"] != body.adapter_id:
                raise NotFound("没有等待送达的这句话")
            soul = link["soul_id"]
            self._require(soul, link["mode"])
            allowed = link["deliver"] and any(x["principal_id"] == self.a.owner_id for x in actors.values())
            current = self.a.life.care.waiting(soul, self.a.life.here(soul)) if allowed and body.arrived else None
            if not current or current["id"] != body.note_id or current["text"] != row["text"]:
                # Retain the delivery id to prevent a replay, including after a failed write.
                c.execute("UPDATE care_deliveries SET text='' WHERE note_id=?", (body.note_id,))
                return {"ok": True}
            if not c.execute("UPDATE care_notes SET state='answered' WHERE id=? AND soul_id=? AND state='waiting'",
                             (body.note_id, soul)).rowcount:
                return {"ok": True}
            now = utcnow()
            c.execute("UPDATE care_deliveries SET arrived_at=? WHERE note_id=?", (now, body.note_id))
            self._log_first(link, actors, body.note_id, row["text"], now)
            return {"ok": True}

    def _log_first(self, link: dict, actors: dict, note: str, text: str, now: str) -> None:
        soul, owner = link["soul_id"], next((x for x in actors.values() if x["principal_id"] == self.a.owner_id), None)
        if owner:
            sid = _key(soul, link["platform"], link["adapter_id"], owner["id"], "care")
            self.a.log_realtime_events(
                platform=link["platform"], external_session_id=sid, character_id=soul, audience="dm", title="AstrBot · 私聊",
                events=[EventIn("assistant", text, now, external_event_id=_key(sid, note), sender_principal_id=soul)])
            self.a.life.care.mark_imagined(soul, note, _key(sid, note))

    # ------------------------------------------------------------------ a sticker behind the answer

    @staticmethod
    def _talk_id(soul: str, body: CompletedTurn, actor: dict) -> str:
        """A different bot, account binding or character must always start an independent session."""
        group = ("group",) if body.group_tag is not None else ()
        return _key(soul, body.platform, body.adapter_id, actor["id"], body.conversation_id, *group)

    def sticker(self, token_id: str, key: str, body: CompletedTurn) -> dict:
        """Only in the owner's own private chat. The two lines are read for the choice and not kept here."""
        link, actors = self._route(token_id, key)
        actor = actors.get(body.sender_tag)
        if (not actor or actor["principal_id"] != self.a.owner_id or body.group_tag is not None
                or body.platform != link["platform"] or body.adapter_id != link["adapter_id"]):
            raise PermissionDenied("表情包只在你本人的私聊里发")
        soul = link["soul_id"]
        self._require(soul, link["mode"])
        kept = self.a.db.query_one("SELECT id FROM raw_events WHERE platform=? AND external_event_id=?",
                                   (body.platform, _key(self._talk_id(soul, body, actor), body.message_id, "assistant")))
        found = self.a.stickers.pick(soul, Exchange(said=body.message, reply=body.reply, event_id=kept["id"] if kept else ""), link["platform"])
        if not found:
            return {"sticker": None}
        data, mime = self.a.stickers.picture(soul, found["id"])
        return {"sticker": {"line": found["line"], "mime": mime, "data": base64.b64encode(data).decode()}}

    def sticker_lost(self, token_id: str, key: str, body: LostSticker) -> dict:
        link, _ = self._route(token_id, key)
        if body.adapter_id != link["adapter_id"]:
            raise PermissionDenied("连接只能用于已绑定的机器人")
        self.a.stickers.unsent(link["soul_id"], body.line)
        return {"ok": True}

    # ------------------------------------------------------------------ an answer that is heard

    def voice(self, token_id: str, key: str, body: CompletedTurn) -> dict:
        """The recording for one answer in the owner's own chat. Without one the words are sent as they are."""
        link, actors = self._route(token_id, key)
        actor = actors.get(body.sender_tag)
        if (not actor or actor["principal_id"] != self.a.owner_id or body.group_tag is not None or link["platform"] != "qq"
                or body.platform != "qq" or body.adapter_id != link["adapter_id"]):
            raise PermissionDenied("语音只在你本人的 QQ 私聊里发")
        self._require(link["soul_id"], link["mode"])
        said = self.a.aloud.say(link["soul_id"], body.reply)
        return {"voice": said and {"words": said["words"], "sound": said["sound"] and base64.b64encode(said["sound"]).decode()}}

    def voice_lost(self, token_id: str, key: str, body: LostVoice) -> dict:
        link, _ = self._route(token_id, key)
        if body.adapter_id != link["adapter_id"]:
            raise PermissionDenied("连接只能用于已绑定的机器人")
        self.a.aloud.lost(link["soul_id"], body.why)
        return {"ok": True}

    def _aloud(self, link: Any, soul: str, body: Inquiry, following: dict[str, Any]) -> str:
        can = (body.voice or "") if link["platform"] == "qq" else ""
        if can != link["voice"]:
            with self.a.db.tx() as c:
                c.execute("UPDATE astrbot_links SET voice=? WHERE token_id=?", (can, link["token_id"]))
        plan = self.a.aloud.plan(soul, body.message, can, body.spoken)
        if plan.way:
            following["voice"] = plan.way
        return plan.hint

    def _said_first(self, soul: str) -> str:
        """The host knows nothing of a line it did not write itself."""
        row = self.a.db.query_one(
            "SELECT d.text,d.arrived_at FROM care_deliveries d JOIN care_notes n ON n.id=d.note_id WHERE n.soul_id=?"
            " AND julianday('now')-julianday(d.arrived_at)<2 ORDER BY d.arrived_at DESC LIMIT 1", (soul,))
        last = self.a.life.care.last_said(soul) if row else None
        return f"你不久前主动对对方说过：「{row['text']}」" if row and (not last or last["occurred_at"] < row["arrived_at"]) else ""

    def _authorize(self, token_id: str, key: str, body: Inquiry, action: str) -> tuple[str, dict | None]:
        link, actors = self._route(token_id, key)
        actor = actors.get(body.sender_tag)
        # Anyone may speak to the bot in an approved group, but only a confirmed
        # account is recognised or recorded.
        here = actor if body.group_tag is None else actors and body.group_tag in self._groups(link, key)
        if (
            not here
            or (action == "capture" and not actor)
            or body.platform != link["platform"]
            or body.adapter_id != link["adapter_id"]
            or link["mode"] not in ("both", action)
        ):
            raise PermissionDenied("此账号、机器人或操作未获授权")
        self._require(link["soul_id"], action)
        if private_chat_text(body.message):
            raise PolicyViolation("这次对话不参与记忆")
        return link["soul_id"], actor

    def recall(self, token_id: str, key: str, body: Inquiry) -> dict:
        with self.a.db.tx() as c:
            soul, actor = self._authorize(token_id, key, body, "recall")
            link = c.execute("SELECT l.*,t.principal_id AS soul_id FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
                             " WHERE l.token_id=?", (token_id,)).fetchone()
            if body.audience == "group":
                manner = self._manner(soul, body.message, "group", False, 500) if link["persona"] else ""
                context = self._in_group(soul, actor, body.message, manner)
                c.execute("UPDATE astrbot_links SET last_recall_at=? WHERE token_id=?", (utcnow(), token_id))
                return {"context": context}
            person = actor["principal_id"]
            following: dict[str, Any] = {}
            asked = asks(body.message)
            old = corrections.superseded(self.a.db, soul, corrections.pending(self.a.db, soul)) if person == self.a.owner_id else None
            hint = self.a.relationships.for_turn(person, soul, body.message,
                                                 blocked=lambda text: private_chat_text(text) or bool(old and old(text)))
            name = None if hint.neutral_address or declines_address(body.message) else self.a.people.address(person, soul, "dm")
            lines = [
                f"私聊称呼：{name}"
                if name and not private_chat_text(name)
                else "没有确认称呼，请勿猜测姓名或使用账号。"
            ]
            if hint.text:
                lines.append(hint.text)
            if link["persona"]:
                lines.extend(filter(None, [self._manner(soul, body.message, "dm", person == self.a.owner_id, 800)]))
            if person == self.a.owner_id:
                lines.extend(filter(None, [self._said_first(soul), self.a.dates.for_turn(soul, body.message),
                                           self.a.life.around(soul, body.message),
                                           self.a.life.for_turn(soul, body.message), self.a.world.for_turn(soul, body.message),
                                           self.a.together.for_turn(soul, body.message),
                                           self.a.stickers.for_turn(soul, body.message, body.stickers),
                                           self._remind(link, soul, body, following), self._aloud(link, soul, body, following),
                                           self.a.circle.mentioned(soul, body.message)]))
                budget = 3000 - len("\n".join(lines)) - (ROOM if asked else 0)
                notes = personal_memories(
                    self.a,
                    soul,
                    body.message,
                    include_global=True,
                    fits=lambda items: sum(3 + len(t) for t in items) <= budget,
                    asked=asked,
                )
                lines.extend("· " + text for text in notes)
            else:
                lines.append(self.a.circle.for_turn(soul, person, body.message))
                if wants(body.message):
                    lines.insert(1, CANNOT)
                if aloud.asks(body.message):
                    lines.insert(1, aloud.CANNOT)
            # Temporary choices are not evidence about the past. Do not truncate a numbered list.
            if asked:
                lines = ["\n".join(lines)[:3000 - ROOM], self._told(asked, lines)]
            elif body.platform == "qq" and person == self.a.owner_id:
                def matching():
                    cache = self.a.continuity
                    grant = cache.grants.active(soul)
                    if grant and grant.token == token_id and grant.account == actor["id"]:
                        choice = cache.resolve(grant, "qq", body.message, room=2999 - len("\n".join(lines)))
                        if choice and (not choice.item_id or cache.used(grant, "qq", choice)):
                            return choice.text

                if added := optional(matching):
                    lines.append(added)
            c.execute("UPDATE astrbot_links SET last_recall_at=? WHERE token_id=?", (utcnow(), token_id))
            return {"context": "\n".join(lines)[:3000], **following}

    @staticmethod
    def _told(asked: Asked, lines: list[str], audience: str = "dm") -> str:
        """How they talk says nothing about the past, everything else may answer the question."""
        return told(asked.level(line for line in lines if not line.startswith(("怎么说话", "· "))), audience)

    def _place(self, link: Any) -> str:
        return f"{link['platform']}:{link['adapter_id']}"

    def _until(self, link: Any) -> int | None:
        return self.a.reminders.until(link["soul_id"], self._place(link), any_place=bool(link["deliver"]))

    def _remind(self, link: Any, soul: str, body: Inquiry, following: dict[str, Any]) -> str:
        """Asked for here, so it is said here. An older plugin would not know how to bring it."""
        if not body.remind:
            return CANNOT if wants(body.message) else ""
        place = self._place(link)
        heard = self.a.reminders.hear(soul, body.message, name=self.a.characters.get(soul)["name"], place=place,
                                      key=_key(soul, place, body.remind))
        following["next"] = self._until(link)
        return heard.hint

    def _manner(self, soul: str, message: str, audience: str, to_owner: bool, limit: int) -> str:
        """How the companion talks. Only where this bot speaks as them, as with the rest of the persona."""
        if not self.a.souls.get_soul(soul, include_history=False)["modules"].get("persona_facets"):
            return ""
        text = self.a.manner.hint(soul, message, audience=audience, to_owner=to_owner, limit=limit, through="app:astrbot")
        return "怎么说话：\n" + text if text else ""

    def _in_group(self, soul: str, actor: dict | None, message: str, manner: str = "") -> str:
        """Nothing learned in private: no mood, relationship or notes that are not marked shareable."""
        name = self.a.people.address(actor["principal_id"], soul, "group") if actor else ""
        lines = [
            "这是群聊，在场的不止一个人。不要提起私聊里的事。",
            f"群里可称呼对方：{name}" if name and not private_chat_text(name) else "没有确认称呼，请勿猜测姓名或使用账号。",
            *filter(None, [manner, CANNOT if wants(message) else "", aloud.CANNOT if aloud.asks(message) else ""]),
        ]
        asked = asks(message)
        budget = 1600 - len("\n".join(lines)) - (ROOM if asked else 0)
        notes = personal_memories(
            self.a, soul, message, include_global=True, visibilities=("shareable", "public"),
            fits=lambda items: sum(3 + len(t) for t in items) <= budget, asked=asked,
        )
        lines += ["· " + text for text in notes]
        return "\n".join([*lines, self._told(asked, lines, "group")] if asked else lines)

    def capture(self, token_id: str, key: str, body: CompletedTurn) -> dict:
        with self.a.db.serialized():
            with self.a.db.tx() as c:
                soul, actor = self._authorize(token_id, key, body, "capture")
                if private_chat_text(body.reply):
                    raise PolicyViolation("这次回复不参与记忆")
                person = actor["principal_id"]
                # A token rotation shouldn't duplicate a retried event.
                group = body.group_tag is not None
                sid = self._talk_id(soul, body, actor)
                now = utcnow()
                events = [
                    EventIn(
                        role=role,
                        content=text,
                        occurred_at=now,
                        sender_principal_id=author,
                        external_event_id=_key(sid, body.message_id, role),
                        seq=seq,
                    )
                    for seq, (role, text, author) in enumerate(
                        [
                            ("user", body.message, person),
                            ("assistant", body.reply, soul),
                        ]
                    )
                ]
                result = self.a.log_realtime_events(
                    platform=body.platform,
                    external_session_id=sid,
                    character_id=soul,
                    audience=body.audience,
                    title="AstrBot · 群聊" if group else "AstrBot · 私聊",
                    events=events,
                    separate_senders=group or person != self.a.owner_id,
                )
                c.execute("UPDATE astrbot_links SET last_capture_at=? WHERE token_id=?", (now, token_id))
            if not group and person == self.a.owner_id and body.platform == "qq" and result["inserted"] == 2:
                def remember():
                    cache = self.a.continuity
                    grant = cache.grants.active(soul)
                    if not grant or grant.token != token_id or grant.account != actor["id"]:
                        return
                    ids = tuple(self.a.db.query_one("SELECT id FROM raw_events WHERE platform='qq' AND external_event_id=?",
                                                   (event.external_event_id,))[0] for event in events)
                    cache.remember(grant, "qq", body.message, body.reply, ids)

                optional(remember)
            return {k: result[k] for k in ("inserted", "duplicates")}
