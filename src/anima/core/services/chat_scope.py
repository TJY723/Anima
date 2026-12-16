"""Restricted memory selection for paired one-to-one chat adapters."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

from anima.core.services.memories import memory_clarity_state

if TYPE_CHECKING:
    from anima.core.instance import Anima


def personal_memories(a: Anima, soul: str, message: str, *, include_global: bool) -> list[str]:
    scopes = [a.characters.get(soul)["character_namespace_id"]]
    if include_global and a.permissions.can(soul, a.global_namespace_id, "read"):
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
    return [h["content"][:360] for h in shown]
