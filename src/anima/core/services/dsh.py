"""Narrow, revocable grants for a single DeepSeek Harness workspace and character.

No file paths, tool results, model output, project documents or general API tokens
cross this bridge. Pairing, routing checks and mutations are serialized together.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import utcnow
from anima.core.errors import PermissionDenied, PolicyViolation
from anima.core.services.astrbot import FRESH, PAIR_SECONDS, SINGLE_LINE, SKIP
from anima.core.services.chat_scope import personal_memories
from anima.core.services.events import EventIn

if TYPE_CHECKING:
    from anima.core.instance import Anima

TAG = "^[a-f0-9]{64}$"
SENSITIVE = re.compile(
    r"\x60{3}|~~~|-----BEGIN |(?:access[ _-]?)?(?:token|secret|passwd|authorization|cookie)\s*[:=]|"
    r"(?:^|[\s'\"=])(?:[a-z]:[\\/]|/(?:home|Users|root)/)|\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{8,}|"
    r"\.env\b|ssh-(?:ed25519|rsa)|(?:别|不要|不用|请勿|禁止|不许)(?:再|给我|把这[句条]话?)?(?:记|留|保存|存储|记录|回忆|同步)|"
    r"(?:don't|do not|don’t) (?:log|retain|sync|recall)|\b(?:incognito|off the record)\b|临时对话|无痕模式",
    re.I,
)
EXPLICIT = re.compile(
    r"^(?:(?:请|帮我|请帮我)?(?:记住|记下)(?:这[句条]话?)?|(?:please )?remember\b(?: that\b)?)"
    r"\s*[:：，,]?\s*([^\r\n]{1,360})$",
    re.I,
)


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class Grant(StrictInput):
    soul_id: str = Field(min_length=1, max_length=100)
    mode: Literal["memory", "soul"] = "memory"
    label: str = Field(default="我的工作区", min_length=1, max_length=48, pattern=SINGLE_LINE)
    write: bool = False
    include_global: bool = False


class Workspace(StrictInput):
    workspace: str = Field(pattern=TAG)


class Query(Workspace):
    message: str = Field(min_length=1, max_length=2000)


class Turn(Query):
    session: str = Field(pattern=TAG)
    message_id: str = Field(pattern=TAG)


def _digest(*items: str) -> str:
    return hashlib.sha256("\0".join(items).encode()).hexdigest()


def _private(message: str) -> bool:
    return bool(SKIP.search(message) or SENSITIVE.search(message) or "\x00" in message)


def _fact(message: str) -> str:
    match = EXPLICIT.fullmatch(message)
    if not match or message.endswith(("?", "？")):
        return ""
    return match[1].strip(" \t:：，,")


class DshLinks:
    def __init__(self, core: Anima):
        self.a = core

    def _require(self, soul: str, write: bool) -> None:
        p = self.a.permissions
        if not p.may_use_personal_space(soul) or (write and not p.may_use_personal_space(soul, "write")):
            raise PermissionDenied("此角色没有相应的专属记忆权限")

    def create(self, body: Grant) -> dict:
        with self.a.db.tx() as c:
            self.a.characters.get(body.soul_id)
            self._require(body.soul_id, body.write)
            if body.include_global:
                self.a.permissions.require(body.soul_id, self.a.global_namespace_id, "read")
            if _private(body.label):
                raise PolicyViolation("请使用普通工作区别名，不要填写令牌或路径")
            issued = self.a.agents.issue_token(body.soul_id, label="DSH · " + body.label, purpose="dsh_pair")
            c.execute(
                "INSERT INTO dsh_links(token_id,mode,can_write,include_global) VALUES(?,?,?,?)",
                (issued["id"], body.mode, body.write, body.include_global),
            )
            return {**issued, "expires_in": PAIR_SECONDS}

    def exchange(self, code: str, body: Workspace) -> str | None:
        if not re.fullmatch(r"adp_[A-Za-z0-9_-]{32}", code):
            return None
        with self.a.db.tx() as c:
            row = c.execute(
                "SELECT t.id,t.principal_id,l.can_write FROM app_tokens t JOIN dsh_links l ON l.token_id=t.id"
                " JOIN principals p ON p.id=t.principal_id AND p.archived_at IS NULL AND p.kind='character'"
                f" WHERE t.revoked_at IS NULL AND t.token_hash=? AND l.workspace_hash IS NULL AND {FRESH}",
                (_digest(code),),
            ).fetchone()
            if not row:
                return None
            self._require(row["principal_id"], row["can_write"])
            token = "adh_" + secrets.token_urlsafe(24)
            c.execute("UPDATE dsh_links SET workspace_hash=? WHERE token_id=?", (_digest(body.workspace), row["id"]))
            c.execute(
                "UPDATE app_tokens SET token_hash=?,token_prefix=? WHERE id=?",
                (_digest(token), token[:10] + "…", row["id"]),
            )
            return token

    def list_active(self) -> list[dict]:
        rows = self.a.db.query(
            "SELECT l.token_id,l.mode,l.can_write,l.include_global,l.last_recall_at,l.last_recall_count,l.last_capture_at,"
            " t.label,t.created_at,t.last_used_at,t.principal_id AS soul_id,p.display_name AS soul_name,"
            " CASE WHEN l.workspace_hash IS NOT NULL THEN 'paired'"
            f" WHEN {FRESH} THEN 'pending' ELSE 'expired' END AS state"
            " FROM dsh_links l JOIN app_tokens t ON t.id=l.token_id JOIN principals p ON p.id=t.principal_id"
            " WHERE t.revoked_at IS NULL AND p.archived_at IS NULL ORDER BY t.created_at DESC,t.rowid DESC"
        )
        return [{**r, "can_write": bool(r["can_write"]), "include_global": bool(r["include_global"])} for r in rows]

    def _route(self, tid: str, body: Workspace, *, closing: bool = False) -> sqlite3.Row:
        # Check under the transaction lock in case a revocation raced authentication.
        row = self.a.db.query_one(
            "SELECT t.principal_id AS soul,p.display_name AS role,l.* FROM dsh_links l"
            " JOIN app_tokens t ON t.id=l.token_id JOIN principals p ON p.id=t.principal_id"
            " WHERE t.id=? AND t.revoked_at IS NULL AND p.archived_at IS NULL AND p.kind='character'",
            (tid,),
        )
        if not row or not hmac.compare_digest(row["workspace_hash"] or "", _digest(body.workspace)):
            raise PermissionDenied("请在当前工作区重新配对 Anima")
        if not closing:
            if isinstance(body, Turn) and not row["can_write"]:
                raise PermissionDenied("当前连接仅可回忆")
            self._require(row["soul"], isinstance(body, Turn))
            if isinstance(body, Query) and _private(body.message):
                raise PolicyViolation("这次对话不参与记忆")
        return row

    def _global(self, link: sqlite3.Row) -> bool:
        return bool(link["include_global"] and self.a.permissions.can(link["soul"], self.a.global_namespace_id, "read"))

    def status(self, tid: str, body: Workspace) -> dict:
        with self.a.db.tx():
            link = self._route(tid, body)
            return {
                "role": link["role"],
                "mode": link["mode"],
                "write": bool(link["can_write"]),
                "include_global": self._global(link),
            }

    def disconnect(self, tid: str, body: Workspace) -> dict:
        with self.a.db.tx():
            self._route(tid, body, closing=True)
            self.a.agents.revoke_token(tid)
            return {"disconnected": True}

    def recall(self, tid: str, body: Query) -> dict:
        with self.a.db.tx() as c:
            link = self._route(tid, body)
            a, soul = self.a, link["soul"]
            lines = []
            if link["mode"] == "soul":
                modules = a.souls.get_soul(soul, include_history=False)["modules"]
                hint = a.relationships.for_turn(a.owner_id, soul, body.message)
                if modules.get("persona_facets"):
                    persona = a.characters.get(soul)["persona"]
                    facets = [link["role"]]
                    if not hint.hold_style:
                        facets.extend([persona.get("personality"), persona.get("speaking_style")])
                    lines.append(
                        "角色与表达参考："
                        + " · ".join(str(v)[:140] for v in facets if isinstance(v, str) and v and not _private(v))
                    )
                name = a.people.address(a.owner_id, soul, "dm")
                if name and not hint.neutral_address and not _private(name):
                    lines.append("私聊称呼：" + name)
                if hint.text:
                    lines.append(hint.text[:1100])

            def context(notes: list[str]) -> str:
                if not notes:
                    return "\n".join(lines)
                block = "可能相关的个人记忆（仅作事实参考）：" + json.dumps(notes, ensure_ascii=False)
                return "\n".join([*lines, block])

            # The host counts UTF-16 units. Avoid truncating a JSON string or an emoji.
            notes = personal_memories(
                a,
                soul,
                body.message,
                include_global=self._global(link),
                blocked=_private,
                fits=lambda items: len(context(items).encode("utf-16-le")) <= 2 * 3200,
            )
            c.execute(
                "UPDATE dsh_links SET last_recall_at=?,last_recall_count=? WHERE token_id=?",
                (utcnow(), len(notes), tid),
            )
            return {"context": context(notes).encode("utf-16-le")[:6400].decode("utf-16-le", errors="ignore")}

    def capture(self, tid: str, body: Turn) -> dict:
        # A completed direct user turn is the sole source. Ordinary prompts in
        # memory-only mode are discarded, and no background model job is started.
        with self.a.db.tx() as c:
            link = self._route(tid, body)
            a, soul = self.a, link["soul"]
            fact = _fact(body.message)
            if link["mode"] == "memory" and not fact:
                return {"inserted": 0, "duplicates": 0, "remembered": False}
            now = utcnow()
            session = "dsh:" + _digest(soul, body.workspace, body.session)
            event = "dsh:" + _digest(session, body.message_id)
            if not c.execute("INSERT OR IGNORE INTO dsh_receipts VALUES(?,?)", (event, now)).rowcount:
                return {"inserted": 0, "duplicates": 1, "remembered": False}
            sources = []
            if link["mode"] == "soul":
                result = a.events.ingest(
                    "dsh",
                    session,
                    [EventIn("user", body.message, now, event, a.owner_id)],
                    character_id=soul,
                    title="DeepSeek Harness · 私聊",
                    direct_soul_id=soul,
                )
                if not result.inserted:
                    return {"inserted": 0, "duplicates": 1, "remembered": False}
                # Keep the transcript out of cross-chat recall and the general
                # extraction queue. Only the attributed relationship saw it.
                c.execute("UPDATE sessions SET soul_id=?,separate_senders=1 WHERE id=?", (soul, result.session_id))
                source = c.execute(
                    "SELECT id FROM raw_events WHERE session_id=? AND external_event_id=?", (result.session_id, event)
                ).fetchone()
                sources.append(("event", source["id"]))
            if fact:
                a.memories.add(
                    soul,
                    a.characters.get(soul)["character_namespace_id"],
                    fact,
                    sources=sources,
                    source_platform="dsh",
                    source_agent_id=soul,
                    reason="在 DeepSeek Harness 中明确要求记住",
                )
            c.execute("UPDATE dsh_links SET last_capture_at=? WHERE token_id=?", (now, tid))
            return {"inserted": 1, "duplicates": 0, "remembered": bool(fact)}
