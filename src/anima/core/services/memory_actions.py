"""All-or-nothing memory changes, available to the local owner only."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import utcnow
from anima.core.errors import Conflict, PolicyViolation
from anima.core.services.memories import MemoryService


class SelectedMemory(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=120)
    revision: int = Field(ge=1)


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    items: list[SelectedMemory] = Field(min_length=1, max_length=200)
    action: Literal["lock", "unlock", "pin", "unpin", "expire", "trash", "restore", "merge", "unmerge", "purge"]
    content: str | None = Field(default=None, max_length=100_000)
    permanent: bool = False


class MemoryActions:
    def __init__(self, service: MemoryService) -> None:
        self.service = service
        self.owner = service.permissions.owner_id
        self.db = service.db

    def _checked(self, items: list[SelectedMemory], *, trashed: bool) -> list[dict[str, Any]]:
        if len(set(item.id for item in items)) != len(items):
            raise PolicyViolation("请勿重复选择同一条记忆")
        rows = []
        for item in items:
            row = self.db.query_one("SELECT * FROM memories WHERE id=?", (item.id,))
            if not row or item.revision != row["revision"] or bool(row["deleted_at"]) != trashed:
                raise Conflict("选中的记忆已发生变化，本次没有修改。请刷新后重新选择")
            self.service.permissions.require(self.owner, row["namespace_id"], "write")
            rows.append(dict(row))
        return rows

    def apply(self, batch: Batch) -> dict[str, Any]:
        action = batch.action
        if batch.permanent != (action == "purge"):
            raise PolicyViolation("永久删除需要单独确认")
        with self.db.tx() as c:
            rows = self._checked(batch.items, trashed=action in ("restore", "purge"))
            if action == "merge":
                self._merge(rows, (batch.content or "").strip())
            elif action == "unmerge":
                if len(rows) != 1:
                    raise PolicyViolation("请逐条撤销合并")
                self._unmerge(rows[0])
            else:
                for row in rows:
                    mid = row["id"]
                    if action in ("lock", "unlock"):
                        self.service.set_locked(self.owner, mid, action == "lock")
                    elif action in ("pin", "unpin"):
                        if bool(row["pinned"]) != (action == "pin"):
                            self.service.update(self.owner, mid, {"pinned": action == "pin"}, reason="调整铭刻状态")
                    elif action == "expire":
                        if row["temporal"] != "expired":
                            self.service.update(self.owner, mid, {"temporal": "expired"}, reason="手动标记过期")
                    elif action == "trash":
                        self.service.delete(self.owner, mid)
                    elif action == "restore":
                        c.execute("UPDATE memories SET deleted_at=NULL, updated_at=? WHERE id=?", (utcnow(), mid))
                    elif action == "purge":
                        self._purge(mid)
            result = []
            for row in rows:
                updated = self.db.query_one("SELECT id, revision FROM memories WHERE id=?", (row["id"],))
                if updated:
                    result.append(dict(updated))
            return {"count": len(rows), "items": result}

    def _merge(self, rows: list[dict[str, Any]], content: str) -> None:
        if len(rows) < 2 or not content:
            raise PolicyViolation("请至少选择两条记忆并核对合并后的文字")
        if len({(r["namespace_id"], r["realm"]) for r in rows}) != 1:
            raise PolicyViolation("只能合并同一空间、同一世界的记忆")
        if any(r["epistemic"] in ("ai_inferred", "speculative") for r in rows):
            raise PolicyViolation("请先逐条确认推测是否属实，再合并记忆")
        if any(r["temporal"] == "expired" for r in rows):
            raise PolicyViolation("过期记忆需先核对时间状态，以免把历史信息带回当前对话")
        head = rows[0]
        mid = head["id"]
        visibility = min((r["visibility"] for r in rows), key=("private", "shareable", "public").index)
        self.service.update(self.owner, mid, {"content": content, "visibility": visibility}, reason="手动合并记忆")
        members = []
        with self.db.tx() as c:
            for row in rows[1:]:
                self.service.delete(self.owner, row["id"])
                added = c.execute("INSERT OR IGNORE INTO memory_sources VALUES (?, 'memory', ?)",
                                  (mid, row["id"])).rowcount
                members.append({"id": row["id"], "revision": row["revision"] + 1, "added": bool(added)})
            c.execute("INSERT OR REPLACE INTO memory_merges VALUES (?,?,?,?)",
                      (mid, head["revision"] + 1, head["current_version"], json.dumps(members)))

    def _unmerge(self, head: dict[str, Any]) -> None:
        mid = head["id"]
        data = self.db.query_one(
            "SELECT mm.members_json, v.snapshot_json FROM memory_merges mm JOIN memory_versions v"
            " ON v.memory_id=mm.memory_id AND v.version=mm.previous_version"
            " WHERE mm.memory_id=? AND mm.revision=?", (mid, head["revision"]))
        if not data:
            raise Conflict("合并后已有改动，请在版本历史和回收站中分别恢复")
        previous, others = json.loads(data["snapshot_json"]), json.loads(data["members_json"])
        self._checked([SelectedMemory(id=m["id"], revision=m["revision"]) for m in others], trashed=True)
        self.service.update(self.owner, mid, {k: previous[k] for k in ("content", "visibility")}, reason="撤销合并")
        with self.db.tx() as c:
            for member in others:
                c.execute("UPDATE memories SET deleted_at=NULL, updated_at=? WHERE id=?", (utcnow(), member["id"]))
                if member["added"]:
                    c.execute("DELETE FROM memory_sources WHERE memory_id=? AND source_kind='memory' AND source_id=?",
                              (mid, member["id"]))
            c.execute("DELETE FROM memory_merges WHERE memory_id=?", (mid,))

    def _purge(self, mid: str) -> None:
        # Raw conversations and independent copies (archives, other merged texts) have separate lifecycles.
        with self.db.tx() as c:
            c.execute("DELETE FROM embeddings WHERE target_kind='memory' AND target_id=?", (mid,))
            c.execute("DELETE FROM memory_sources WHERE memory_id=? OR (source_kind='memory' AND source_id=?)",
                      (mid, mid))
            c.execute("DELETE FROM memory_versions WHERE memory_id=?", (mid,))
            c.execute("DELETE FROM change_set_items WHERE target_id=? OR target_id IN"
                      " (SELECT id FROM memory_candidates WHERE resolved_memory_id=?)", (mid, mid))
            c.execute("DELETE FROM memory_candidates WHERE resolved_memory_id=?", (mid,))
            c.execute("UPDATE memory_candidates SET conflict_memory_id=NULL WHERE conflict_memory_id=?", (mid,))
            c.execute("UPDATE memories SET supersedes_id=NULL WHERE supersedes_id=?", (mid,))
            c.execute("DELETE FROM memory_merges WHERE EXISTS"
                      " (SELECT 1 FROM json_each(members_json) WHERE json_extract(value, '$.id')=?)", (mid,))
            c.execute("DELETE FROM memories WHERE id=? AND deleted_at IS NOT NULL", (mid,))
