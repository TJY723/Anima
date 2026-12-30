"""One glance at the four places people talk in: who lives there, and when something was last read or kept."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from anima.core.db import utcnow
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


_JUST_NOW = timedelta(minutes=6)  # The AstrBot plugin looks in at least every five
_NEED = {"legacy": "升级后需要重新授权一次", "revoked": "授权已经失效，重新连接就好"}


def _app(key: str, name: str, state: str, *, soul: dict[str, Any] | None = None, read: str | None = None,
         wrote: str | None = None, seen: str | None = None, note: str = "") -> dict[str, Any]:
    last = max(filter(None, (read, wrote, seen)), default=None)
    if state == "on":
        now = datetime.fromisoformat(utcnow())
        state = "new" if not last else "now" if now - datetime.fromisoformat(last) <= _JUST_NOW else "on"
    return {"id": key, "name": name, "state": state, "soul": soul, "read_at": read, "wrote_at": wrote, "last_at": last, "note": note}


def _model(core: "Anima", *roles: Any) -> dict[str, Any]:
    """Whether a model answers, told by its last real call. Looking at a page never costs a request."""
    cfg = next((found for role in roles if (found := core.gateway.get_role(role))), None)
    if not cfg:
        return {"state": "missing", "provider": "", "model": "", "at": None, "error": ""}
    last = core.db.query_one("SELECT status,at,error FROM egress_log WHERE provider=? AND model=? ORDER BY at DESC,rowid DESC LIMIT 1",
                             (cfg["provider_name"], cfg["model"]))
    return {"state": "untried" if not last else "ok" if last["status"] == "ok" else "error", "provider": cfg["provider_name"],
            "model": cfg["model"], "at": last["at"] if last else None, "error": (last["error"] or "") if last and last["status"] != "ok" else ""}


def model_state(core: "Anima") -> dict[str, Any]:
    """The model that speaks and writes for a companion, without anything about the account behind it."""
    return _model(core, "chat", "extraction")


def board(core: "Anima", bots: "AstrBotLinks", harness: Any, *, local: bool) -> dict[str, Any]:
    """Every app and model at one glance, the ones that need a hand first. Only what is known, nothing assumed."""
    apps = []
    for key, name, links in (("qq", "QQ", [x for x in bots.list_active() if x["platform"] == "qq"]),
                             ("wechat", "微信", [x for x in bots.list_active() if x["platform"] == "wechat"]),
                             ("deepseek", "DeepSeek Harness", harness.list_active())):
        sum_up = _sum_up(links)
        state = {"live": "on", "quiet": "on", "pending": "wait", "expired": "fix", "none": "off"}[sum_up["state"]]
        seen = max((x["last_used_at"] for x in links if x["state"] == "paired" and x["last_used_at"]), default=None)
        apps.append(_app(key, name, state, soul=sum_up["soul"], read=sum_up["last_read_at"], wrote=sum_up["last_write_at"], seen=seen,
                         note={"wait": "等你在应用里填配对码", "fix": "连接码过期了，重新生成一个就好"}.get(state, "")))
    used = {r["id"]: r for r in core.db.query(
        "SELECT m.client_id AS id,t.last_used_at AS at,p.id AS soul,p.display_name AS name FROM managed_connections m"
        " JOIN app_tokens t ON t.id=m.token_id JOIN principals p ON p.id=t.principal_id WHERE t.revoked_at IS NULL")}
    for v in core.vessels.detect() if local else []:
        # AstrBot carries QQ and WeChat above, and SillyTavern only exchanges files.
        if v["id"] in ("astrbot", "sillytavern") or not v["detected"]:
            continue
        need = _NEED.get(v["connection"], "")
        state = "fix" if need else "on" if v["infused"] else "own" if v["connection"] == "custom" else "off"
        link = used.get(v["id"]) if v["infused"] else None
        apps.append(_app(v["id"], v["name"], state, soul=v["soul"] or (link and {"id": link["soul"], "name": link["name"]}), seen=link and link["at"],
                         note=need or ("你自己写的连接，Anima 不改动它" if state == "own" else "")))
    taken = {a["name"] for a in apps}
    for r in core.db.query("SELECT t.label,t.last_used_at,p.id,p.display_name AS name FROM app_tokens t JOIN principals p ON p.id=t.principal_id"
                           " WHERE t.revoked_at IS NULL AND p.archived_at IS NULL AND substr(t.token_prefix,1,4)='anm_'"
                           " AND t.id NOT IN (SELECT token_id FROM managed_connections WHERE token_id IS NOT NULL)"):
        name = r["label"].split(" · ")[0].removesuffix(" 接入令牌")
        if name not in taken:
            apps.append(_app("token:" + name, name, "on", soul={"id": r["id"], "name": r["name"]}, seen=r["last_used_at"]))
    order = ("fix", "wait", "now", "on", "new", "own", "off")
    apps.sort(key=lambda a: a["last_at"] or "", reverse=True)
    apps.sort(key=lambda a: order.index(a["state"]))
    stats = core.vectors.stats()
    return {"apps": apps, "models": {
        "talk": model_state(core),
        "search": {**_model(core, "embedding"), "done": stats["embedded_memories"] + stats["embedded_chunks"],
                   "total": stats["total_memories"] + stats["total_chunks"]}},
        "paused": core.gateway.get_policy()["paused"], "backup": core.backups.trouble()}
