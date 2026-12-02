"""Permission service: grants of principals on namespaces / knowledge collections.

Every read path filters by ``readable_namespaces`` *before* ranking, so a
principal can never see rows from a namespace it was not granted.
"""

from __future__ import annotations

from typing import Literal

from jiurecall.core.db import Database, utcnow
from jiurecall.core.errors import NotFound, PermissionDenied
from jiurecall.core.ids import new_id

Action = Literal["read", "propose", "write"]
_COLUMNS = {"read": "can_read", "propose": "can_propose", "write": "can_write"}


class PermissionService:
    def __init__(self, db: Database, owner_id: str) -> None:
        self.db = db
        self.owner_id = owner_id

    def grant(self, principal_id: str, namespace_id: str, *, read: bool = True,
              propose: bool = False, write: bool = False) -> str:
        """Replace any active grant of this principal on this namespace."""
        if not self.db.query_one("SELECT 1 FROM namespaces WHERE id=?", (namespace_id,)):
            raise NotFound(namespace_id)
        gid = new_id("grant")
        now = utcnow()
        with self.db.tx() as c:
            c.execute(
                "UPDATE grants SET revoked_at=? WHERE principal_id=? AND target_kind='namespace'"
                " AND target_id=? AND revoked_at IS NULL",
                (now, principal_id, namespace_id),
            )
            c.execute(
                "INSERT INTO grants(id, principal_id, target_kind, target_id, can_read, can_propose,"
                " can_write, created_at) VALUES (?,?,?,?,?,?,?,?)",
                (gid, principal_id, "namespace", namespace_id, int(read or propose or write),
                 int(propose or write), int(write), now),
            )
        return gid

    def revoke(self, principal_id: str, namespace_id: str) -> int:
        with self.db.tx() as c:
            cur = c.execute(
                "UPDATE grants SET revoked_at=? WHERE principal_id=? AND target_kind='namespace'"
                " AND target_id=? AND revoked_at IS NULL",
                (utcnow(), principal_id, namespace_id),
            )
            return cur.rowcount

    def readable_namespaces(self, principal_id: str) -> list[str]:
        if principal_id == self.owner_id:
            return [r["id"] for r in self.db.query("SELECT id FROM namespaces")]
        rows = self.db.query(
            "SELECT DISTINCT target_id FROM grants WHERE principal_id=? AND target_kind='namespace'"
            " AND revoked_at IS NULL AND can_read=1",
            (principal_id,),
        )
        return [r["target_id"] for r in rows]

    def can(self, principal_id: str, namespace_id: str, action: Action) -> bool:
        if principal_id == self.owner_id:
            return True
        column = _COLUMNS[action]
        row = self.db.query_one(
            "SELECT 1 FROM grants WHERE principal_id=? AND target_kind='namespace' AND target_id=?"
            f" AND revoked_at IS NULL AND {column}=1",
            (principal_id, namespace_id),
        )
        return row is not None

    def require(self, principal_id: str, namespace_id: str, action: Action) -> None:
        if not self.can(principal_id, namespace_id, action):
            raise PermissionDenied(f"{principal_id} 没有对 {namespace_id} 的 {action} 权限")
