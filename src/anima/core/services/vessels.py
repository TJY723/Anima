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
from anima.core.services.client_config import edit_client, entry_hash, read_client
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

        agy_cfg = home / ".gemini" / "antigravity" / "mcp_config.json"
        agy_found = agy_cfg.is_file() or (home / ".gemini" / "antigravity").is_dir()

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
            out.append({
                **spec, "infused": state == "ready" and not archived, "connection": state,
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
               share_global: bool | None = None) -> dict[str, Any]:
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

            before = self._read_managed(vessel_id, path)
            # Hold verification until the new grants and the configuration agree.
            # A failed write rolls back creation, rotation and grant changes.
            with self.db.tx():
                category: AgentCategory = spec["category"]
                ag = self.agents.ensure(vessel_id, name=spec["name"], platform=spec["platform"],
                                        category=category, description=spec["description"], share_global=False)
                issued = self.agents.issue_token(ag["id"], label=f"{spec['name']} · 本机自动连接") if local else None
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
                if share_global is not None and (ag["share_global"] != share_global or ag["can_write_global"]):
                    self.agents.update(ag["id"], share_global=share_global, can_write_global=False)
                _, backup = edit_client(path, entry, codex=vessel_id == "codex", before=before)
            return {"vessel_id": vessel_id, "name": spec["name"], "infused": True,
                    "config_path": str(path), "backup_path": backup, "agent": self.agents.get(ag["id"]),
                    "entry": {"url": endpoint}}

    def uninfuse(self, vessel_id: str, *, config_path_override: str | None = None) -> dict[str, Any]:
        with self._config_lock:
            _, path = self._target(vessel_id, config_path_override)
            before = self._read_managed(vessel_id, path)
            with self.db.tx():
                self._replace_connection(vessel_id, None)
                removed, backup = edit_client(path, None, codex=vessel_id == "codex", before=before)
            return {"vessel_id": vessel_id, "removed": removed, "config_path": str(path),
                    "backup_path": backup}

    # ------------------------------------------------------------------ Soul Capsule (for Web AI)

    def generate_capsule(self, *, principal_id: str | None = None, limit: int = 12) -> dict[str, Any]:
        """Build a concise, paste-ready Soul Capsule for web AIs (ChatGPT / Claude / Gemini)."""
        # The owner's cross-space dashboard snapshot must never enter a shareable capsule.
        # Even the global digest may include memories beyond the requested limit.
        global_mems = self.db.query(
            "SELECT content, kind, temporal, pinned, importance FROM memories"
            " WHERE namespace_id=? AND deleted_at IS NULL AND temporal != 'expired'"
            " ORDER BY pinned DESC, importance DESC, updated_at DESC LIMIT ?",
            (self.global_namespace_id, limit),
        )

        extra_title = ""
        extra_mems: list[Any] = []
        if principal_id and principal_id != self.owner_id:
            ag = self.db.query_one(
                "SELECT p.display_name, a.namespace_id FROM agents a JOIN principals p ON p.id=a.id WHERE a.id=?",
                (principal_id,),
            )
            ch = self.db.query_one(
                "SELECT p.display_name, c.character_namespace_id FROM characters c JOIN principals p ON p.id=c.id WHERE c.id=?",
                (principal_id,),
            )
            ns_id = ag["namespace_id"] if ag else (ch["character_namespace_id"] if ch else None)
            extra_title = ag["display_name"] if ag else (ch["display_name"] if ch else "")
            if ns_id:
                extra_mems = self.db.query(
                    "SELECT content, kind, temporal FROM memories"
                    " WHERE namespace_id=? AND deleted_at IS NULL AND temporal != 'expired'"
                    " ORDER BY pinned DESC, importance DESC, updated_at DESC LIMIT 8",
                    (ns_id,),
                )

        lines = [
            "【Anima 灵魂胶囊 · 用户记忆背景】",
            "（以下内容为我的个人长期背景与偏好参考，请自然承接，无需逐条复述。）",
            "",
        ]
        if global_mems:
            pinned = sum(bool(m["pinned"]) for m in global_mems)
            lines.append(f"## 关于我（{len(global_mems)} 条，其中 {pinned} 条常驻）")
            for m in global_mems:
                tag = "（计划中）" if m["temporal"] == "planned" else ("（进行中）" if m["temporal"] == "ongoing" else "")
                lines.append(f"- {m['content']}{tag}")
            lines.append("")
        if extra_mems and extra_title:
            lines.append(f"## {extra_title} 的专属脉络")
            for m in extra_mems:
                lines.append(f"- {m['content']}")
            lines.append("")

        text = "\n".join(lines).strip()
        return {
            "generated_at": utcnow(),
            "memory_count": len(global_mems) + len(extra_mems),
            "text": text,
        }
