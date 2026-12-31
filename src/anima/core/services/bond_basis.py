"""Eligible sources for a companion's observation about its owner, both at creation and on later reads."""

from __future__ import annotations

import sqlite3

from anima.core.db import Database
from anima.core.services.permissions import PermissionService

EVENTS = (
    "SELECT e.id,e.content,e.session_id FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
    " JOIN instance_meta o ON o.key='owner_id' AND o.value=r.person_id"
    " WHERE r.soul_id=? AND r.excluded=0 AND e.sender_principal_id=r.person_id AND e.role='user'"
    " AND e.import_batch_id IS NULL AND e.time_estimated=0"
)
MEMORIES = (
    "SELECT m.id,m.content,m.current_version,m.updated_at FROM memories m"
    " JOIN characters c ON c.character_namespace_id=m.namespace_id WHERE c.id=?"
    " AND m.deleted_at IS NULL AND m.realm='reality' AND m.temporal IN ('timeless','ongoing','completed')"
    " AND m.epistemic IN ('user_stated','user_confirmed')"
    " AND NOT EXISTS (SELECT 1 FROM memory_sources x LEFT JOIN relationship_sources r ON r.event_id=x.source_id"
    " WHERE x.memory_id=m.id AND x.source_kind='event' AND (r.excluded=1 OR r.event_id IS NULL OR r.soul_id!=c.id"
    " OR r.person_id!=(SELECT value FROM instance_meta WHERE key='owner_id')))"
)


def source(db: Database, soul: str, ref: str) -> sqlite3.Row | None:
    return db.query_one(EVENTS + " AND e.id=?", (soul, ref)) or db.query_one(MEMORIES + " AND m.id=?", (soul, ref))


def still_valid(db: Database, soul: str, written: str) -> bool:
    """An owner-only package may include the sentence without transferring any original conversations."""
    ref = db.query_one("SELECT source_id FROM bond_sources WHERE soul_id=?", (soul,))
    if not ref:
        return True
    owner = db.query_one("SELECT value FROM instance_meta WHERE key='owner_id'")[0]
    if not PermissionService(db, owner).may_use_personal_space(soul):
        return False
    row = source(db, soul, ref[0])
    if not row:
        return False
    if "session_id" in row.keys() or row["current_version"] == 1 or row["updated_at"] < written:
        return True
    # Revisions have millisecond timestamps. Be conservative on exact ties, but
    # a pin or a spelling-independent metadata change does not withdraw a fact.
    return not db.query_one(
        "SELECT 1 FROM memory_versions v JOIN memory_versions prev"
        " ON prev.memory_id=v.memory_id AND prev.version=v.version-1 WHERE v.memory_id=? AND v.created_at>=?"
        " AND json_extract(v.snapshot_json,'$.content','$.realm','$.epistemic','$.temporal')"
        " !=json_extract(prev.snapshot_json,'$.content','$.realm','$.epistemic','$.temporal') LIMIT 1",
        (ref[0], written),
    )
