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
    from anima.core.services.remembering import Asked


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


_SELF = re.compile(r"(?<![自「“‘])我(?!们)")


def whose(text: str, agent: str | None = None) -> str:
    """The owner's own 「我」, handed to a companion, would read as the companion speaking about themself."""
    return text + "（「我」是用户本人）" if not agent and "用户" not in text and _SELF.search(text) else text


def personal_memories(
    a: Anima,
    soul: str,
    message: str,
    *,
    include_global: bool,
    fits: Callable[[list[str]], bool],
    visibilities: tuple[str, ...] | None = None,
    asked: Asked | None = None,
) -> list[str]:
    """``asked`` is set when the message asks about the past. Then a nearly faded memory may answer if no other does."""
    from anima.core.services.corrections import pending
    from anima.core.services.understanding import relevant

    scopes = [a.characters.get(soul)["character_namespace_id"]]
    if include_global and a.permissions.can(soul, a.global_namespace_id, "read"):
        scopes.append(a.global_namespace_id)
    # Even if a character is also a project member, a chat link never includes
    # project work, documents, raw chat history or mixed-scope summaries.
    results = a.memories.search(soul, message, namespaces=scopes, limit=12,
                                allowed_visibilities=visibilities, log_access=False, cued=True)
    if asked and asked.units and not any(asked.answers(h) for h in results):
        seen = {h["id"] for h in results}
        results += [h for h in a.memories.wider(soul, scopes, asked.touches, limit=6, more=0, allowed_visibilities=visibilities)
                    if h["id"] not in seen]
    hits = {h["id"]: h for h in results if h.get("cue") or memory_clarity_state(h) != "dormant"}
    faded = [h | {"clarity_state": "dormant"} for h in results if h["id"] not in hits and asked and asked.touches(h["content"])]
    pinned = a.db.query(
        "SELECT id,content,source_agent_id,epistemic,occurred_at FROM memories WHERE namespace_id IN (SELECT value FROM json_each(?))"
        " AND pinned=1 AND temporal!='expired' AND deleted_at IS NULL"
        " AND (? IS NULL OR visibility IN (SELECT value FROM json_each(?))) ORDER BY updated_at DESC, id LIMIT 2",
        (json.dumps(scopes), *(json.dumps(visibilities) if visibilities else None,) * 2),
    )
    for row in pinned:
        hits.setdefault(row["id"], dict(row))
    most = max(1, a.gateway.get_policy()["recall_count"] - 1)  # The apps have less room than the built-in chat.
    notes: list[str] = []
    shown = []
    disputed = pending(a.db, soul)
    for hit in [*hits.values(), *faded]:
        if hit["id"] in disputed:
            continue
        if hit.get("clarity_state") and asked.found:
            break
        if a.db.query_one(
            "SELECT 1 FROM memory_sources s JOIN relationship_sources r ON r.event_id=s.source_id"
            " JOIN relationship_insights i ON i.event_id=r.event_id"
            " WHERE s.memory_id=? AND s.source_kind='event' AND (r.excluded=1 OR EXISTS"
            " (SELECT 1 FROM insight_revisions WHERE event_id=r.event_id))", (hit["id"],),
        ):
            continue
        # Inspect the whole record, including opt-outs after the excerpt. Only log
        # records that fit the adapter's encoded output, never search candidates.
        if private_chat_text(hit["content"]) or not (hit.get("cue") or relevant(hit["content"], message)):
            continue
        behind = asked.note(hit) if asked else ""
        candidate = [*notes, whose(hit["content"][:360], hit.get("source_agent_id")) + behind]
        if fits(candidate):
            notes = candidate
            shown.append(hit)
            if len(shown) == most:
                break
    a.memories.log_recall(soul, shown)
    return notes
