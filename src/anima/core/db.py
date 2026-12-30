"""SQLite access: one connection, serialized by a lock, WAL mode.

The core API is synchronous and thread-safe. Async hosts (FastAPI, AstrBot)
call it via ``asyncio.to_thread`` (ADR-0007). No aiosqlite dependency.
"""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from importlib import resources
from pathlib import Path
from typing import Callable, Iterator

from anima.core.errors import PolicyViolation


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _migrations() -> list[tuple[int, str]]:
    found = []
    for entry in resources.files("anima.core.schema").iterdir():
        name = entry.name
        if name.endswith(".sql") and name[:4].isdigit():
            found.append((int(name[:4]), entry.read_text(encoding="utf-8")))
    return sorted(found)


class Database:
    def __init__(self, path: Path, *, before_upgrade: Callable[[Database], None] | None = None) -> None:
        self.path = Path(path)
        self._conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        try:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            self._migrate(before_upgrade)
        except BaseException:
            self._conn.close()
            raise

    def _migrate(self, before_upgrade: Callable[[Database], None] | None) -> None:
        with self._lock:
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)"
            )
            applied = [r[0] for r in self._conn.execute("SELECT version FROM schema_migrations ORDER BY version")]
            migrations = _migrations()
            if applied != [v for v, _ in migrations[:len(applied)]]:
                raise PolicyViolation("数据库来自更新版本或迁移记录不完整。请使用匹配的版本或从备份恢复")
            pending = migrations[len(applied):]
            if not pending:
                return
            if applied and before_upgrade and self._conn.execute(
                    "SELECT 1 FROM instance_meta WHERE key='owner_id'").fetchone():
                before_upgrade(self)
            # Apply all outstanding steps together. Older installations must remain
            # usable even when a later step fails (including a full disk).
            with self.tx() as conn:
                for version, sql in pending:
                    for statement in _split_sql(sql):
                        conn.execute(statement)
                    conn.execute(
                        "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)", (version, utcnow())
                    )

    @contextmanager
    def serialized(self) -> Iterator[None]:
        """Keep a short in-memory update in commit order without extending the SQLite transaction."""
        with self._lock:
            yield

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """Serialize writes. Inner service calls participate in the caller's atomic batch."""
        with self._lock:
            nested = self._conn.in_transaction
            self._conn.execute("SAVEPOINT service_call" if nested else "BEGIN IMMEDIATE")
            try:
                yield self._conn
                self._conn.execute("RELEASE service_call" if nested else "COMMIT")
            except BaseException:
                if nested and self._conn.in_transaction:
                    self._conn.execute("ROLLBACK TO service_call")
                    self._conn.execute("RELEASE service_call")
                elif self._conn.in_transaction:
                    self._conn.execute("ROLLBACK")
                raise

    def query(self, sql: str, params: tuple | list = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn.execute(sql, params).fetchall()

    def query_one(self, sql: str, params: tuple | list = ()) -> sqlite3.Row | None:
        with self._lock:
            return self._conn.execute(sql, params).fetchone()

    def backup_to(self, target: Path) -> None:
        """Consistent online snapshot (used by archive export)."""
        with self._lock:
            dst = sqlite3.connect(target)
            try:
                self._conn.backup(dst)
            finally:
                dst.close()

    def close(self) -> None:
        with self._lock:
            self._conn.close()


def _split_sql(sql: str) -> list[str]:
    """Split a migration script into statements, keeping trigger bodies intact."""
    statements, buf, depth = [], [], 0
    for line in sql.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("--"):
            continue
        buf.append(line)
        upper = stripped.upper()
        if upper.startswith("CREATE TRIGGER"):
            depth += 1
        if depth and upper.startswith("END;"):
            depth -= 1
            statements.append("\n".join(buf))
            buf = []
            continue
        if not depth and stripped.endswith(";"):
            statements.append("\n".join(buf))
            buf = []
    if buf:
        statements.append("\n".join(buf))
    return statements
