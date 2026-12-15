"""Private, explicitly granted AstrBot links. They never receive a general API credential."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import utcnow
from anima.core.errors import PermissionDenied, PolicyViolation
from anima.core.services.events import EventIn
from anima.core.services.memories import memory_clarity_state

if TYPE_CHECKING:
    from anima.core.instance import Anima

PAIR_SECONDS = 300
FRESH = f"(julianday('now') - julianday(t.created_at)) * 86400 BETWEEN 0 AND {PAIR_SECONDS}"
SINGLE_LINE = r"^[^\x00-\x1f\x7f]+$"
SKIP = re.compile(
    r"(?:别|不要|不用|不必)(?:再|给我)?(?:记|保存|存下|存储)|(?:do not|don't|don’t) (?:remember|save|store|record)|"
    r"密码|验证码|密钥|口令|api[_ -]?key|password|bearer\s+\S+|(?:anm_|anb_|abp_|sk-)[a-z0-9_-]{12,}",
    re.I,
)


class BridgeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    adapter_id: str = Field(min_length=1, max_length=96, pattern=SINGLE_LINE)


class Grant(BridgeInput):
    soul_id: str = Field(min_length=1, max_length=100)
    account_ids: list[str] = Field(min_length=1, max_length=64)
    mode: Literal["recall", "capture", "both"]


class Inquiry(BridgeInput):
    platform: Literal["qq", "wechat"]
    audience: Literal["dm"]
    sender_tag: str = Field(pattern="^[a-f0-9]{64}$")
    message: str = Field(min_length=1, max_length=4096)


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
            issued = self.a.agents.issue_token(
                body.soul_id, label="AstrBot · " + body.adapter_id, purpose="pair" if pair else "astrbot"
            )
            if pair:
                issued["expires_in"] = PAIR_SECONDS
            c.execute(
                "INSERT INTO astrbot_links(token_id, adapter_id, platform, account_ids, mode) VALUES(?,?,?,?,?)",
                (issued["id"], body.adapter_id, actors[0]["platform"], json.dumps(body.account_ids), body.mode),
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
            }

    def _authorize(self, token_id: str, key: str, body: Inquiry, action: str) -> tuple[str, dict]:
        link, actors = self._route(token_id, key)
        actor = actors.get(body.sender_tag)
        if (
            not actor
            or body.platform != link["platform"]
            or body.adapter_id != link["adapter_id"]
            or link["mode"] not in ("both", action)
        ):
            raise PermissionDenied("此账号、机器人或操作未获授权")
        self._require(link["soul_id"], action)
        if SKIP.search(body.message):
            raise PolicyViolation("这次对话不参与记忆")
        return link["soul_id"], actor

    def _personal_memories(self, soul: str, message: str) -> list[str]:
        a = self.a
        scopes = [a.characters.get(soul)["character_namespace_id"]]
        if a.permissions.can(soul, a.global_namespace_id, "read"):
            scopes.append(a.global_namespace_id)
        # Even if a character is also a project member, a chat link never includes
        # project work, documents, raw chat history or mixed-scope summaries.
        results = a.memories.search(soul, message, namespaces=scopes, limit=12, log_access=False)
        hits = {h["id"]: h for h in results if memory_clarity_state(h) != "dormant"}
        pinned = a.db.query(
            "SELECT id,content FROM memories WHERE namespace_id IN (SELECT value FROM json_each(?))"
            " AND pinned=1 AND temporal!='expired' AND deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT 2",
            (json.dumps(scopes),),
        )
        for row in pinned:
            hits.setdefault(row["id"], dict(row))
        shown = list(hits.values())[:4]
        a.memories.log_recall(soul, shown)
        return ["· " + h["content"][:360] for h in shown]

    def recall(self, token_id: str, key: str, body: Inquiry) -> dict:
        with self.a.db.tx() as c:
            soul, actor = self._authorize(token_id, key, body, "recall")
            person = actor["principal_id"]
            name = self.a.people.address(person, soul, "dm")
            lines = [f"私聊称呼：{name}" if name else "没有确认称呼，请勿猜测姓名或使用账号。"]
            hint = self.a.relationships.hint(person, soul, body.message)
            if hint:
                lines.append(hint)
            if person == self.a.owner_id:
                lines.extend(self._personal_memories(soul, body.message))
            c.execute("UPDATE astrbot_links SET last_recall_at=? WHERE token_id=?", (utcnow(), token_id))
            return {"context": "\n".join(lines)[:3000]}

    def capture(self, token_id: str, key: str, body: CompletedTurn) -> dict:
        with self.a.db.tx() as c:
            soul, actor = self._authorize(token_id, key, body, "capture")
            if SKIP.search(body.reply):
                raise PolicyViolation("这次回复不参与记忆")
            person = actor["principal_id"]
            # A token rotation shouldn't duplicate a retried event. A different bot,
            # account binding or character must always start an independent session.
            sid = _key(soul, body.platform, body.adapter_id, actor["id"], body.conversation_id)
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
                audience="dm",
                title="AstrBot · 私聊",
                events=events,
                separate_senders=person != self.a.owner_id,
            )
            c.execute("UPDATE astrbot_links SET last_capture_at=? WHERE token_id=?", (now, token_id))
            return {k: result[k] for k in ("inserted", "duplicates")}
