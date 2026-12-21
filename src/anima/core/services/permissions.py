"""Permission service: grants of principals on namespaces / knowledge collections.

Every read path filters by ``readable_namespaces`` *before* ranking, so a
principal can never see rows from a namespace it was not granted.
"""

from __future__ import annotations

from typing import Literal

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PermissionDenied
from anima.core.ids import new_id

Action = Literal["read", "propose", "write"]
_COLUMNS = {"read": "can_read", "propose": "can_propose", "write": "can_write"}


# A grant cannot turn another character's or tool's memory into a shared project.
_PRIVATE_SPACE = (
    "SELECT n.id FROM namespaces n JOIN principals p ON p.id=n.owner_principal_id"
    " WHERE p.kind IN ('character','agent','app') AND n.kind IN ('character','character_self','project')"
)


class PermissionService:
    def __init__(self, db: Database, owner_id: str) -> None:
        self.db = db
        self.owner_id = owner_id

    def grant(self, principal_id: str, namespace_id: str, *, read: bool = True,
              propose: bool = False, write: bool = False) -> str:
        """Replace any active grant of this principal on this namespace."""
        if not self.db.query_one("SELECT 1 FROM namespaces WHERE id=?", (namespace_id,)):
            raise NotFound(namespace_id)
        if principal_id != self.owner_id and self.db.query_one(
            _PRIVATE_SPACE + " AND n.id=? AND p.id!=?", (namespace_id, principal_id)
        ):
            raise PermissionDenied("专属空间只能由所属灵魂使用。共同工作请选项目空间。")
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
            " AND revoked_at IS NULL AND can_read=1 AND target_id NOT IN (" + _PRIVATE_SPACE + " AND p.id!=?)",
            (principal_id, principal_id),
        )
        return [r["target_id"] for r in rows]

    def readable_collections(self, principal_id: str) -> list[str]:
        if principal_id == self.owner_id:
            return [r["id"] for r in self.db.query("SELECT id FROM collections")]
        rows = self.db.query(
            "SELECT DISTINCT target_id FROM grants WHERE principal_id=? AND target_kind='collection'"
            " AND revoked_at IS NULL AND can_read=1",
            (principal_id,),
        )
        return [r["target_id"] for r in rows]

    def grant_collection(self, principal_id: str, collection_id: str, *, read: bool = True,
                         write: bool = False) -> str:
        if not self.db.query_one("SELECT 1 FROM collections WHERE id=?", (collection_id,)):
            raise NotFound(collection_id)
        gid = new_id("grant")
        now = utcnow()
        with self.db.tx() as c:
            c.execute(
                "UPDATE grants SET revoked_at=? WHERE principal_id=? AND target_kind='collection'"
                " AND target_id=? AND revoked_at IS NULL",
                (now, principal_id, collection_id),
            )
            c.execute(
                "INSERT INTO grants(id, principal_id, target_kind, target_id, can_read, can_propose,"
                " can_write, created_at) VALUES (?,?,?,?,?,?,?,?)",
                (gid, principal_id, "collection", collection_id, int(read or write), int(write), int(write), now),
            )
        return gid

    def revoke_collection(self, principal_id: str, collection_id: str) -> int:
        with self.db.tx() as c:
            cur = c.execute(
                "UPDATE grants SET revoked_at=? WHERE principal_id=? AND target_kind='collection'"
                " AND target_id=? AND revoked_at IS NULL",
                (utcnow(), principal_id, collection_id),
            )
            return cur.rowcount

    def collection_grants(self, *, collection_id: str | None = None, principal_id: str | None = None) -> list[dict]:
        where, params = ["g.revoked_at IS NULL", "g.target_kind='collection'", "p.archived_at IS NULL"], []
        if collection_id:
            where.append("g.target_id=?")
            params.append(collection_id)
        if principal_id:
            where.append("g.principal_id=?")
            params.append(principal_id)
        rows = self.db.query(
            "SELECT g.principal_id, p.display_name AS principal_name, p.kind AS principal_kind,"
            " g.target_id AS collection_id, col.title AS collection_title,"
            " g.can_read, g.can_write, g.created_at"
            " FROM grants g JOIN principals p ON p.id=g.principal_id JOIN collections col ON col.id=g.target_id"
            f" WHERE {' AND '.join(where)} ORDER BY col.created_at",
            params,
        )
        return [dict(r) for r in rows]

    def primary_space(self, principal_id: str) -> str | None:
        """Personal conversation space of an active character or agent."""
        row = self.db.query_one(
            "SELECT COALESCE(c.character_namespace_id, a.namespace_id) AS ns FROM principals p"
            " LEFT JOIN characters c ON c.id=p.id LEFT JOIN agents a ON a.id=p.id"
            " WHERE p.id=? AND p.archived_at IS NULL", (principal_id,),
        )
        return row["ns"] if row else None

    def may_use_personal_space(self, principal_id: str, action: Action = "read") -> bool:
        if principal_id == self.owner_id:
            return True
        ns = self.primary_space(principal_id)
        return bool(ns and self.can(principal_id, ns, action))

    def can(self, principal_id: str, namespace_id: str, action: Action) -> bool:
        if principal_id == self.owner_id:
            return True
        column = _COLUMNS[action]
        row = self.db.query_one(
            "SELECT 1 FROM grants WHERE principal_id=? AND target_kind='namespace' AND target_id=?"
            f" AND revoked_at IS NULL AND {column}=1 AND target_id NOT IN (" + _PRIVATE_SPACE + " AND p.id!=?)",
            (principal_id, namespace_id, principal_id),
        )
        return row is not None

    def require(self, principal_id: str, namespace_id: str, action: Action) -> None:
        if not self.can(principal_id, namespace_id, action):
            raise PermissionDenied(f"{principal_id} 没有对 {namespace_id} 的 {action} 权限")

    def active_grants(self, *, principal_id: str | None = None, namespace_id: str | None = None) -> list[dict]:
        where, params = ["g.revoked_at IS NULL", "g.target_kind='namespace'"], []
        if principal_id:
            where.append("g.principal_id=?")
            params.append(principal_id)
        if namespace_id:
            where.append("g.target_id=?")
            params.append(namespace_id)
        rows = self.db.query(
            "SELECT g.principal_id, p.display_name AS principal_name, p.kind AS principal_kind,"
            " g.target_id AS namespace_id, n.title AS namespace_title, n.kind AS namespace_kind,"
            " g.can_read, g.can_propose, g.can_write, g.created_at"
            " FROM grants g JOIN principals p ON p.id=g.principal_id JOIN namespaces n ON n.id=g.target_id"
            f" WHERE {' AND '.join(where)} ORDER BY n.created_at", params)
        return [dict(r) for r in rows]
