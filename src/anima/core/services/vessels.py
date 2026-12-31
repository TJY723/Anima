"""Vessel discovery, one-click safe MCP infusion, and Soul Capsule generation.

A *Vessel* is any AI surface where Anima can inhabit:
- Local MCP-capable Agents & IDEs (Codex, Claude Code, Cursor, Antigravity)
- Local chat hosts (AstrBot via ``mcp_server.json``)
- Roleplay / story hosts (SillyTavern)
- Web AIs (ChatGPT, Claude Web, Gemini Web) via a paste-ready *Soul Capsule*

Safety rules:
- Detection checks file/directory presence and looks for an Anima entry in client
  configurations. It never returns the contents of unrelated settings.
- Existing files are backed up before editing the Anima entry in JSON or TOML.
"""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.services.agents import AgentCategory, AgentService
from anima.core.services.client_config import (
    edit_client,
    edit_guide,
    entry_hash,
    guide_is,
    guide_text,
    has_guide,
    read_client,
)
from anima.core.services.digest import DigestService
from anima.core.services.permissions import PermissionService


def _find_astrbot_mcp(home: Path) -> tuple[bool, Path | None]:
    candidates = [
        home / "astrbot" / "data" / "mcp_server.json",
        home / ".astrbot" / "data" / "mcp_server.json",
    ]
    if sys.platform == "win32":
        for drive in ("D:\\", "C:\\"):
            root = Path(drive)
            if not root.exists():
                continue
            try:
                for entry in root.iterdir():
                    if entry.is_dir() and entry.name.lower().startswith("astrbot"):
                        for sub in (entry / "AstrBot" / "data" / "mcp_server.json", entry / "data" / "mcp_server.json"):
                            candidates.append(sub)
            except OSError:
                pass
    for p in candidates:
        if p.is_file() or p.parent.is_dir():
            return True, p
    return False, None


def _find_sillytavern(home: Path) -> tuple[bool, Path | None]:
    candidates = [home / "SillyTavern"]
    if sys.platform == "win32":
        for drive in ("D:\\", "C:\\"):
            root = Path(drive)
            if not root.exists():
                continue
            try:
                for entry in root.iterdir():
                    if entry.is_dir() and entry.name.lower().startswith("sillytavern"):
                        candidates.append(entry)
            except OSError:
                pass
    for p in candidates:
        if p.is_dir():
            return True, p
    return False, None


class VesselService:
    def __init__(
        self,
        db: Database,
        agents: AgentService,
        digests: DigestService,
        permissions: PermissionService,
        owner_id: str,
        global_namespace_id: str,
        *,
        home_dir: Path | None = None,
        scan_drives: bool = True,
    ) -> None:
        self.db = db
        self.agents = agents
        self.digests = digests
        self.permissions = permissions
        self.owner_id = owner_id
        self.global_namespace_id = global_namespace_id
        self._home = home_dir or Path.home()
        self._scan_drives = scan_drives and os.environ.get("ANIMA_SCAN_DRIVES") != "0"
        self._config_lock = threading.Lock()
        configured = os.environ.get("CODEX_HOME") if home_dir is None else None
        self._codex = Path(configured) if configured else self._home / ".codex"

    # ------------------------------------------------------------------ detection

    def _specs(self) -> list[dict[str, Any]]:
        home = self._home
        claude_cfg = home / ".claude.json"
        claude_found = claude_cfg.is_file() or (home / ".claude").is_dir()

        cursor_cfg = home / ".cursor" / "mcp.json"
        cursor_found = cursor_cfg.is_file() or (home / ".cursor").is_dir()

        # Antigravity moved its settings to ~/.gemini/config. Older versions still read the folder of the app itself.
        agy_dir = home / ".gemini" / "antigravity"
        agy_new = home / ".gemini" / "config"
        agy_cfg = (agy_new if agy_new.is_dir() else agy_dir) / "mcp_config.json"
        agy_found = agy_cfg.is_file() or agy_dir.is_dir()

        astr_found, astr_cfg = _find_astrbot_mcp(home) if self._scan_drives else (False, None)
        if not astr_found:
            fallback_astr = home / "astrbot" / "data" / "mcp_server.json"
            if fallback_astr.is_file() or fallback_astr.parent.is_dir():
                astr_found, astr_cfg = True, fallback_astr

        st_found, st_dir = _find_sillytavern(home) if self._scan_drives else (False, None)

        cherry_dir = home / ".cherrystudio"
        cherry_found = cherry_dir.is_dir()

        codex_cfg = self._codex / "config.toml"
        codex_found = self._codex.is_dir()
        return [
            {
                "id": "codex", "name": "Codex", "platform": "codex", "category": "agent",
                "kind_label": "编程助手", "description": "在新会话里延续工作偏好和项目约定。",
                "detected": codex_found, "config_path": str(codex_cfg) if codex_found else "",
                "can_infuse": codex_found,
                "transport": "http_mcp",
            },
            {
                "id": "claude-code",
                "name": "Claude Code",
                "platform": "claude-code",
                "category": "agent",
                "kind_label": "代码容器",
                "description": "让 Claude Code 在编码时记住你的架构习惯与偏好。",
                "detected": claude_found,
                "config_path": str(claude_cfg) if claude_found else "",
                "can_infuse": claude_found,
                "transport": "http_mcp",
            },
            {
                "id": "antigravity",
                "name": "Antigravity",
                "platform": "antigravity",
                "category": "agent",
                "kind_label": "智能体容器",
                "description": "让 Antigravity 跨项目延续你的长期背景与上下文。",
                "detected": agy_found,
                "config_path": str(agy_cfg) if agy_found else "",
                "can_infuse": agy_found,
                "transport": "http_mcp",
            },
            {
                "id": "cursor",
                "name": "Cursor",
                "platform": "cursor",
                "category": "agent",
                "kind_label": "代码容器",
                "description": "通过 MCP 将你的开发偏好与知识库注入 Cursor。",
                "detected": cursor_found,
                "config_path": str(cursor_cfg) if cursor_found else "",
                "can_infuse": cursor_found,
                "transport": "http_mcp",
            },
            {
                "id": "astrbot",
                "name": "AstrBot",
                "platform": "astrbot",
                "category": "plugin",
                "kind_label": "聊天容器",
                "description": "向 AstrBot 注入 Anima MCP，让聊天机器人实时读写统一记忆。",
                "detected": astr_found,
                "config_path": str(astr_cfg) if astr_cfg else "",
                "can_infuse": bool(astr_cfg),
                "transport": "http_mcp",
            },
            {
                "id": "cherry-studio",
                "name": "Cherry Studio",
                "platform": "cherry-studio",
                "category": "app",
                "kind_label": "桌面工作台",
                "description": "国内常用全能桌面 AI 客户端，支持直接填写 Anima HTTP MCP 地址接入。",
                "detected": cherry_found,
                "config_path": str(cherry_dir) if cherry_found else "",
                "can_infuse": False,
                "transport": "http_mcp",
            },
            {
                "id": "sillytavern",
                "name": "SillyTavern",
                "platform": "sillytavern",
                "category": "app",
                "kind_label": "故事容器",
                "description": "支持导入酒馆聊天记录与角色卡/世界书格式迁移。",
                "detected": st_found,
                "config_path": str(st_dir) if st_dir else "",
                "can_infuse": False,
                "transport": "import_export",
            },
        ]

    def _guide_path(self, vid: str) -> Path | None:
        """The instruction file each client reads in every project. Cursor keeps its own inside the app."""
        if vid == "codex":
            override = self._codex / "AGENTS.override.md"
            return override if override.is_file() else self._codex / "AGENTS.md"
        return {
            "claude-code": self._home / ".claude" / "CLAUDE.md",
            "antigravity": self._home / ".gemini" / "GEMINI.md",
        }.get(vid)

    def _connection(self, vid: str, entry: dict | None) -> str:
        if entry is None:
            return "missing"
        row = self.db.query_one(
            "SELECT m.entry_hash,m.token_id,t.revoked_at FROM managed_connections m"
            " LEFT JOIN app_tokens t ON t.id=m.token_id WHERE m.client_id=?", (vid,),
        )
        if row and entry_hash(entry) == row["entry_hash"]:
            local = urlsplit(entry.get("url", entry.get("serverUrl", ""))).hostname in ("127.0.0.1", "localhost", "::1")
            return "revoked" if row["revoked_at"] or (local and not row["token_id"]) else "ready"

        # Only upgrade the exact local entry generated by 0.1.1. A custom config,
        # including other headers or a remote URL, is never a migration target.
        extras = {"claude-code": {"type": "http"}, "astrbot": {"active": True}}.get(vid, {})
        raw = entry.get("url", "")
        if not isinstance(raw, str) or entry != {"url": raw, **extras}:
            return "custom"
        try:
            url = urlsplit(raw)
            if (url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost", "::1")
                    and not url.username and not url.password and url.port and not url.fragment
                    and url.path == "/mcp" and url.query == f"agent={vid}&platform={vid}"):
                return "legacy"
        except ValueError:
            pass
        return "custom"

    def _read_managed(self, vid: str, path: Path) -> bytes | None:
        entry, snapshot = read_client(path, codex=vid == "codex")
        if self._connection(vid, entry) == "custom":
            raise PolicyViolation("检测到自定义 anima 配置，已保留原文件。请在客户端手动管理这条连接。")
        return snapshot

    def detect(self) -> list[dict[str, Any]]:
        existing_agents = {a["slug"]: a for a in self.agents.list(include_archived=True)}
        out = []
        for spec in self._specs():
            vid = spec["id"]
            ag = existing_agents.get(vid)
            archived = bool(ag and ag["archived"])
            state = "missing"
            if spec["can_infuse"]:
                try:
                    entry, _ = read_client(Path(spec["config_path"]), codex=vid == "codex")
                    state = self._connection(vid, entry)
                except PolicyViolation:
                    state = "custom"
            guide = self._guide_path(vid)
            who = self.db.query_one(
                "SELECT p.id,p.display_name AS name FROM managed_connections m JOIN app_tokens t ON t.id=m.token_id"
                " JOIN principals p ON p.id=t.principal_id AND p.kind='character'"
                " WHERE m.client_id=? AND t.revoked_at IS NULL", (vid,),
            )
            if who and state == "ready":
                archived = False  # The connection belongs to a companion, not to the app's own identity.
            out.append({
                **spec, "guide_path": str(guide or ""), "guided": bool(guide and has_guide(guide)),
                "soul": dict(who) if who else None,
                "infused": state == "ready" and not archived, "connection": state,
                "guide_old": bool(state == "ready" and guide and has_guide(guide)
                                  and not guide_is(guide, guide_text(who["name"] if who else ""))),
                "archived": archived,
                "agent_id": ag["id"] if ag else None,
                "memory_count": ag["memory_count"] if ag else 0,
            })
        return out

    def _replace_connection(self, vid: str, entry: dict | None, token_id: str | None = None) -> None:
        with self.db.tx() as c:
            c.execute("UPDATE app_tokens SET revoked_at=? WHERE revoked_at IS NULL AND id IN"
                      " (SELECT token_id FROM managed_connections WHERE client_id=?)", (utcnow(), vid))
            if entry is None:
                c.execute("DELETE FROM managed_connections WHERE client_id=?", (vid,))
            else:
                c.execute("INSERT OR REPLACE INTO managed_connections(client_id,token_id,entry_hash) VALUES (?,?,?)",
                          (vid, token_id, entry_hash(entry)))

    # ------------------------------------------------------------------ one-click infuse / uninfuse

    def _target(self, vid: str, override: str | None) -> tuple[dict, Path]:
        spec = next((s for s in self._specs() if s["id"] == vid), None)
        if not spec:
            raise NotFound(vid)
        if not spec["can_infuse"] or not spec["config_path"]:
            raise PolicyViolation(f"请先打开一次 {spec['name']}，再重新检测。也可以手动配置。")
        path = Path(spec["config_path"])
        if override and Path(override) != path:
            raise PolicyViolation("只能修改检测到的客户端配置。")
        return spec, path

    def infuse(self, vessel_id: str, *, server_url: str = "http://127.0.0.1:8730",
               token: str = "", config_path_override: str | None = None,
               share_global: bool | None = None, soul_id: str | None = None,
               guide: bool = False) -> dict[str, Any]:
        """Connect a client as itself, or as one companion that then shares its memories with it."""
        with self._config_lock:
            spec, path = self._target(vessel_id, config_path_override)
            url = server_url.rstrip("/")
            try:
                parsed = urlsplit(url)
                local = parsed.hostname in ("127.0.0.1", "localhost", "::1")
                if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
                    raise ValueError
                if parsed.port == 0 or not (parsed.scheme == "https" or (local and parsed.scheme == "http")):
                    raise ValueError
                if local and (parsed.path or token.strip()):
                    raise ValueError
                if not local and (vessel_id == "codex" or not token.strip().startswith("anm_")):
                    raise ValueError
            except ValueError as exc:
                raise PolicyViolation("请使用本机服务地址。远程连接需 HTTPS 和该服务器的专属令牌，远程 Codex 请手动配置。") from exc

            soul = None
            if soul_id:
                if not local or vessel_id == "astrbot":
                    raise PolicyViolation("这个应用不能以伙伴的身份自动连接。")
                soul = self.db.query_one("SELECT id,display_name AS name FROM principals WHERE id=? AND kind='character'"
                                         " AND archived_at IS NULL", (soul_id,))
                if not soul:
                    raise NotFound("未找到这个伙伴")

            before = self._read_managed(vessel_id, path)
            # Hold verification until the new grants and the configuration agree.
            # A failed write rolls back creation, rotation and grant changes.
            with self.db.tx():
                category: AgentCategory = spec["category"]
                ag = None if soul else self.agents.ensure(
                    vessel_id, name=spec["name"], platform=spec["platform"],
                    category=category, description=spec["description"], share_global=False)
                issued = self.agents.issue_token(soul["id"] if soul else ag["id"], label=f"{spec['name']} · 本机自动连接") if local else None
                credential = issued["token"] if issued else token.strip()
                endpoint = f"{url}/mcp"
                if local:
                    endpoint += f"?agent={vessel_id}&platform={spec['platform']}"
                entry: dict[str, Any] = {
                    "serverUrl" if vessel_id == "antigravity" else "url": endpoint,
                    "http_headers" if vessel_id == "codex" else "headers": {"Authorization": f"Bearer {credential}"},
                }
                if vessel_id == "astrbot":
                    entry["active"] = True
                if vessel_id == "claude-code":
                    entry["type"] = "http"
                self._replace_connection(vessel_id, entry, issued["id"] if issued else None)
                if ag and share_global is not None and (ag["share_global"] != share_global or ag["can_write_global"]):
                    self.agents.update(ag["id"], share_global=share_global, can_write_global=False)
                _, backup = edit_client(path, entry, codex=vessel_id == "codex", before=before)
            guided, note = self._guide(vessel_id, guide_text(soul["name"] if soul else "") if guide else None)
            return {"vessel_id": vessel_id, "name": spec["name"], "infused": True,
                    "config_path": str(path), "backup_path": backup, "agent": self.agents.get(ag["id"]) if ag else None,
                    "soul": dict(soul) if soul else None, "guided": guided, "guide_note": note,
                    "entry": {"url": endpoint}}

    def _guide(self, vid: str, text: str | None) -> tuple[bool, str]:
        """The connection is already saved. A problem with the instruction file is reported, not fatal."""
        path = self._guide_path(vid)
        if not path:
            return False, ""
        try:
            edit_guide(path, text)
            return text is not None, ""
        except PolicyViolation as exc:
            return has_guide(path), str(exc)

    def refresh_guide(self, vessel_id: str) -> dict[str, Any]:
        """Bring the section up to date where the owner already agreed to one. It is never added here."""
        with self._config_lock:
            found = next((v for v in self.detect() if v["id"] == vessel_id), None)
            if not found:
                raise NotFound(vessel_id)
            if not found["infused"] or not found["guided"]:
                raise PolicyViolation("这个应用没有使用说明可以更新，请先连接。")
            edit_guide(Path(found["guide_path"]), guide_text(found["soul"]["name"] if found["soul"] else ""))
            return {"vessel_id": vessel_id, "name": found["name"], "guided": True}

    def uninfuse(self, vessel_id: str, *, config_path_override: str | None = None) -> dict[str, Any]:
        with self._config_lock:
            _, path = self._target(vessel_id, config_path_override)
            before = self._read_managed(vessel_id, path)
            with self.db.tx():
                self._replace_connection(vessel_id, None)
                removed, backup = edit_client(path, None, codex=vessel_id == "codex", before=before)
            _, note = self._guide(vessel_id, None)
            return {"vessel_id": vessel_id, "removed": removed, "config_path": str(path),
                    "backup_path": backup, "guide_note": note}

    # ------------------------------------------------------------------ Soul Capsule (for Web AI)

    def generate_capsule(self, *, principal_id: str | None = None, limit: int = 12) -> dict[str, Any]:
        """Owner-only review. Keep the previous plain text response for API clients."""
        # A single snapshot prevents a concurrent edit skewing the preview.
        # No cross-space digest is included, even when a subject is selected.
        items: list[dict] = []
        lines = [
            "【Anima 灵魂胶囊 · 用户记忆背景】",
            "（以下内容为我的个人长期背景与偏好参考，请自然承接，无需逐条复述。）",
            "",
        ]
        with self.db.tx() as c:
            spaces = [(self.global_namespace_id, "关于我", limit)]
            if principal_id and principal_id != self.owner_id:
                row = c.execute(
                    "SELECT p.display_name, COALESCE(a.namespace_id,ch.character_namespace_id) AS namespace_id"
                    " FROM principals p LEFT JOIN agents a ON p.id=a.id LEFT JOIN characters ch ON p.id=ch.id"
                    " WHERE p.id=? AND p.archived_at IS NULL", (principal_id,),
                ).fetchone()
                if not row or not row["namespace_id"]:
                    raise NotFound("未找到这个角色或应用的记忆空间")
                spaces.append((row["namespace_id"], row["display_name"] + " 的专属脉络", 8))

            for ns, section, count in spaces:
                rows = c.execute(
                    "SELECT id,content,temporal,pinned,visibility,revision FROM memories"
                    " WHERE namespace_id=? AND deleted_at IS NULL AND temporal != 'expired'"
                    " ORDER BY pinned DESC, importance DESC, updated_at DESC, id DESC LIMIT ?",
                    (ns, count),
                ).fetchall()
                if not rows:
                    continue
                header = section
                if ns == self.global_namespace_id:
                    pinned = sum(bool(m["pinned"]) for m in rows)
                    header += f"（{len(rows)} 条，其中 {pinned} 条铭刻）"
                lines.append(f"## {header}")
                for m in rows:
                    tag = {"planned": "（计划中）", "ongoing": "（进行中）"}.get(m["temporal"], "")
                    line = m["content"] + tag
                    items.append({"id": m["id"], "revision": m["revision"], "section": section,
                                  "visibility": m["visibility"], "line": line})
                    lines.append(f"- {line}")
                lines.append("")
        return {"generated_at": utcnow(), "memory_count": len(items), "text": "\n".join(lines).strip(), "items": items}
