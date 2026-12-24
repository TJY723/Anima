"""One glance at the four places people talk in: who lives there, and when something was last read or kept."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from anima.core.services.talk import PLATFORM, session_key

if TYPE_CHECKING:
    from anima.core.instance import Anima
    from anima.core.services.astrbot import AstrBotLinks

_RANK = ("live", "quiet", "pending", "expired")
_NOTHING = {"state": "none", "soul": None, "count": 0, "last_read_at": None, "last_write_at": None, "delivery": None}


def first_steps(core: "Anima", soul: str) -> dict[str, bool]:
    """What has been tried with a companion so far. Read from what is there, so nothing has to be ticked off."""
    row = core.db.query_one(
        "SELECT EXISTS(SELECT 1 FROM soul_manner WHERE soul_id=:s) AS voice,"
        " EXISTS(SELECT 1 FROM raw_events e JOIN sessions x ON x.id=e.session_id WHERE x.platform=:p AND x.external_session_id=:k) AS chat,"
        " EXISTS(SELECT 1 FROM soul_dates WHERE soul_id=:s) AS date,"
        " EXISTS(SELECT 1 FROM app_tokens t WHERE t.principal_id=:s AND t.revoked_at IS NULL AND (t.id IN (SELECT token_id FROM astrbot_links)"
        " OR t.id IN (SELECT token_id FROM dsh_links) OR t.id IN (SELECT token_id FROM managed_connections))) AS place",
        {"s": soul, "p": PLATFORM, "k": session_key(soul, "dm")})
    return {"model": core.gateway.is_configured("chat") or core.gateway.is_configured("extraction"), **{k: bool(row[k]) for k in ("voice", "chat", "date", "place")}}


def bring_along(core: "Anima", vessel: str, soul: str) -> int:
    """Hand what an app kept for itself to the companion moving in. The originals stay behind as history only."""
    home = core.db.query_one("SELECT character_namespace_id AS id FROM characters WHERE id=?", (soul,))
    own = core.db.query_one("SELECT namespace_id AS id FROM agents WHERE slug=?", (vessel,))
    if not home or not own:
        return 0
    with core.db.tx():
        rows = core.db.query("SELECT * FROM memories WHERE namespace_id=? AND deleted_at IS NULL AND locked=0"
                             " AND temporal<>'expired' AND realm='reality' ORDER BY created_at", (own["id"],))
        for m in rows:
            core.memories.add(core.owner_id, home["id"], m["content"], kind=m["kind"], temporal=m["temporal"],
                              epistemic=m["epistemic"], importance=m["importance"], occurred_at=m["occurred_at"],
                              valid_from=m["valid_from"], valid_to=m["valid_to"], pinned=bool(m["pinned"]),
                              reason="随伙伴一起带来")
            core.memories.update(core.owner_id, m["id"], {"temporal": "expired", "pinned": False},
                                 revision=m["revision"], reason="已交给伙伴，原版本仅保留在历史中")
    for ns in (own["id"], home["id"]):
        core.digests.refresh_for_namespace(ns, use_llm=False)
    return len(rows)


def _sum_up(links: list[dict[str, Any]]) -> dict[str, Any]:
    def state(link: dict[str, Any]) -> str:
        if link["state"] != "paired":
            return link["state"]
        if "account_ids" in link and not link["account_ids"]:
            return "expired"
        return "live" if link["last_recall_at"] or link["last_capture_at"] else "quiet"

    if not links:
        return dict(_NOTHING)
    ranked = sorted(links, key=lambda x: _RANK.index(state(x)))
    best = ranked[0]
    latest = lambda key: max((x[key] for x in links if x[key]), default=None)  # noqa: E731
    return {**_NOTHING, "state": state(best), "soul": {"id": best["soul_id"], "name": best["soul_name"]},
            "count": sum(state(x) in ("live", "quiet") for x in links),
            "last_read_at": latest("last_recall_at"), "last_write_at": latest("last_capture_at")}


def _delivery(links: list[dict[str, Any]]) -> dict[str, Any] | None:
    ready = [x for x in links if x["state"] == "paired" and x["can_deliver"]]
    if not ready:
        return None
    link = next((x for x in ready if x["deliver"]), ready[0])
    return {"token_id": link["token_id"], "soul": link["soul_name"], "on": link["deliver"], "hint": link["deliver_note"]}


def overview(core: "Anima", bots: "AstrBotLinks", harness: Any, *, local: bool) -> list[dict[str, Any]]:
    links = bots.list_active()
    out = []
    for platform in ("qq", "wechat"):
        mine = [x for x in links if x["platform"] == platform]
        out.append({"key": platform, **_sum_up(mine), "delivery": _delivery(mine)})
    out.append({"key": "deepseek", **_sum_up(harness.list_active())})
    # Antigravity reads its own settings file, which only exists on the computer Anima runs on.
    found = next((v for v in core.vessels.detect() if v["id"] == "antigravity"), None) if local else None
    used = core.db.query_one("SELECT t.last_used_at AS at FROM managed_connections m JOIN app_tokens t ON t.id=m.token_id"
                             " WHERE m.client_id='antigravity' AND t.revoked_at IS NULL") if found else None
    gemini = {"key": "gemini", **_NOTHING, "installed": bool(found and found["detected"])}
    if found and found["infused"]:
        # One key serves reading and writing here, so only the last use is known.
        gemini |= {"state": "live" if used and used["at"] else "quiet", "count": 1, "soul": found["soul"], "last_read_at": used and used["at"]}
    elif found and found["connection"] in ("legacy", "revoked"):
        gemini["state"] = "expired"
    out.append(gemini)
    return out
