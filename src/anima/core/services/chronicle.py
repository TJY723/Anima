"""One line of time for a companion: saved memories, lived moments, conversations and the small world.

Nothing here is a copy. Every entry points to where it came from, and an entry whose source was
excluded, expired or deleted is gone from the line as well.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from anima.core.db import Database
from anima.core.errors import NotFound, PolicyViolation
from anima.core.services.appraisal import SIGNALS
from anima.core.services.feelings import TOPIC_LABELS
from anima.core.services.tiers import KEPT, tier_of

View = Literal["all", "key", "diary", "mood"]
# Turning points. Passing moods and everyday kindness belong to the mood view.
KEY_MOMENTS = ("plan", "kept", "letdown", "friction", "repair", "loss", "joy")
_EPOCH = 2440587.5
_EARLIEST = "2005-01-01"  # Files with a broken clock often claim 1970 or 1980.


def _ms(column: str) -> str:
    """Milliseconds since 1970. A bare calendar day stands at noon, so it stays that day in any time zone."""
    return (f"(CAST(ROUND((julianday({column})-{_EPOCH})*86400000) AS INTEGER)"
            f"+CASE WHEN length({column})=10 THEN 43200000 ELSE 0 END)")


def _iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="milliseconds")


class Chronicle:
    def __init__(self, db: Database, owner_id: str) -> None:
        self.db = db
        self.owner = owner_id

    def _subject(self, soul: str) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT p.created_at, COALESCE(c.character_namespace_id,a.namespace_id) AS ns,"
            " COALESCE(s.affect_enabled,p.kind='character') AS feels FROM principals p"
            " LEFT JOIN characters c ON c.id=p.id LEFT JOIN agents a ON a.id=p.id"
            " LEFT JOIN soul_profiles s ON s.principal_id=p.id WHERE p.id=? AND p.archived_at IS NULL", (soul,))
        if not row or not row["ns"]:
            raise NotFound("未找到这位伙伴")
        return dict(row)

    # ------------------------------------------------------------------ the day you met

    def _met(self, soul: str, created_at: str) -> dict[str, Any]:
        made = self.db.query_one(f"SELECT {_ms('?1')}", (created_at,))[0]
        first = self.db.query_one(
            f"SELECT MIN({_ms('e.occurred_at')}) AS t, e.id, e.session_id, e.platform, substr(e.content,1,140) AS text"
            " FROM sessions s JOIN raw_events e ON e.session_id=s.id LEFT JOIN relationship_sources r ON r.event_id=e.id"
            " WHERE (s.soul_id=:soul OR s.character_id=:soul) AND e.role='user' AND e.sender_principal_id=:owner"
            " AND e.time_estimated=0 AND e.occurred_at>=:floor AND COALESCE(r.excluded,0)=0",
            {"soul": soul, "owner": self.owner, "floor": _EARLIEST})
        said = dict(first) if first and first["t"] is not None else None
        return {"t": min(made, said["t"]) if said else made, "first": said}

    def met_at(self, soul: str) -> str:
        return _iso(self._met(soul, self._subject(soul)["created_at"])["t"])

    # ------------------------------------------------------------------ one page of the line

    def page(self, soul: str, *, view: View = "all", before: str = "", limit: int = 12, tz: int = 0) -> dict[str, Any]:
        subject = self._subject(soul)
        now = int(datetime.now(timezone.utc).timestamp() * 1000)
        at, key = now + 1, ""
        if before:
            stamp, _, key = before.partition("|")
            if not key or not stamp.lstrip("-").isdigit() or len(stamp) > 16:
                raise PolicyViolation("时间位置无效，请重新打开这一页")
            at = int(stamp)
        scope = {"soul": soul, "owner": self.owner, "ns": subject["ns"], "now": now, "at": at, "key": key,
                 "n": limit + 1, "tz": tz / 1440, "feels": int(bool(subject["feels"]))}
        with self.db.tx():
            first_day = self._first_day(soul, subject["created_at"], scope) if view in ("all", "key") else []
            rows = self._moments(scope, view) if subject["feels"] and view != "diary" else []
            if view in ("all", "diary"):
                rows += self._diary(scope)
            if view in ("all", "key"):
                rows += self._memories(scope, view)
                if view == "all":
                    rows += self._talks(scope) + self._scenes(scope)
                rows += [r for r in first_day if (r["t"], r["key"]) < (at, key)]
            rows.sort(key=lambda r: (r["t"], r["key"]), reverse=True)
            more, rows = len(rows) > limit, rows[:limit]
            self._trace([r for r in rows if r["type"] == "memory"])
            for row in rows:
                if row["type"] == "moment":
                    self._shift(row, scope)
        cursor = f"{rows[-1]['t']}|{rows[-1]['key']}" if more else None
        for row in rows:
            row["at"] = row.get("at") or _iso(row["t"])
            del row["t"]
        return {"items": rows, "next": cursor}

    _AFTER = " WHERE t<=:now AND (t,k)<(:at,:key) ORDER BY t DESC,k DESC LIMIT :n"

    def _memories(self, scope: dict, view: View) -> list[dict]:
        occurred, created = _ms("m.occurred_at"), _ms("m.created_at")
        # Something still ahead is shown on the day it was written down.
        rows = self.db.query(
            "SELECT * FROM (SELECT m.*, 'memory:'||m.id AS k, CASE WHEN "
            f"{occurred}<=:now THEN {occurred} ELSE {created} END AS t, {occurred}<=:now AND length(m.occurred_at)=10 AS dated"
            " FROM memories m WHERE m.namespace_id=:ns AND m.deleted_at IS NULL AND m.temporal!='expired'"
            + (" AND (m.pinned=1 OR (m.tier IS NULL AND m.kind NOT IN ('fact','note','preference','habit')) OR m.tier='milestone')"
               if view == "key" else "") + ")" + (self._AFTER if view == "all" else self._AFTER.replace(" LIMIT :n", "")), scope)
        out = []
        for m in rows:
            level = tier_of(m)
            if view == "key" and level not in KEPT:
                continue
            title, _, rest = m["content"].strip().partition("\n")
            out.append({"type": "memory", "key": m["k"], "t": m["t"], "id": m["id"], "level": level, "kind": m["kind"],
                        "title": title[:200], "text": rest.strip()[:200], "platform": m["source_platform"],
                        "guessed": m["epistemic"] in ("ai_inferred", "speculative"),
                        **({"at": m["occurred_at"]} if m["dated"] else {})})
            if len(out) == scope["n"]:
                break
        return out

    def _trace(self, rows: list[dict]) -> None:
        """Where a memory was said, and the feeling that line left."""
        for row in rows:
            source = self.db.query_one(
                "SELECT e.id AS event_id, e.session_id, COALESCE(f.correction,f.kind) AS felt, r.excluded"
                " FROM memory_sources s JOIN raw_events e ON e.id=s.source_id"
                " LEFT JOIN relationship_moments f ON f.event_id=e.id LEFT JOIN relationship_sources r ON r.event_id=e.id"
                " WHERE s.memory_id=? AND s.source_kind='event' ORDER BY f.event_id IS NULL, e.occurred_at, e.seq LIMIT 1",
                (row["id"],))
            row["origin"] = {k: source[k] for k in ("session_id", "event_id")} if source else None
            if source and source["felt"] in SIGNALS and not source["excluded"]:
                row["mood"] = SIGNALS[source["felt"]].mood

    _LIVED = (" FROM relationship_moments f JOIN relationship_sources r ON r.event_id=f.event_id"
              " JOIN raw_events e ON e.id=f.event_id WHERE f.person_id=:owner AND f.soul_id=:soul AND r.excluded=0"
              " AND COALESCE(f.correction,'')!='ignore'")
    # A line that already became a memory is told once, by that memory.
    # CROSS JOIN keeps SQLite from starting at the memories, of which there are thousands.
    _NOTED = ("EXISTS (SELECT 1 FROM memory_sources s CROSS JOIN memories b ON b.id=s.memory_id WHERE s.source_kind='event'"
              " AND s.source_id=e.id AND b.namespace_id=:ns AND b.deleted_at IS NULL AND b.temporal!='expired')")

    def _moments(self, scope: dict, view: View) -> list[dict]:
        kinds = ",".join(f"'{k}'" for k in (KEY_MOMENTS if view == "key" else SIGNALS))
        rows = self.db.query(
            "SELECT * FROM (SELECT f.event_id, COALESCE(f.correction,f.kind) AS reading, f.topic, f.spoken_ms AS t,"
            " f.origin='model' AND f.correction IS NULL AS guessed,"
            " 'moment:'||f.event_id AS k, e.session_id, e.platform, substr(e.content,1,140) AS text" + self._LIVED
            + f" AND COALESCE(f.correction,f.kind) IN ({kinds})"
            + (" AND NOT (f.origin='model' AND f.correction IS NULL)" if view == "key" else "")
            + ("" if view == "mood" else f" AND e.id!=:first AND NOT {self._NOTED}") + ")" + self._AFTER, scope)
        return [{"type": "moment", "key": r["k"], "t": r["t"], "id": r["event_id"], "kind": r["reading"],
                 "title": SIGNALS[r["reading"]].label, "topic": TOPIC_LABELS.get(r["topic"], "") if r["topic"] else "",
                 "text": r["text"], "mood": SIGNALS[r["reading"]].mood, "guessed": bool(r["guessed"]),
                 "platform": r["platform"], "origin": {"session_id": r["session_id"], "event_id": r["event_id"]}}
                for r in rows]

    def _shift(self, row: dict, scope: dict) -> None:
        """The mood just before this one, if it was felt within the same few days."""
        earlier = self.db.query_one(
            "SELECT COALESCE(f.correction,f.kind) AS reading" + self._LIVED + " AND f.spoken_ms<:t AND f.spoken_ms>:since"
            " ORDER BY f.spoken_ms DESC, r.seq DESC LIMIT 1", {**scope, "t": row["t"], "since": row["t"] - 5 * 86_400_000})
        before = SIGNALS[earlier["reading"]].mood if earlier and earlier["reading"] in SIGNALS else ""
        row["from"] = before if before != row["mood"] else ""

    def _talks(self, scope: dict) -> list[dict]:
        """A day of private conversation that left neither a moment nor a memory still happened."""
        rows = self.db.query(
            "SELECT * FROM (SELECT CAST(ROUND((MAX(r.spoken_at)-2440587.5)*86400000) AS INTEGER) AS t, COUNT(*) AS said,"
            " 'talk:'||e.session_id||':'||CAST(r.spoken_at+0.5+:tz AS INTEGER) AS k, e.session_id, e.platform,"
            " CAST(r.spoken_at+0.5+:tz AS INTEGER) AS day"
            " FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
            " LEFT JOIN relationship_moments f ON f.event_id=e.id AND COALESCE(f.correction,'')!='ignore'"
            " WHERE r.person_id=:owner AND r.soul_id=:soul AND r.excluded=0 AND e.time_estimated=0"
            " AND r.spoken_at<=:at/86400000.0+2440588.5"
            f" GROUP BY e.session_id, day HAVING NOT SUM(e.id=:first) AND NOT (:feels AND COUNT(f.event_id)) AND NOT MAX({self._NOTED}))"
            + self._AFTER, scope)
        out = []
        for r in rows:
            # The longest line says the most about what the day was about.
            line = self.db.query_one(
                "SELECT e.id, substr(e.content,1,140) AS text FROM relationship_sources r JOIN raw_events e ON e.id=r.event_id"
                " WHERE r.person_id=:owner AND r.soul_id=:soul AND r.excluded=0 AND e.session_id=:session"
                " AND CAST(r.spoken_at+0.5+:tz AS INTEGER)=:day ORDER BY length(e.content) DESC, r.seq LIMIT 1",
                {**scope, "session": r["session_id"], "day": r["day"]})
            out.append({"type": "talk", "key": r["k"], "t": r["t"], "said": r["said"], "title": "", "text": line["text"],
                        "platform": r["platform"], "origin": {"session_id": r["session_id"], "event_id": line["id"]}})
        return out

    def _scenes(self, scope: dict) -> list[dict]:
        rows = self.db.query(
            f"SELECT * FROM (SELECT s.id, COALESCE(NULLIF(s.title,''),s.topic) AS title, {_ms('s.started_at')} AS t,"
            " 'scene:'||s.id AS k, (SELECT text FROM world_memories w WHERE w.scene_id=s.id AND w.soul_id=:soul"
            " ORDER BY w.rowid LIMIT 1) AS text FROM world_scenes s JOIN world_cast c ON c.scene_id=s.id AND c.soul_id=:soul"
            " WHERE s.state!='live')" + self._AFTER, scope)
        return [{"type": "scene", "key": r["k"], "t": r["t"], "id": r["id"], "title": r["title"] or "", "text": r["text"] or "",
                 "with": [w["name"] for w in self.db.query(
                     "SELECT p.display_name AS name FROM world_cast c JOIN principals p ON p.id=c.soul_id"
                     " WHERE c.scene_id=? AND c.soul_id!=? ORDER BY c.seat", (r["id"], scope["soul"]))]} for r in rows]

    def _diary(self, scope: dict) -> list[dict]:
        """An entry closes the day or the month it tells about."""
        rows = self.db.query(
            "SELECT * FROM (SELECT j.*, 'diary:'||j.id AS k, MIN("
            f"{_ms('j.written_at')}, CAST(ROUND((julianday(j.last_day)+1-:tz-{_EPOCH})*86400000) AS INTEGER)-1000) AS t"
            " FROM soul_journal j WHERE j.soul_id=:soul AND j.removed=0)" + self._AFTER, scope)
        out = []
        for r in rows:
            source = self.db.query_one(
                "SELECT e.id AS event_id,e.session_id FROM journal_sources s JOIN raw_events e ON e.id=s.source_id"
                " WHERE s.entry_id=? ORDER BY s.cited DESC,e.occurred_at,e.rowid LIMIT 1", (r["id"],))
            out.append({"type": "diary", "key": r["k"], "t": r["t"], "at": r["last_day"], "id": r["id"], "kind": r["kind"],
                        "title": r["title"], "text": r["body"], "mood": r["mood"], "month": r["first_day"][:7],
                        "edited": bool(r["edited_at"]), "origin": dict(source) if source else None})
        return out

    def _first_day(self, soul: str, created_at: str, scope: dict) -> list[dict]:
        met = self._met(soul, created_at)
        t, first = met["t"], met["first"]
        zone = timezone(timedelta(minutes=round(scope["tz"] * 1440)))
        same = first and len({datetime.fromtimestamp(x / 1000, zone).date() for x in (t, first["t"])}) == 1
        # Its first line is told here and nowhere else.
        scope["first"] = first["id"] if same else ""
        # The key sorts below every other one, so the first day stays first even within the same millisecond.
        return [{"type": "met", "key": "0met:" + soul, "t": t, "title": "", "text": first["text"] if same else "",
                 "platform": first["platform"] if same else "",
                 "origin": {"session_id": first["session_id"], "event_id": first["id"]} if same else None}]

    # ------------------------------------------------------------------ where the same companion can be met

    def places(self, soul: str) -> list[dict[str, Any]]:
        """Real activity only: when a place last sent something, and when it last looked something up."""
        self._subject(soul)
        found: dict[str, dict[str, Any]] = {}

        def add(name: str, heard: str | None, read: str | None, *, label: str = "") -> None:
            item = found.setdefault(label or name, {"platform": name, "label": label, "heard_at": None, "read_at": None})
            item["heard_at"] = max(filter(None, (item["heard_at"], heard)), default=None)
            item["read_at"] = max(filter(None, (item["read_at"], read)), default=None)

        live = " JOIN app_tokens t ON t.id=l.token_id WHERE t.principal_id=? AND t.revoked_at IS NULL"
        for r in self.db.query("SELECT l.platform,l.last_capture_at,l.last_recall_at FROM astrbot_links l" + live
                               + " AND substr(t.token_prefix,1,4)='anb_'", (soul,)):
            add(r["platform"], r["last_capture_at"], r["last_recall_at"])
        for r in self.db.query("SELECT l.last_capture_at,l.last_recall_at FROM dsh_links l" + live
                               + " AND l.workspace_hash IS NOT NULL", (soul,)):
            add("dsh", r["last_capture_at"], r["last_recall_at"])
        for r in self.db.query("SELECT platform,last_active_at FROM soul_channels WHERE principal_id=? AND message_count>0"
                               " AND platform NOT IN ('playground','manual')", (soul,)):
            add(r["platform"], r["last_active_at"], None)
        for r in self.db.query("SELECT label,last_used_at FROM app_tokens WHERE principal_id=? AND revoked_at IS NULL"
                               " AND substr(token_prefix,1,4)='anm_'", (soul,)):
            add("mcp", None, r["last_used_at"], label=r["label"].split(" · ")[0].removesuffix(" 接入令牌"))
        return sorted(found.values(), key=lambda p: max(p["heard_at"] or "", p["read_at"] or ""), reverse=True)
