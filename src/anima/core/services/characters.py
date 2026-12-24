"""Character service: platform-independent character identity and versioned persona."""

from __future__ import annotations

import json
import re
from typing import Any

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.chat_scope import private_chat_text
from anima.core.services.permissions import PermissionService

# Persona fields map onto Character Card V2/V3 `data.*` so cards round-trip;
# `speaking_style` and `background` are Anima fields folded into the card on export.
PERSONA_FIELDS = (
    "name", "description", "personality", "scenario", "first_mes", "mes_example",
    "creator_notes", "system_prompt", "post_history_instructions", "alternate_greetings",
    "tags", "creator", "character_version", "speaking_style", "background",
)
# What a private chat hears about the companion, and how many characters each part may take.
ABOUT = (("description", "你是谁", 3000), ("background", "你的背景", 1200), ("scenario", "你们所在的场景", 800))


class CharacterService:
    def __init__(self, db: Database, permissions: PermissionService, global_namespace_id: str) -> None:
        self.db = db
        self.permissions = permissions
        self.global_namespace_id = global_namespace_id

    def create(self, name: str, *, persona: dict[str, Any] | None = None,
               share_global: bool = False, card_extensions: dict[str, Any] | None = None,
               author: str = "user") -> str:
        now = utcnow()
        cid = new_id("character")
        ns_char, ns_self = new_id("namespace"), new_id("namespace")
        fields = {k: v for k, v in (persona or {}).items() if k in PERSONA_FIELDS}
        fields["name"] = name
        with self.db.tx() as c:
            c.execute("INSERT INTO principals(id, kind, display_name, created_at) VALUES (?,?,?,?)",
                      (cid, "character", name, now))
            c.execute("INSERT INTO namespaces(id, kind, owner_principal_id, title, created_at) VALUES (?,?,?,?,?)",
                      (ns_char, "character", cid, f"{name} · 专属记忆", now))
            c.execute("INSERT INTO namespaces(id, kind, owner_principal_id, title, created_at) VALUES (?,?,?,?,?)",
                      (ns_self, "character_self", cid, f"{name} · 自我记忆", now))
            c.execute(
                "INSERT INTO characters(id, character_namespace_id, self_namespace_id, card_extensions_json)"
                " VALUES (?,?,?,?)",
                (cid, ns_char, ns_self, json.dumps(card_extensions or {}, ensure_ascii=False)),
            )
            c.execute(
                "INSERT INTO persona_versions(id, character_id, version, fields_json, author, reason, created_at)"
                " VALUES (?,?,?,?,?,?,?)",
                (new_id("persona_version"), cid, 1, json.dumps(fields, ensure_ascii=False), author, "初始人格", now),
            )
        self.permissions.grant(cid, ns_char, write=True)
        self.permissions.grant(cid, ns_self, write=True)
        if share_global:
            self.permissions.grant(cid, self.global_namespace_id, read=True)
        return cid

    def get(self, character_id: str) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT p.display_name, p.archived_at, c.* FROM characters c JOIN principals p ON p.id=c.id"
            " WHERE c.id=?",
            (character_id,),
        )
        if not row:
            raise NotFound(character_id)
        pv = self.db.query_one(
            "SELECT * FROM persona_versions WHERE character_id=? AND version=?",
            (character_id, row["current_persona_version"]),
        )
        return {
            "id": character_id,
            "name": row["display_name"],
            "archived": row["archived_at"] is not None,
            "character_namespace_id": row["character_namespace_id"],
            "self_namespace_id": row["self_namespace_id"],
            "persona_version": row["current_persona_version"],
            "persona": json.loads(pv["fields_json"]),
            "locked_fields": json.loads(pv["locked_fields_json"]),
            "card_extensions": json.loads(row["card_extensions_json"]),
        }

    def about(self, character_id: str) -> str:
        """Who this companion is, for the model that speaks for them. Lines that look like secrets stay out."""
        row = self.db.query_one(
            "SELECT p.display_name,v.fields_json,s.modules_json FROM characters c JOIN principals p ON p.id=c.id"
            " JOIN persona_versions v ON v.character_id=c.id AND v.version=c.current_persona_version"
            " LEFT JOIN soul_profiles s ON s.principal_id=c.id WHERE c.id=?", (character_id,))
        if not row or not json.loads(row["modules_json"] or "{}").get("persona_facets", True):
            return ""
        fields, parts = json.loads(row["fields_json"]), []
        for key, label, room in ABOUT:
            text = fields.get(key)
            if not isinstance(text, str):
                continue
            text = re.sub(r"\{\{char\}\}", lambda _: row["display_name"], text, flags=re.I)
            text = re.sub(r"\{\{user\}\}", "对方", text, flags=re.I)
            text = "\n".join(line for line in text.splitlines() if not private_chat_text(line)).strip()
            if text:
                parts.append(f"## {label}\n{text[:room]}")
        return "\n\n".join(parts)

    def list(self) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT id FROM principals WHERE kind='character' AND archived_at IS NULL ORDER BY created_at"
        )
        return [self.get(r["id"]) for r in rows]

    def persona_history(self, character_id: str) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT version, author, reason, created_at FROM persona_versions WHERE character_id=? ORDER BY version",
            (character_id,),
        )
        return [dict(r) for r in rows]

    def update_persona(self, character_id: str, changes: dict[str, Any], *, author: str = "user",
                       reason: str = "", replace: bool = False) -> int:
        """Create a new persona version. Automated authors may not touch locked fields.

        ``replace=True`` makes ``changes`` the complete field set (used by rollback).
        """
        current = self.get(character_id)
        locked = set(current["locked_fields"])
        if author != "user":
            touched = {k for k in locked if changes.get(k) != current["persona"].get(k)} if replace \
                else locked & set(changes)
            if touched:
                raise PolicyViolation(f"字段已被用户锁定，自动流程不可修改：{sorted(touched)}")
        fields = {} if replace else dict(current["persona"])
        fields.update({k: v for k, v in changes.items() if k in PERSONA_FIELDS})
        fields.setdefault("name", current["name"])
        version = current["persona_version"] + 1
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO persona_versions(id, character_id, version, fields_json, locked_fields_json,"
                " author, reason, created_at) VALUES (?,?,?,?,?,?,?,?)",
                (new_id("persona_version"), character_id, version, json.dumps(fields, ensure_ascii=False),
                 json.dumps(sorted(locked)), author, reason, utcnow()),
            )
            c.execute("UPDATE characters SET current_persona_version=? WHERE id=?", (version, character_id))
            if "name" in changes:
                c.execute("UPDATE principals SET display_name=? WHERE id=?", (fields["name"], character_id))
        return version

    def lock_fields(self, character_id: str, field_names: list[str]) -> None:
        current = self.get(character_id)
        self.set_locked_fields(character_id, sorted(set(current["locked_fields"]) | set(field_names)))

    def set_locked_fields(self, character_id: str, field_names: list[str]) -> None:
        """Replace the set of fields automated processes may not change (user-only operation)."""
        current = self.get(character_id)
        unknown = set(field_names) - set(PERSONA_FIELDS)
        if unknown:
            raise PolicyViolation(f"未知的人格字段：{sorted(unknown)}")
        locked = sorted(set(field_names))
        with self.db.tx() as c:
            c.execute(
                "UPDATE persona_versions SET locked_fields_json=? WHERE character_id=? AND version=?",
                (json.dumps(locked), character_id, current["persona_version"]),
            )

    def persona_version(self, character_id: str, version: int) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT version, fields_json, locked_fields_json, author, reason, created_at FROM persona_versions"
            " WHERE character_id=? AND version=?", (character_id, version))
        if not row:
            raise NotFound(f"{character_id} v{version}")
        return {**{k: row[k] for k in ("version", "author", "reason", "created_at")},
                "fields": json.loads(row["fields_json"]), "locked_fields": json.loads(row["locked_fields_json"])}

    def rollback_persona(self, character_id: str, to_version: int) -> int:
        row = self.db.query_one(
            "SELECT fields_json FROM persona_versions WHERE character_id=? AND version=?",
            (character_id, to_version),
        )
        if not row:
            raise NotFound(f"{character_id} v{to_version}")
        return self.update_persona(character_id, json.loads(row["fields_json"]), reason=f"回滚到 v{to_version}",
                                   replace=True)
