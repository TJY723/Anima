"""A bounded incremental view of the owner's memory list."""

from __future__ import annotations

import sqlite3

from anima.core.db import Database
from anima.core.errors import PolicyViolation
from anima.core.services.tiers import tier_of


def _state(conn: sqlite3.Connection) -> dict[str, int]:
    version, epoch, cursor = conn.execute(
        "SELECT (SELECT value FROM instance_meta WHERE key='memories_version'),"
        " (SELECT value FROM instance_meta WHERE key='memory_feed_epoch'),"
        " (SELECT seq FROM sqlite_sequence WHERE name='memory_feed')"
    ).fetchone()
    return {"version": int(version), "epoch": int(epoch), "cursor": cursor or 0}


def state(db: Database) -> dict[str, int]:
    with db.tx() as conn:
        return _state(conn)


def page(db: Database, *, after: int, until: int | None, limit: int) -> dict:
    """Fix a high watermark so active writers can never hold a reader in a pagination loop."""
    with db.tx() as conn:
        latest = _state(conn)
        ceiling = latest["cursor"] if until is None else until
        if not 0 <= after <= ceiling <= latest["cursor"]:
            raise PolicyViolation("同步位置已过期，请刷新页面后重试")
        rows = conn.execute(
            "SELECT f.seq AS position, m.*, n.title AS namespace_title, n.kind AS namespace_kind,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memory_feed f JOIN memories m ON m.id=f.memory_id"
            " JOIN namespaces n ON n.id=m.namespace_id LEFT JOIN principals p ON p.id=n.owner_principal_id"
            " WHERE f.seq>? AND f.seq<=? ORDER BY f.seq LIMIT ?",
            (after, ceiling, limit + 1),
        )
        items, removed = [], []
        remaining, position, more = 1_500_000, after, False
        for index, row in enumerate(rows):
            if index == limit or remaining <= 0:
                more = True
                break
            position = row["position"]
            if row["deleted_at"] is not None:
                removed.append(row["id"])
                continue
            item = dict(row)
            del item["position"]
            item["level"] = tier_of(item)
            remaining -= len(item["content"])
            items.append(item)
        return {"items": items, "removed": removed, "epoch": latest["epoch"], "more": more,
                "cursor": position if more else ceiling, "until": ceiling}
