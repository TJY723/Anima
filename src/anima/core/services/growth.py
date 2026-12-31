"""Owner-only, reversible changes in how a character responds.

Compute on read instead of rewriting personality cards. Only closed-vocabulary
directions leave the service. Evidence references stay in the owner UI.
"""

from __future__ import annotations

import json
from collections import defaultdict
from typing import Any

from anima.core.db import Database
from anima.core.services.feelings import DAY, _iso

# Each observation affects the character's behaviour, never the owner's
# biography, access grants, trust, or the relationship stage.
TRAITS = {
    "warm": ("更愿意表达", "收到善意时，试着说出自己欣赏的一个细节，不急着转移话题。"),
    "focus": ("一起推敲", "一起解决问题时，先提出一个可以验证的判断，再看是否需要展开。"),
    "joy": ("一起庆祝", "听到好消息时，先分享这一刻的高兴，把下一步安排留给对方决定。"),
    "repair": ("愿意把话说开", "有不同意见时直接说出自己的理由，给对方留出纠正的空间，不翻旧账。"),
    "boundary": ("把握分寸", "给建议前先留一点余地，尊重对方自己决定的节奏。"),
}
MUTE_KEYS = frozenset("growth_" + key for key in TRAITS)
WINDOW = 90 * DAY
FRESH = 45 * DAY


def patterns(db: Database, person: str, soul: str, now: int) -> list[dict[str, Any]]:
    """One vote per day. Require a span of at least 48h, so midnight cannot create a habit."""
    pair = db.query_one(
        "SELECT rs.muted_json, COALESCE(s.affect_from_seq,0) AS cutoff, s.modules_json "
        "FROM relationship_settings rs JOIN instance_meta o ON o.key='owner_id' AND o.value=rs.person_id "
        "JOIN principals p ON p.id=rs.soul_id AND p.archived_at IS NULL "
        "LEFT JOIN soul_profiles s ON s.principal_id=p.id "
        "WHERE rs.person_id=? AND rs.soul_id=? AND rs.paused=0 AND COALESCE(s.affect_locked,0)=0 "
        "AND COALESCE(s.affect_enabled,p.kind='character')=1", (person, soul))
    if not pair or not json.loads(pair["modules_json"] or "{}").get("affect", True):
        return []
    muted = set(json.loads(pair["muted_json"]))
    # A rolling window with the latest example of each UTC day. Never read
    # conversation content into these records or count estimates and imports.
    rows = db.query(
        "SELECT m.event_id AS id,e.session_id,m.spoken_ms AS at,COALESCE(m.correction,m.kind) AS kind "
        "FROM relationship_moments m JOIN relationship_sources r "
        "ON r.event_id=m.event_id AND r.person_id=m.person_id AND r.soul_id=m.soul_id "
        "JOIN raw_events e ON e.id=m.event_id AND e.sender_principal_id=m.person_id AND e.role='user' "
        "WHERE m.person_id=? AND m.soul_id=? AND m.spoken_ms BETWEEN ? AND ? AND r.seq>? AND r.excluded=0 "
        "AND e.import_batch_id IS NULL AND e.time_estimated=0 AND (m.origin!='model' OR m.correction IS NOT NULL) "
        "AND COALESCE(m.correction,m.kind) IN (SELECT value FROM json_each(?)) "
        "ORDER BY m.spoken_ms DESC,r.seq DESC",
        (person, soul, now - WINDOW, now, pair["cutoff"], json.dumps(list(TRAITS))))
    grouped: dict[str, dict[int, Any]] = defaultdict(dict)
    for row in rows:
        grouped[row["kind"]].setdefault(row["at"] // DAY, row)
    result = []
    for key, days in grouped.items():
        matches = list(days.values())
        first, latest = matches[-1]["at"], matches[0]["at"]
        if len(matches) < 3 or latest - first < 2 * DAY or now - latest > FRESH:
            continue
        label, how = TRAITS[key]
        result.append({"key": key, "label": label, "how": how, "muted": "growth_" + key in muted,
                       "since": _iso(first), "latest": _iso(latest), "days": len(matches),
                       "sources": [{"id": r["id"], "at": _iso(r["at"]), "session_id": r["session_id"]}
                                   for r in matches[:3]]})
    return result


# Pick at most one direction, only if it fits the present exchange.
_FITS = {
    "warm": {"warm", "return", "thanks"},
    "focus": {"solve_verify", "solve_try", "solve_collaborate", "focus"},
    "joy": {"joy"},
    "repair": {"opinion", "idea"},
    "boundary": {"idea", "solve_try", "solve_collaborate", "solve_verify"},
}


def guidance(traits: list[dict[str, Any]], intent: str) -> str:
    for item in traits:
        key = item["key"]
        if not item["muted"] and intent in _FITS.get(key, ()):
            return TRAITS[key][1]
    return ""
