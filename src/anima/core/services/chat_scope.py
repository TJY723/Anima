"""Restricted memory selection for paired one-to-one chat adapters."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import TYPE_CHECKING

from anima.core.services.memories import memory_clarity_state

if TYPE_CHECKING:
    from anima.core.instance import Anima


def personal_memories(
    a: Anima,
    soul: str,
    message: str,
    *,
    include_global: bool,
    blocked: Callable[[str], bool],
    fits: Callable[[list[str]], bool],
) -> list[str]:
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
    notes: list[str] = []
    shown = []
    for hit in hits.values():
        # Inspect the whole record, including opt-outs after the excerpt. Only log
        # records that fit the adapter's encoded output, never search candidates.
        if blocked(hit["content"]):
            continue
        candidate = [*notes, hit["content"][:360]]
        if fits(candidate):
            notes = candidate
            shown.append(hit)
            if len(shown) == 4:
                break
    a.memories.log_recall(soul, shown)
    return notes
