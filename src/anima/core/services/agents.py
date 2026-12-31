"""Agents, plugins, and apps as first-class principals with isolated namespaces and API tokens.

Unlike characters (which have persona versions and a character_self lore namespace),
an agent/plugin/app (e.g. Claude Code, Antigravity, Cursor, AstrBot plugin) only needs:
1. Its own dedicated namespace ("<name> 对我的记忆"), isolated from characters and other tools.
2. Optional read grant on the shared global namespace ("关于我").
3. One or more revocable Bearer tokens (``anm_...``) for both local and remote server sync.
"""

from __future__ import annotations

import hashlib
import re
import secrets
from typing import Any, Literal

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.permissions import PermissionService

AgentCategory = Literal["agent", "plugin", "app"]


def normalize_slug(raw: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff._-]+", "-", raw.strip().lower()).strip("-")
    if not s:
        raise PolicyViolation("工具/Agent 标识不能为空")
    return s[:64]


def normalize_platform(raw: str) -> str:
    s = raw.strip().lower()
    if s.startswith("import:"):
        s = s[7:]
    aliases = {
        "st": "sillytavern",
        "claude_code": "claude-code",
        "claudecode": "claude-code",
        "antigravity-ide": "antigravity",
        "agy": "antigravity",
    }
    return aliases.get(s, s or "manual")[:48]


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


class AgentService:
    def __init__(self, db: Database, permissions: PermissionService, global_namespace_id: str) -> None:
        self.db = db
        self.permissions = permissions
        self.global_namespace_id = global_namespace_id

    # ------------------------------------------------------------------ agents & plugins

    def create(self, name: str, *, slug: str | None = None, platform: str = "mcp",
               category: AgentCategory = "agent", description: str = "",
               share_global: bool = False, auto_created: bool = False) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            raise PolicyViolation("名称不能为空")
        if category not in ("agent", "plugin", "app"):
            raise PolicyViolation(f"未知类型：{category}")
        clean_slug = normalize_slug(slug or clean_name)
        clean_plat = normalize_platform(platform)

        existing = self.db.query_one(
            "SELECT p.archived_at FROM agents a JOIN principals p ON a.id=p.id WHERE a.slug=?", (clean_slug,)
        )
        if existing:
            if existing["archived_at"]:
                raise PolicyViolation("该应用已停用。请先在「连接应用」中重新启用，再选择共享范围。")
            raise PolicyViolation(f"已经有叫「{clean_slug}」的伙伴或应用，换个名字试试")

        principal_kind = "app" if category == "app" else "agent"
        aid = new_id(principal_kind)
        ns_id = new_id("namespace")
        now = utcnow()
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO principals(id, kind, display_name, created_at) VALUES (?,?,?,?)",
                (aid, principal_kind, clean_name, now),
            )
            c.execute(
                "INSERT INTO namespaces(id, kind, owner_principal_id, title, created_at) VALUES (?,?,?,?,?)",
                (ns_id, "project", aid, f"{clean_name} 对我的记忆", now),
            )
            c.execute(
                "INSERT INTO agents(id, slug, platform, category, description, namespace_id,"
                " auto_created, last_seen_at, settings_json) VALUES (?,?,?,?,?,?,?,?,?)",
                (aid, clean_slug, clean_plat, category, description.strip(), ns_id,
                 int(auto_created), now, "{}"),
            )
        self.permissions.grant(aid, ns_id, read=True, propose=True, write=True)
        if share_global:
            self.permissions.grant(aid, self.global_namespace_id, read=True, propose=True, write=False)
        return self.get(aid)

    def ensure(self, slug: str, *, name: str | None = None, platform: str = "mcp",
               category: AgentCategory = "agent", description: str = "",
               share_global: bool = False) -> dict[str, Any]:
        """Idempotently register or touch an agent/plugin when it connects via MCP or REST."""
        clean_slug = normalize_slug(slug)
        row = self.db.query_one(
            "SELECT a.id FROM agents a JOIN principals p ON p.id=a.id"
            " WHERE a.slug=? AND p.archived_at IS NULL",
            (clean_slug,),
        )
        if row:
            with self.db.tx() as c:
                c.execute("UPDATE agents SET last_seen_at=? WHERE id=?", (utcnow(), row["id"]))
            return self.get(row["id"])
        display = (name or slug).strip()
        return self.create(
            display,
            slug=clean_slug,
            platform=platform,
            category=category,
            description=description,
            share_global=share_global,
            auto_created=True,
        )

    def touch(self, agent_id: str) -> None:
        with self.db.tx() as c:
            c.execute("UPDATE agents SET last_seen_at=? WHERE id=?", (utcnow(), agent_id))

    def get(self, agent_id: str) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT p.id, p.display_name AS name, p.kind AS principal_kind, p.created_at, p.archived_at,"
            " a.slug, a.platform, a.category, a.description, a.namespace_id, a.auto_created, a.last_seen_at,"
            " (SELECT COUNT(*) FROM memories m WHERE m.namespace_id=a.namespace_id AND m.deleted_at IS NULL) AS memory_count"
            " FROM agents a JOIN principals p ON p.id=a.id WHERE a.id=?",
            (agent_id,),
        )
        if not row:
            raise NotFound(agent_id)
        d = dict(row)
        d["archived"] = d.pop("archived_at") is not None
        d["share_global"] = self.permissions.can(agent_id, self.global_namespace_id, "read")
        d["can_write_global"] = self.permissions.can(agent_id, self.global_namespace_id, "write")
        d["grants"] = self.permissions.active_grants(principal_id=agent_id)
        d["tokens"] = self.list_tokens(principal_id=agent_id)
        return d

    def get_by_slug(self, slug: str) -> dict[str, Any] | None:
        clean_slug = normalize_slug(slug)
        row = self.db.query_one(
            "SELECT a.id FROM agents a JOIN principals p ON p.id=a.id WHERE a.slug=? AND p.archived_at IS NULL",
            (clean_slug,),
        )
        return self.get(row["id"]) if row else None

    def list(self, *, include_archived: bool = False) -> list[dict[str, Any]]:
        where = "" if include_archived else "WHERE p.archived_at IS NULL"
        rows = self.db.query(
            "SELECT p.id, p.display_name AS name, p.kind AS principal_kind, p.created_at, p.archived_at,"
            " a.slug, a.platform, a.category, a.description, a.namespace_id, a.auto_created, a.last_seen_at,"
            " (SELECT COUNT(*) FROM memories m WHERE m.namespace_id=a.namespace_id AND m.deleted_at IS NULL) AS memory_count,"
            " (SELECT COUNT(*) FROM app_tokens t WHERE t.principal_id=a.id AND t.revoked_at IS NULL) AS active_token_count"
            f" FROM agents a JOIN principals p ON p.id=a.id {where}"
            " ORDER BY COALESCE(a.last_seen_at, p.created_at) DESC",
        )
        out = []
        for r in rows:
            d = dict(r)
            d["archived"] = d.pop("archived_at") is not None
            d["share_global"] = self.permissions.can(d["id"], self.global_namespace_id, "read")
            d["can_write_global"] = self.permissions.can(d["id"], self.global_namespace_id, "write")
            out.append(d)
        return out

    def update(self, agent_id: str, *, name: str | None = None, description: str | None = None,
               platform: str | None = None, category: AgentCategory | None = None,
               share_global: bool | None = None, can_write_global: bool | None = None) -> dict[str, Any]:
        with self.db.tx() as c:
            cur = self.get(agent_id)
            if cur["archived"]:
                raise PolicyViolation("该应用已停用，请先重新启用。")
            if name is not None:
                clean = name.strip()
                if not clean:
                    raise PolicyViolation("名称不能为空")
                c.execute("UPDATE principals SET display_name=? WHERE id=?", (clean, agent_id))
                c.execute("UPDATE namespaces SET title=? WHERE id=?", (f"{clean} 对我的记忆", cur["namespace_id"]))
            if description is not None:
                c.execute("UPDATE agents SET description=? WHERE id=?", (description.strip(), agent_id))
            if platform is not None:
                c.execute("UPDATE agents SET platform=? WHERE id=?", (normalize_platform(platform), agent_id))
            if category is not None:
                if category not in ("agent", "plugin", "app"):
                    raise PolicyViolation(f"未知类型：{category}")
                c.execute("UPDATE agents SET category=? WHERE id=?", (category, agent_id))
            if share_global is not None or can_write_global is not None:
                want_read = cur["share_global"] if share_global is None else share_global
                want_write = cur["can_write_global"] if can_write_global is None else can_write_global
                if share_global is False:
                    want_write = False
                if want_read or want_write:
                    self.permissions.grant(agent_id, self.global_namespace_id, read=True, propose=True, write=want_write)
                else:
                    self.permissions.revoke(agent_id, self.global_namespace_id)
            return self.get(agent_id)

    def _revoke_access(self, agent_id: str) -> None:
        now = utcnow()
        with self.db.tx() as c:
            c.execute("UPDATE app_tokens SET revoked_at=? WHERE principal_id=? AND revoked_at IS NULL",
                      (now, agent_id))
            c.execute("UPDATE grants SET revoked_at=? WHERE principal_id=? AND revoked_at IS NULL",
                      (now, agent_id))

    def archive(self, agent_id: str) -> None:
        with self.db.tx() as c:
            self.get(agent_id)
            self._revoke_access(agent_id)
            c.execute("UPDATE principals SET archived_at=? WHERE id=?", (utcnow(), agent_id))

    def reactivate(self, agent_id: str) -> dict[str, Any]:
        """Only recover the same identity and its own memories, never a previous authorization."""
        with self.db.tx() as c:
            prior = self.get(agent_id)
            if not prior["archived"]:
                raise Conflict("此应用已启用，请刷新连接页面。")
            # Pre-1.0 archives can have outstanding project and collection grants.
            self._revoke_access(agent_id)
            c.execute("UPDATE principals SET archived_at=NULL WHERE id=?", (agent_id,))
            self.permissions.grant(agent_id, prior["namespace_id"], read=True, propose=True, write=True)
            return self.get(agent_id)

    # ------------------------------------------------------------------ revocable Bearer tokens (local + remote server)

    def issue_token(self, principal_id: str, *, label: str = "", purpose: Literal["app", "astrbot", "pair", "dsh_pair"] = "app") -> dict[str, Any]:
        with self.db.tx() as c:
            row = c.execute(
                "SELECT id, display_name FROM principals WHERE id=? AND archived_at IS NULL"
                " AND kind IN ('agent','app','character')", (principal_id,),
            ).fetchone()
            if not row:
                raise NotFound(principal_id)
            # The prefix participates in the hash. No general API or direct MCP
            # verifier accepts a bridge credential, even after revocation or restore.
            prefix = {"app": "anm_", "astrbot": "anb_", "pair": "abp_", "dsh_pair": "adp_"}[purpose]
            raw = prefix + secrets.token_urlsafe(24)
            tid = new_id("token")
            now = utcnow()
            prefix = raw[:10] + "…"
            c.execute(
                "INSERT INTO app_tokens(id, principal_id, token_hash, token_prefix, label, created_at)"
                " VALUES (?,?,?,?,?,?)",
                (tid, principal_id, _hash_token(raw), prefix, label.strip() or f"{row['display_name']} 接入令牌", now),
            )
        return {
            "id": tid,
            "principal_id": principal_id,
            "token": raw,  # returned ONLY once on creation
            "token_prefix": prefix,
            "label": label.strip() or f"{row['display_name']} 接入令牌",
            "created_at": now,
        }

    def list_tokens(self, *, principal_id: str | None = None) -> list[dict[str, Any]]:
        where, params = ["t.revoked_at IS NULL"], []
        if principal_id:
            where.append("t.principal_id=?")
            params.append(principal_id)
        rows = self.db.query(
            "SELECT t.id, t.principal_id, p.display_name AS principal_name, p.kind AS principal_kind,"
            " t.token_prefix, t.label, t.created_at, t.last_used_at"
            " FROM app_tokens t JOIN principals p ON p.id=t.principal_id"
            f" WHERE {' AND '.join(where)} ORDER BY t.created_at DESC",
            params,
        )
        return [dict(r) for r in rows]

    def verify_token(self, raw_token: str, *, astrbot: bool = False, dsh: bool = False) -> dict[str, Any] | None:
        token = raw_token.strip()
        prefix = "adh_" if dsh else "anb_" if astrbot else "anm_"
        if (dsh and astrbot) or not token.startswith(prefix):
            return None
        with self.db.tx() as c:
            row = c.execute(
                "SELECT t.id, t.label, t.principal_id, p.display_name, p.kind, a.slug, a.platform, a.namespace_id"
                " FROM app_tokens t JOIN principals p ON p.id=t.principal_id"
                " LEFT JOIN agents a ON a.id=p.id"
                " WHERE t.token_hash=? AND t.revoked_at IS NULL AND p.archived_at IS NULL"
                " AND p.kind IN ('agent','app','character')",
                (_hash_token(token),),
            ).fetchone()
            if not row:
                return None
            now = utcnow()
            c.execute("UPDATE app_tokens SET last_used_at=? WHERE id=?", (now, row["id"]))
            if row["slug"]:
                c.execute("UPDATE agents SET last_seen_at=? WHERE id=?", (now, row["principal_id"]))
        return dict(row)

    def revoke_token(self, token_id: str) -> None:
        row = self.db.query_one("SELECT id FROM app_tokens WHERE id=?", (token_id,))
        if not row:
            raise NotFound(token_id)
        with self.db.tx() as c:
            c.execute("UPDATE app_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL", (utcnow(), token_id))
