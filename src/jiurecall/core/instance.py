"""The JiuRecall instance: the single entry object every host (standalone, server, AstrBot) creates.

No web framework imports here and no module-level mutable state (ADR-0007), so the
same core runs inside AstrBot's process, under uvicorn, or in tests, and survives
plugin hot reloads.
"""

from __future__ import annotations

from pathlib import Path

from jiurecall.core.db import Database, utcnow
from jiurecall.core.ids import new_id
from jiurecall.core.lock import DirectoryLock
from jiurecall.core.services.characters import CharacterService
from jiurecall.core.services.events import EventService
from jiurecall.core.services.imports import ImportService
from jiurecall.core.services.memories import MemoryService
from jiurecall.core.services.permissions import PermissionService


class JiuRecall:
    def __init__(self, data_dir: Path, db: Database, lock: DirectoryLock) -> None:
        self.data_dir = data_dir
        self.db = db
        self._lock = lock
        self.instance_id, self.owner_id, self.global_namespace_id = self._bootstrap()
        self.permissions = PermissionService(db, self.owner_id)
        self.characters = CharacterService(db, self.permissions, self.global_namespace_id)
        self.memories = MemoryService(db, self.permissions)
        self.events = EventService(db)
        self.imports = ImportService(db, self.events, self.characters, self.owner_id)

    @classmethod
    def open(cls, data_dir: str | Path) -> "JiuRecall":
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        lock = DirectoryLock(data_dir)
        lock.acquire()
        try:
            db = Database(data_dir / "jiurecall.db")
        except Exception:
            lock.release()
            raise
        return cls(data_dir, db, lock)

    def close(self) -> None:
        try:
            self.db.close()
        finally:
            self._lock.release()

    def __enter__(self) -> "JiuRecall":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def stats(self) -> dict[str, int]:
        q = lambda sql: self.db.query_one(sql)[0]  # noqa: E731
        return {
            "characters": q("SELECT COUNT(*) FROM principals WHERE kind='character' AND archived_at IS NULL"),
            "memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL"),
            "pinned_memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL AND pinned=1"),
            "sessions": q("SELECT COUNT(*) FROM sessions"),
            "events": q("SELECT COUNT(*) FROM raw_events"),
            "import_batches": q("SELECT COUNT(*) FROM import_batches WHERE reverted_at IS NULL"),
        }

    def _bootstrap(self) -> tuple[str, str, str]:
        meta = {r["key"]: r["value"] for r in self.db.query("SELECT key, value FROM instance_meta")}
        if "owner_id" in meta:
            return meta["instance_id"], meta["owner_id"], meta["global_namespace_id"]
        now = utcnow()
        instance_id, owner_id, global_ns = new_id("app"), new_id("user"), new_id("namespace")
        with self.db.tx() as c:
            c.execute("INSERT INTO principals(id, kind, display_name, created_at) VALUES (?,?,?,?)",
                      (owner_id, "user", "我", now))
            c.execute("INSERT INTO namespaces(id, kind, owner_principal_id, title, created_at) VALUES (?,?,?,?,?)",
                      (global_ns, "global", owner_id, "公用记忆", now))
            for key, value in (("instance_id", instance_id), ("owner_id", owner_id),
                               ("global_namespace_id", global_ns), ("created_at", now)):
                c.execute("INSERT INTO instance_meta(key, value) VALUES (?,?)", (key, value))
        return instance_id, owner_id, global_ns
