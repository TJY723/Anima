"""Memory service: structured memories with three-axis status (ADR-0005), versions and search."""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Callable
from typing import Any, Iterable

from anima.core import textsearch
from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.permissions import PermissionService
from anima.core.services.tiers import TIERS, kept, settle, tier_of

EPISTEMIC = ("user_confirmed", "user_stated", "ai_inferred", "speculative")
TEMPORAL = ("timeless", "planned", "ongoing", "completed", "expired")
_MUTABLE = ("content", "kind", "realm", "epistemic", "temporal", "valid_from", "valid_to", "occurred_at",
            "importance", "stability", "activation", "pinned", "visibility",
            "emotion_tag", "emotion_intensity", "source_channel", "tier", "cues")

VIVID_THRESHOLD = 0.65
DORMANT_THRESHOLD = 0.25


def memory_clarity_state(mem: dict[str, Any]) -> str:
    """Map real persistence & activation fields to the 4 clear forgetting states."""
    if mem.get("pinned"):
        return "pinned"
    act = float(mem.get("activation", 1.0))
    if act >= VIVID_THRESHOLD:
        return "vivid"
    if act >= DORMANT_THRESHOLD:
        return "fading"
    return "dormant"


ALWAYS = "*"  # The one cue that needs no word: this memory is in mind in every conversation.
ALWAYS_MOST = 3
_BETWEEN = re.compile(r"[、,，;；\n]+")


def cue_words(text: str) -> list[str]:
    return list(dict.fromkeys(w.strip() for w in _BETWEEN.split(text) if w.strip()))


def cue_in(cues: str, message: str) -> str:
    """The longest cue that is really said. Latin words count as whole words only, so "ai" is not in "said"."""
    said = unicodedata.normalize("NFKC", message).casefold()
    for word in sorted(cues.split("\n"), key=len, reverse=True):
        low = unicodedata.normalize("NFKC", word).casefold()
        if not low or low == ALWAYS:
            continue
        if re.search(r"(?<![a-z0-9])" + re.escape(low) + r"(?![a-z0-9])", said) if low.isascii() else low in said:
            return word
    return ALWAYS if ALWAYS in cues.split("\n") else ""


def _valid_realm(realm: str) -> bool:
    return realm in ("reality", "character_self") or (realm.startswith("fiction:") and len(realm) > 8)


def _validate_changes(values: dict[str, Any]) -> dict[str, Any]:
    if not values or set(values).difference(_MUTABLE):
        raise PolicyViolation("请选择可修改的记忆字段")
    cleaned = dict(values)
    for key, value in values.items():
        if key in ("importance", "stability", "activation", "emotion_intensity"):
            if type(value) not in (float, int) or not 0 <= value <= 1:
                raise PolicyViolation(f"{key} 应为 0 到 1 之间的数字")
        elif key == "pinned":
            if type(value) is not bool:
                raise PolicyViolation("铭刻开关应为布尔值")
            cleaned[key] = int(value)
        elif key == "tier":
            if value is not None and value not in TIERS:
                raise PolicyViolation("未知的记忆级别")
        elif key in ("valid_from", "valid_to", "occurred_at") and value is None:
            continue
        elif key == "cues" and isinstance(value, str) and "\0" not in value:
            words = cue_words(value)
            if len(words) > 12 or any(len(w) > 24 for w in words):
                raise PolicyViolation("触发词最多 12 个，每个最多 24 个字")
            cleaned[key] = "\n".join(words)
        elif not isinstance(value, str) or "\0" in value:
            raise PolicyViolation(f"{key} 应为有效文本")
        else:
            cleaned[key] = value.strip()
            if not cleaned[key] and key not in ("emotion_tag", "source_channel"):
                raise PolicyViolation("记忆内容和状态不能为空")
            if key == "visibility" and value not in ("private", "shareable", "public"):
                raise PolicyViolation("未知的记忆可见范围")
            if len(value) > (100_000 if key == "content" else 256):
                raise PolicyViolation(f"{key} 内容过长，请分段保存")
    return cleaned


class MemoryService:
    def __init__(self, db: Database, permissions: PermissionService) -> None:
        self.db = db
        self.permissions = permissions

    # ---------- write ----------

    def _check_policy(self, namespace_id: str, realm: str, epistemic: str, temporal: str, pinned: bool) -> None:
        if not _valid_realm(realm):
            raise PolicyViolation(f"未知 realm：{realm}")
        if epistemic not in EPISTEMIC or temporal not in TEMPORAL:
            raise PolicyViolation(f"未知状态：{epistemic}/{temporal}")
        ns = self.db.query_one("SELECT kind FROM namespaces WHERE id=?", (namespace_id,))
        if not ns:
            raise NotFound(namespace_id)
        if ns["kind"] == "global" and realm != "reality":
            raise PolicyViolation("公用记忆只接受现实事实（realm=reality）；虚构或角色设定不能写入公用空间")
        if ns["kind"] == "character_self" and realm == "reality":
            raise PolicyViolation("角色自我空间保存角色设定内的内容，不接受现实用户事实")
        if pinned and epistemic in ("ai_inferred", "speculative"):
            raise PolicyViolation("AI 推断或猜测在用户确认前不能铭刻")

    def add(self, actor_id: str, namespace_id: str, content: str, *, kind: str = "fact",
            realm: str = "reality", epistemic: str = "user_stated", temporal: str = "timeless",
            importance: float = 0.5, stability: float = 0.5, activation: float = 1.0, pinned: bool = False,
            visibility: str = "private", occurred_at: str | None = None,
            valid_from: str | None = None, valid_to: str | None = None,
            sources: Iterable[tuple[str, str]] = (), supersedes_id: str | None = None,
            reason: str = "", change_set_id: str | None = None,
            source_platform: str = "", source_agent_id: str | None = None,
            emotion_tag: str = "", emotion_intensity: float = 0.0,
            source_channel: str = "", tier: str | None = None, cues: str = "") -> str:
        self.permissions.require(actor_id, namespace_id, "write")
        clean = _validate_changes(dict(content=content, kind=kind, realm=realm, epistemic=epistemic,
                                       temporal=temporal, importance=importance, pinned=pinned,
                                       visibility=visibility, stability=stability, occurred_at=occurred_at,
                                       valid_from=valid_from, valid_to=valid_to, cues=cues))
        if tier:
            clean.update(settle(_validate_changes({"tier": tier})))
            pinned = bool(clean["pinned"])
        self._check_policy(namespace_id, realm, epistemic, temporal, pinned)
        content, kind = clean["content"], clean["kind"]
        mid, now = new_id("memory"), utcnow()
        act_val = max(0.05, min(1.0, float(activation)))
        emo_int = max(0.0, min(1.0, float(emotion_intensity)))
        row = dict(id=mid, namespace_id=namespace_id, kind=kind, content=content, realm=realm,
                   epistemic=epistemic, temporal=temporal, valid_from=valid_from, valid_to=valid_to,
                   occurred_at=occurred_at, importance=importance, stability=stability, activation=act_val,
                   pinned=int(pinned), locked=0, visibility=visibility, supersedes_id=supersedes_id,
                   current_version=1, created_at=now, updated_at=now,
                   source_platform=source_platform.strip(), source_agent_id=source_agent_id,
                   emotion_tag=emotion_tag.strip()[:24], emotion_intensity=emo_int,
                   source_channel=source_channel.strip()[:96])
        if clean["cues"]:
            row["cues"] = clean["cues"]
        if clean.get("tier"):
            row["tier"] = clean["tier"]
        if kept({"tier": None, **row}):
            row["activation"] = 1.0
        with self.db.tx() as c:
            if supersedes_id:
                old = self._get_raw(supersedes_id)
                if old["namespace_id"] != namespace_id or old["realm"] != realm:
                    raise PolicyViolation("只能替代同一空间和世界中的记忆")
                self.update(actor_id, supersedes_id, {"temporal": "expired"},
                            automated=actor_id != self.permissions.owner_id,
                            reason="已由新记忆替代", change_set_id=change_set_id)
            cols = ",".join(row)
            c.execute(f"INSERT INTO memories({cols}) VALUES ({','.join('?' * len(row))})", tuple(row.values()))
            c.execute(
                "INSERT INTO memory_versions(id, memory_id, version, snapshot_json, author_kind, author_id,"
                " change_set_id, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (new_id("memory_version"), mid, 1, json.dumps(row, ensure_ascii=False), "principal", actor_id,
                 change_set_id, reason, now),
            )
            for source_kind, source_id in sources:
                c.execute("INSERT OR IGNORE INTO memory_sources VALUES (?,?,?)", (mid, source_kind, source_id))
        return mid

    def update(self, actor_id: str, memory_id: str, changes: dict[str, Any], *, reason: str = "",
               automated: bool = False, change_set_id: str | None = None,
               revision: int | None = None) -> int:
        changes = settle(_validate_changes(changes))
        with self.db.tx() as c:
            current = self._editable(actor_id, memory_id, revision)
            if automated and current["locked"]:
                raise PolicyViolation("该记忆已被用户锁定，自动整理不可修改")
            merged = {**current, **changes}
            self._check_policy(merged["namespace_id"], merged["realm"], merged["epistemic"], merged["temporal"],
                               bool(merged["pinned"]))
            if kept(merged) and merged["activation"] < 1.0:
                merged["activation"] = changes["activation"] = 1.0
            version, now = current["current_version"] + 1, utcnow()
            self._retire_corrections(memory_id, cancel_notes=any(
                key in changes and changes[key] != current[key] for key in ("content", "temporal", "realm", "epistemic")))
            merged.update(current_version=version, updated_at=now, revision=current.get("revision", 1) + 1)
            sets = list(changes)
            c.execute(
                f"UPDATE memories SET {', '.join(f'{k}=?' for k in sets)}, current_version=?, updated_at=? WHERE id=?",
                (*[merged[k] for k in sets], version, now, memory_id),
            )
            c.execute(
                "INSERT INTO memory_versions(id, memory_id, version, snapshot_json, author_kind, author_id,"
                " change_set_id, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (new_id("memory_version"), memory_id, version, json.dumps(merged, ensure_ascii=False),
                 "automation" if automated else "principal", actor_id, change_set_id, reason, now),
            )
        return version

    def _editable(self, actor_id: str, memory_id: str, revision: int | None) -> dict[str, Any]:
        current = self._get_raw(memory_id)
        self.permissions.require(actor_id, current["namespace_id"], "write")
        if revision is not None and revision != current.get("revision"):
            raise Conflict("这条记忆已在别处改动，请重新打开后核对")
        return current

    def set_locked(self, actor_id: str, memory_id: str, locked: bool, *, revision: int | None = None) -> None:
        with self.db.tx() as c:
            current = self._editable(actor_id, memory_id, revision)
            if bool(current["locked"]) != locked:
                self._retire_corrections(memory_id)
                c.execute("UPDATE memories SET locked=?, updated_at=? WHERE id=?", (int(locked), utcnow(), memory_id))

    def _retire_corrections(self, memory_id: str, *, cancel_notes: bool = False) -> None:
        from anima.core.services.corrections import KIND

        with self.db.tx() as c:
            c.execute("UPDATE memory_candidates SET status='reverted',resolved_at=?"
                      " WHERE conflict_memory_id=? AND status='pending' AND change_set_id IN"
                      " (SELECT id FROM change_sets WHERE kind=?)", (utcnow(), memory_id, KIND))
            if cancel_notes:
                c.execute("UPDATE care_notes SET state='dismissed' WHERE state='waiting' AND topic IN ('plans','worries')"
                          " AND source_id IN (SELECT source_id FROM memory_sources WHERE memory_id=? AND source_kind='event')"
                          " AND soul_id IN (SELECT ch.id FROM characters ch JOIN memories m"
                          " ON ch.character_namespace_id=m.namespace_id WHERE m.id=?)", (memory_id, memory_id))

    def delete(self, actor_id: str, memory_id: str) -> None:
        """Soft delete (recycle bin). Hard purge is a separate, explicit operation."""
        with self.db.tx() as c:
            self._editable(actor_id, memory_id, None)
            self._retire_corrections(memory_id, cancel_notes=True)
            c.execute("UPDATE memories SET deleted_at=?, updated_at=? WHERE id=?", (utcnow(), utcnow(), memory_id))

    # ---------- read ----------

    def _get_raw(self, memory_id: str) -> dict[str, Any]:
        row = self.db.query_one("SELECT * FROM memories WHERE id=? AND deleted_at IS NULL", (memory_id,))
        if not row:
            raise NotFound(memory_id)
        return dict(row)

    def get(self, reader_id: str, memory_id: str) -> dict[str, Any]:
        row = self._get_raw(memory_id)
        self.permissions.require(reader_id, row["namespace_id"], "read")
        row["sources"] = [dict(r) for r in self.db.query(
            "SELECT source_kind, source_id FROM memory_sources WHERE memory_id=?", (memory_id,))]
        row["level"] = tier_of(row)
        self._log_access(reader_id, "read", memory_id)
        return row

    def history(self, reader_id: str, memory_id: str) -> list[dict[str, Any]]:
        row = self.db.query_one("SELECT namespace_id FROM memories WHERE id=?", (memory_id,))
        if not row:
            raise NotFound(memory_id)
        self.permissions.require(reader_id, row["namespace_id"], "read")
        return [dict(r) for r in self.db.query(
            "SELECT version, author_kind, author_id, reason, created_at, snapshot_json FROM memory_versions"
            " WHERE memory_id=? ORDER BY version", (memory_id,))]

    def list(self, reader_id: str, namespace_id: str, *, limit: int = 200, offset: int = 0) -> list[dict[str, Any]]:
        self.permissions.require(reader_id, namespace_id, "read")
        return [dict(r) for r in self.db.query(
            "SELECT * FROM memories WHERE namespace_id=? AND deleted_at IS NULL ORDER BY created_at DESC"
            " LIMIT ? OFFSET ?", (namespace_id, limit, offset))]

    def search(self, reader_id: str, query: str, *, limit: int = 10,
               namespaces: list[str] | None = None, realms: list[str] | None = None,
               include_expired: bool = False,
               allowed_visibilities: tuple[str, ...] | None = None,
               log_access: bool = True, cued: bool = False) -> list[dict[str, Any]]:
        """Lexical baseline search restricted to the reader's readable namespaces & audience visibility.

        ``cued`` is for conversations: memories whose own cue words are said come first, whatever their text.

        Permission and audience visibility filtering happen in SQL before any ranking.
        """
        readable = set(self.permissions.readable_namespaces(reader_id))
        scope = [n for n in (readable if namespaces is None else namespaces) if n in readable]
        if not scope:
            return []
        marks = ",".join("?" * len(scope))
        where = [f"m.namespace_id IN ({marks})", "m.deleted_at IS NULL"]
        params: list[Any] = list(scope)
        if not include_expired:
            where.append("m.temporal != 'expired'")
        if realms:
            where.append(f"m.realm IN ({','.join('?' * len(realms))})")
            params.extend(realms)
        if allowed_visibilities:
            where.append(f"m.visibility IN ({','.join('?' * len(allowed_visibilities))})")
            params.extend(allowed_visibilities)

        candidates: dict[str, dict[str, Any]] = {}
        # In a short personal question, incidental overlap with “我的” or “记得”
        # can both bury the answer and expose unrelated notes. Use the same
        # access-filtered candidate query for the named subject alone.
        subject = textsearch.personal_subject(query)
        expr = None if subject else textsearch.trigram_match_expr(query)
        if expr:
            for r in self.db.query(
                "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
                " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
                " FROM memories_fts f JOIN memories m ON m.rowid=f.rowid"
                " JOIN namespaces n ON n.id=m.namespace_id LEFT JOIN principals p ON p.id=n.owner_principal_id"
                f" WHERE memories_fts MATCH ? AND {' AND '.join(where)} ORDER BY f.rank LIMIT 120",
                [expr, *params],
            ):
                candidates[r["id"]] = dict(r)
        groups = [(subject.word,)] if subject else textsearch.short_matches(query, candidates, max_terms=8)
        for words in groups:
            condition = " AND ".join("instr(lower(m.content),?)>0" if word.isascii() else
                                     "instr(m.content,?)>0" for word in words)
            for r in self.db.query(
                "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
                " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
                " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
                f" LEFT JOIN principals p ON p.id=n.owner_principal_id WHERE {condition} AND {' AND '.join(where)}"
                " ORDER BY m.rowid DESC LIMIT 80",
                [*words, *params],
            ):
                candidates.setdefault(r["id"], dict(r))

        called = self._called(query, " AND ".join(where), params, candidates) if cued and query.strip() else {}
        hits = []
        for row in candidates.values():
            if row["id"] in called:
                row["cue"] = called[row["id"]]
                lexical = 1.0
            elif subject:
                lexical = 1.0 if subject.pattern.search(row["content"]) else 0.0
            else:
                lexical = textsearch.overlap_score(query, row["content"])
            if lexical <= 0:
                continue
            score = (1.5 if row["cue"] == ALWAYS else 2.0) + row["importance"] if row.get("cue") else lexical * (0.6 + 0.4 * row["importance"]) * (0.5 + 0.5 * min(row["activation"], 1.0))
            row["score"] = round(score, 4)
            row["level"] = tier_of(row)
            row["explanation"] = {
                "namespace": row["namespace_title"],
                "namespace_kind": row["namespace_kind"],
                "lexical_overlap": round(lexical, 3),
                "importance": row["importance"],
                "activation": row["activation"],
                "status": f"{row['realm']} / {row['epistemic']} / {row['temporal']}",
            }
            hits.append(row)
        hits.sort(key=lambda h: (h["score"], h["updated_at"], h["id"]), reverse=True)
        hits = hits[:limit]
        if log_access:
            self.log_recall(reader_id, hits)
        return hits

    def wider(self, reader_id: str, namespaces: list[str], fits: Callable[[str], bool], *, limit: int, more: int,
              allowed_visibilities: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
        """For a question the usual search has no answer to: whatever ``fits``, else the ``more`` weightiest memories.

        Words seldom repeat exactly: 学什么乐器 is answered by 在学大提琴. Whoever reads both can tell.
        """
        scope = [n for n in self.permissions.readable_namespaces(reader_id) if n in set(namespaces)]
        rows = [dict(r) for r in self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title, n.owner_principal_id AS namespace_owner_id,"
            " p.kind AS owner_kind, p.display_name AS owner_name FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            " WHERE m.namespace_id IN (SELECT value FROM json_each(?)) AND m.deleted_at IS NULL AND m.temporal!='expired'"
            " AND (? IS NULL OR m.visibility IN (SELECT value FROM json_each(?)))"
            " ORDER BY m.pinned DESC, (m.importance * 0.55 + m.activation * 0.45) DESC, m.updated_at DESC, m.id LIMIT 2000",
            (json.dumps(scope), *(json.dumps(allowed_visibilities) if allowed_visibilities else None,) * 2))]
        found = [r for r in rows if fits(r["content"])][:limit]
        for row in (chosen := found or rows[:more]):
            row["score"] = round(float(row["importance"]) * 0.3, 4)
            row["level"] = tier_of(row)
            row["explanation"] = {"namespace": row["namespace_title"], "namespace_kind": row["namespace_kind"], "lexical_overlap": 0.0,
                                  "importance": row["importance"], "activation": row["activation"],
                                  "status": f"{row['realm']} / {row['epistemic']} / {row['temporal']}"}
        return chosen

    def _called(self, message: str, where: str, params: list[Any], candidates: dict[str, dict[str, Any]]) -> dict[str, str]:
        """Memories that the owner tied to words, under the same access conditions as every other candidate."""
        found: dict[str, str] = {}
        always = 0
        for r in self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE m.cues<>'' AND {where} ORDER BY m.importance DESC, m.updated_at DESC, m.id", params,
        ):
            word = cue_in(r["cues"], message)
            if word == ALWAYS:
                always += 1
            if word and (word != ALWAYS or always <= ALWAYS_MOST):
                candidates.setdefault(r["id"], dict(r))
                found[r["id"]] = word
        return found

    def log_recall(self, reader_id: str, hits: list[dict[str, Any]]) -> None:
        """Record only results actually exposed to the reader, never intermediate candidates."""
        if hits:
            with self.db.tx() as c:
                now = utcnow()
                c.executemany(
                    "INSERT INTO access_log(id, principal_id, action, target_kind, target_id, at) VALUES (?,?,?,?,?,?)",
                    [(new_id("access"), reader_id, "recall", "memory", h["id"], now) for h in hits],
                )

    def _log_access(self, principal_id: str, action: str, memory_id: str) -> None:
        with self.db.tx() as c:
            c.execute("INSERT INTO access_log(id, principal_id, action, target_kind, target_id, at) VALUES (?,?,?,?,?,?)",
                      (new_id("access"), principal_id, action, "memory", memory_id, utcnow()))
