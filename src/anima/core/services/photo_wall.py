"""Metadata and read checks for the owner's saved, private pictures in the built-in chat."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from anima.core.errors import NotFound, PolicyViolation
from anima.core.services.talk import PLATFORM, session_key

if TYPE_CHECKING:
    from anima import Anima

# A drawing must still have the attributed owner line of the same turn. Pausing
# relationship learning need not hide the chat, but explicitly excluded sources stay out.
# CROSS JOIN keeps SQLite on the picture side of the lookup even for a long, mostly text-only session.
_VISIBLE = """
 FROM pictures p
 CROSS JOIN raw_events e ON e.id=p.event_id
 JOIN sessions s ON s.id=e.session_id
 JOIN raw_events u ON u.platform=:platform AND u.session_id=s.id
   AND u.external_event_id=substr(e.external_event_id,1,length(e.external_event_id)-2)||'me'
 LEFT JOIN relationship_sources r ON r.event_id=u.id
 WHERE p.soul_id=:sid AND s.soul_id=:sid AND COALESCE(s.character_id,:sid)=:sid
   AND s.platform=:platform AND s.external_session_id=:session AND s.separate_senders=0
   AND e.platform=:platform AND e.import_batch_id IS NULL AND e.time_estimated=0
   AND u.role='user' AND u.sender_principal_id=:owner AND u.import_batch_id IS NULL AND u.time_estimated=0
   AND u.external_event_id GLOB :sid||':?*:me' AND julianday(e.occurred_at) IS NOT NULL
   AND length(u.external_event_id)-length(:sid) BETWEEN 12 AND 68
   AND substr(u.external_event_id,length(:sid)+2,length(u.external_event_id)-length(:sid)-4) NOT GLOB '*[^0-9A-Za-z_-]*'
   AND (r.event_id IS NULL OR (r.excluded=0 AND r.person_id=:owner AND r.soul_id=:sid))
   AND NOT EXISTS (SELECT 1 FROM soul_channels c WHERE c.principal_id=:sid AND c.platform=:platform
                   AND c.channel_key='playground:dm' AND c.audience!='dm')
   AND ((p.made_by='owner' AND e.id=u.id) OR
        (p.made_by='soul' AND e.role='assistant' AND e.sender_principal_id=:sid AND substr(e.external_event_id,-3)=':ta'))
"""
_LOCAL = "strftime('%Y-%m',e.occurred_at,:tz||' minutes')"


def _scope(jr: Anima, sid: str) -> dict[str, Any]:
    if sid == jr.owner_id or not jr.permissions.may_use_personal_space(sid):
        raise NotFound("找不到这位伙伴的相册")
    return {"sid": sid, "owner": jr.owner_id, "platform": PLATFORM, "session": session_key(sid, "dm")}


def photos(jr: Anima, sid: str, *, month: str = "", tz: int = 0, before: int = 0, limit: int = 24) -> dict[str, Any]:
    """Group by the message's local month. Page by the stable save order rather than a shifting offset."""
    if month and (not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", month) or month.startswith("0000")):
        raise PolicyViolation("请选择有效的月份")
    if not -840 <= tz <= 840 or not 0 <= before < 2**53 or not 1 <= limit <= 60:
        raise PolicyViolation("相册页码或时区无效")
    with jr.db.tx() as c:
        params = {**_scope(jr, sid), "tz": tz}
        months = [r[0] for r in c.execute(f"SELECT DISTINCT {_LOCAL} AS month" + _VISIBLE + " ORDER BY month DESC", params) if r[0]]
        month = month or (months[0] if months else "")
        params.update(month=month, before=before, n=limit + 1)
        cursor = " AND p.rowid<:before" if before else ""
        rows = c.execute(
            "SELECT p.id,p.event_id,p.made_by,p.alt,e.occurred_at,p.rowid AS pos" + _VISIBLE
            + f" AND {_LOCAL}=:month" + cursor + " ORDER BY p.rowid DESC LIMIT :n",
            params,
        ).fetchall() if month in months else []
    items = [{k: r[k] for k in ("id", "event_id", "made_by", "alt", "occurred_at")} for r in rows[:limit]]
    more = len(rows) > limit
    return {"items": items, "months": months, "month": month, "more": more, "next": rows[limit - 1]["pos"] if more else None}


def require_photo(jr: Anima, sid: str, picture_id: str) -> None:
    """Check the live source again in the same transaction as the authorized byte read."""
    if not jr.db.query_one("SELECT 1" + _VISIBLE + " AND p.id=:picture",
                           {**_scope(jr, sid), "picture": picture_id}):
        raise NotFound("这张图片已经不在相册里了")
