"""Restricted memory selection for paired one-to-one chat adapters."""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Callable
from typing import TYPE_CHECKING

from anima.core.services.memories import memory_clarity_state

if TYPE_CHECKING:
    from anima.core.instance import Anima


_PRIVATE = re.compile(
    r"\x00|\x60{3}|~~~|-----BEGIN |(?:access[ _-]?)?(?:token|secret|passwd|authorization|cookie)\s*[:=]|"
    r"(?:^|[\s'\"=:])(?:[a-z]:[\\/]|/(?:home|Users|root)/)|\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{8,}|"
    r"\.env\b|ssh-(?:ed25519|rsa)|密码|验证码|密钥|口令|api[_ -]?key|password|bearer\s+\S+|"
    r"(?:anm_|anb_|abp_|adp_|adh_|sk-)[a-z0-9_-]{12,}|"
    r"(?:别|不要|不用|不必|请勿|禁止|不许)(?:再|给我|把这[句条段](?:话|内容)?)?"
    r"(?:记|留|保存|存下|存档|存储|记录|回忆|同步|(?:存|写|放)(?:进|入|到)(?:长期|你的)?记忆)|"
    r"(?:don't|do not|don’t) (?:remember|save|store|record|log|retain|sync|recall)|"
    r"\b(?:incognito|off the record)\b|临时对话|无痕模式",
    re.I,
)


def private_chat_text(text: str) -> bool:
    """Apply the same exclusions to whole fields before truncation or joining."""
    return bool(_PRIVATE.search(unicodedata.normalize("NFKC", text)))


def personal_memories(
    a: Anima,
    soul: str,
    message: str,
    *,
    include_global: bool,
    fits: Callable[[list[str]], bool],
    visibilities: tuple[str, ...] | None = None,
) -> list[str]:
    from anima.core.services.understanding import relevant

    scopes = [a.characters.get(soul)["character_namespace_id"]]
    if include_global and a.permissions.can(soul, a.global_namespace_id, "read"):
        scopes.append(a.global_namespace_id)
    # Even if a character is also a project member, a chat link never includes
    # project work, documents, raw chat history or mixed-scope summaries.
    results = a.memories.search(soul, message, namespaces=scopes, limit=12,
                                allowed_visibilities=visibilities, log_access=False)
    hits = {h["id"]: h for h in results if memory_clarity_state(h) != "dormant"}
    pinned = a.db.query(
        "SELECT id,content FROM memories WHERE namespace_id IN (SELECT value FROM json_each(?))"
        " AND pinned=1 AND temporal!='expired' AND deleted_at IS NULL"
        " AND (? IS NULL OR visibility IN (SELECT value FROM json_each(?))) ORDER BY updated_at DESC, id LIMIT 2",
        (json.dumps(scopes), *(json.dumps(visibilities) if visibilities else None,) * 2),
    )
    for row in pinned:
        hits.setdefault(row["id"], dict(row))
    notes: list[str] = []
    shown = []
    for hit in hits.values():
        if a.db.query_one(
            "SELECT 1 FROM memory_sources s JOIN relationship_sources r ON r.event_id=s.source_id"
            " JOIN relationship_insights i ON i.event_id=r.event_id"
            " WHERE s.memory_id=? AND s.source_kind='event' AND (r.excluded=1 OR EXISTS"
            " (SELECT 1 FROM insight_revisions WHERE event_id=r.event_id))", (hit["id"],),
        ):
            continue
        # Inspect the whole record, including opt-outs after the excerpt. Only log
        # records that fit the adapter's encoded output, never search candidates.
        if private_chat_text(hit["content"]) or not relevant(hit["content"], message):
            continue
        candidate = [*notes, hit["content"][:360]]
        if fits(candidate):
            notes = candidate
            shown.append(hit)
            if len(shown) == 4:
                break
    a.memories.log_recall(soul, shown)
    return notes
