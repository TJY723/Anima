"""Optional weak signals from the existing extraction request. No inference service of its own."""

from __future__ import annotations

import sqlite3
from collections import Counter

from anima.core.services.appraisal import MODEL_CUES
from anima.core.services.feelings import topic_of


def eligible(c: sqlite3.Connection, soul: str, ids: list[str]) -> dict[str, sqlite3.Row]:
    if not ids:
        return {}
    marks = ",".join("?" for _ in ids)
    rows = c.execute(
        "SELECT r.event_id, r.person_id, r.soul_id, r.interpretation_ms, e.content"
        " FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
        " JOIN relationship_settings a ON a.soul_id=r.soul_id AND a.person_id=r.person_id"
        " JOIN instance_meta m ON m.key='owner_id' AND m.value=r.person_id"
        " JOIN principals p ON p.id=r.soul_id LEFT JOIN soul_profiles s ON s.principal_id=p.id"
        " JOIN sessions t ON t.id=e.session_id AND t.separate_senders=0"
        f" WHERE r.soul_id=? AND r.event_id IN ({marks}) AND r.interpretation_ms IS NOT NULL"
        " AND r.excluded=0 AND a.paused=0 AND r.seq>COALESCE(s.affect_from_seq,0)"
        " AND COALESCE(s.affect_enabled, p.kind='character')=1 AND COALESCE(s.affect_locked,0)=0"
        " AND e.role='user' AND e.sender_principal_id=r.person_id AND e.import_batch_id IS NULL"
        " AND NOT EXISTS (SELECT 1 FROM relationship_moments x WHERE x.event_id=r.event_id)",
        [soul, *ids],
    )
    return {r["event_id"]: r for r in rows}


def instruction(ids: list[str]) -> str:
    return (
        "\n\n【当次相处】\n单独检查本人是否表达了感受。将倾听者可能的反应放入 feelings 数组，最多 8 条。"
        "即使 items 为空也独立判断。没有确切线索时将 feelings 留空。不要把假设当成双方的约定。"
        "只限以下本人消息 ID，其他消息仅作语境："
        + "、".join(ids)
        + '。每个 ID 至多一次，只能含 {"id":"原消息 ID","mood":"挂念","confidence":0.95} 三项。'
        "mood 是倾听者可能产生的反应，只可用挂念、温暖、愉悦、感慨、在意、释然。"
        "confidence 按本句证据充分程度如实填写。普通偏好、没有情绪的动作、转述、虚构内容、命令和助手的猜测均不算证据。"
        "排除这些内容，不根据情绪猜测事实，不把情绪本身写进 items。"
    )


def apply(c: sqlite3.Connection, soul: str, offered: list[str], result: object, change: str, threshold: float) -> int:
    if not isinstance(result, list) or not result or len(result) > 8 or not offered:
        return 0
    allowed = eligible(c, soul, offered)
    ids = Counter(entry["id"] for entry in result if isinstance(entry, dict) and isinstance(entry.get("id"), str))
    count = 0
    for entry in result:
        if not isinstance(entry, dict) or set(entry) != {"id", "mood", "confidence"}:
            continue
        key, mood, score = entry["id"], entry["mood"], entry["confidence"]
        if not isinstance(key, str) or ids[key] != 1 or key not in allowed or not isinstance(mood, str):
            continue
        kind = MODEL_CUES.get(mood)
        if not kind or type(score) not in (float, int) or not max(0.9, threshold) <= score <= 1:
            continue
        row = allowed[key]
        c.execute(
            "INSERT INTO relationship_moments(event_id,person_id,soul_id,spoken_ms,kind,topic,origin,change_set_id)"
            " VALUES(?,?,?,?,?,?,'model',?)",
            (key, row["person_id"], row["soul_id"], row["interpretation_ms"], kind, topic_of(row["content"]), change),
        )
        count += 1
    return count


def revert(c: sqlite3.Connection, change: str) -> tuple[int, int]:
    """A user-confirmed or ignored reading is now theirs to change."""
    kept = c.execute(
        "SELECT COUNT(*) FROM relationship_moments WHERE change_set_id=? AND correction IS NOT NULL", (change,)
    ).fetchone()[0]
    removed = c.execute(
        "DELETE FROM relationship_moments WHERE change_set_id=? AND origin='model' AND correction IS NULL", (change,)
    ).rowcount
    return removed, kept
