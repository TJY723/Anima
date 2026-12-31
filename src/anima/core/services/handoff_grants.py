"""A single, versioned QQ destination per companion, using the existing local settings store."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, PermissionDenied, PolicyViolation

DIRECTIONS = {"both": ["web_to_qq", "qq_to_web"], "recall": ["web_to_qq"], "capture": ["qq_to_web"]}
PREFIX = "continuity.handoff."


@dataclass(frozen=True)
class Grant:
    soul: str
    token: str  # Internal token ID only, never the credential.
    account: str
    permission: str
    mode: str
    revision: int

    def sends(self, source: str) -> bool:
        return source in ("webui", "qq") and self.mode in ("both", "recall" if source == "webui" else "capture")


class Grants:
    def __init__(self, db: Database, owner: str):
        self.db, self.owner = db, owner

    def _read(self, soul: str) -> dict:
        row = self.db.query_one("SELECT value_json FROM settings WHERE key=?", (PREFIX + soul,))
        if not row:
            return {"revision": 0}
        try:
            current = json.loads(row[0])
            if isinstance(current, dict) and type(current.get("revision")) is int and current["revision"] >= 0:
                return current
        except (TypeError, ValueError):
            pass
        raise PolicyViolation("续聊设置无法读取，请检查本机备份。")

    def _candidate(self, soul: str, token: str, revision: int) -> Grant | None:
        # Identity IDs and permission IDs change on re-grant. Neither a nickname nor the same QQ number
        # after a rebind can restore an old authorization.
        if not isinstance(token, str) or not token:
            return None
        rows = self.db.query(
            "SELECT l.mode,e.id AS account,g.id AS permission FROM astrbot_links l"
            " JOIN app_tokens t ON t.id=l.token_id AND t.revoked_at IS NULL AND substr(t.token_prefix,1,4)='anb_'"
            " JOIN principals p ON p.id=t.principal_id AND p.kind='character' AND p.archived_at IS NULL"
            " JOIN characters ch ON ch.id=p.id"
            " JOIN grants g ON g.principal_id=p.id AND g.target_kind='namespace' AND g.target_id=ch.character_namespace_id"
            " AND g.revoked_at IS NULL AND g.can_read=1 AND (l.mode='recall' OR g.can_write=1)"
            " JOIN external_identities e ON e.id IN (SELECT value FROM json_each(l.account_ids))"
            " JOIN principals u ON u.id=e.principal_id AND u.kind='user' AND u.archived_at IS NULL"
            " WHERE p.id=? AND l.token_id=? AND l.platform='qq' AND e.platform='qq' AND e.confirmed=1"
            " AND e.principal_id=? LIMIT 2",
            (soul, token, self.owner),
        )
        if len(rows) != 1:
            return None
        row = rows[0]
        return Grant(soul, token, row["account"], row["permission"], row["mode"], revision)

    def describe(self, soul: str, token: str) -> dict:
        current = self._read(soul)
        possible = self._candidate(soul, token, current["revision"])
        return {
            "can_handoff": bool(possible),
            "handoff": bool(possible and asdict(possible) == current),
            "handoff_revision": current["revision"],
            "handoff_directions": DIRECTIONS[possible.mode] if possible else [],
        }

    def active(self, soul: str) -> Grant | None:
        current = self._read(soul)
        target = self._candidate(soul, current.get("token", ""), current["revision"])
        return target if target and asdict(target) == current else None

    def change(self, token: str, enabled: bool, expected: int) -> str | None:
        """All links for a companion share an epoch. Two stale tabs cannot silently switch destinations."""
        with self.db.tx() as c:
            row = c.execute(
                "SELECT t.principal_id FROM app_tokens t JOIN astrbot_links l ON l.token_id=t.id"
                " WHERE t.id=? AND t.revoked_at IS NULL",
                (token,),
            ).fetchone()
            if not row:
                raise PermissionDenied("连接不可用，请重新检查授权。")
            soul = row[0]
            current = self._read(soul)
            if expected != current["revision"]:
                raise Conflict("连接设置已更新，请刷新后再试。")
            target = self._candidate(soul, token, expected + 1)
            if enabled and not target:
                raise PermissionDenied("续聊需要已配对、权限有效且只绑定一个本人账号的 QQ 连接。")
            if not enabled and current.get("token") != token:
                return None  # Turning off a different link must not affect the current one.
            if enabled and current == {**asdict(target), "revision": expected}:
                return None
            value = asdict(target) if enabled else {"revision": expected + 1}
            c.execute(
                "INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key)"
                " DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
                (PREFIX + soul, json.dumps(value), utcnow()),
            )
            return soul
