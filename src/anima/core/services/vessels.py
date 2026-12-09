"""Vessel discovery, one-click safe MCP infusion, and Soul Capsule generation.

A *Vessel* is any AI surface where Anima can inhabit:
- Local MCP-capable Agents & IDEs (Claude Code, Cursor, Antigravity)
- Local chat hosts (AstrBot via ``mcp_server.json``)
- Roleplay / story hosts (SillyTavern)
- Web AIs (ChatGPT, Claude Web, Gemini Web) via a paste-ready *Soul Capsule*

Safety rules:
- Detection only checks file/directory presence and whether an ``anima`` entry is
  already registered in ``mcpServers``; it never reads or exposes unrelated secrets.
- One-click infusion always creates a ``.anima.bak`` backup before editing a JSON
  config file and only touches ``mcpServers["anima"]``.
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import sys
from typing import Any

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.services.agents import AgentCategory, AgentService
from anima.core.services.digest import DigestService
from anima.core.services.permissions import PermissionService


def _read_json_safe(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _has_anima_mcp(path: Path) -> bool:
    data = _read_json_safe(path)
    servers = data.get("mcpServers")
    return isinstance(servers, dict) and "anima" in servers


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
        self._scan_drives = scan_drives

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

        return [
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
                "infused": _has_anima_mcp(claude_cfg) if claude_found else False,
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
                "infused": _has_anima_mcp(agy_cfg) if agy_found else False,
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
                "infused": _has_anima_mcp(cursor_cfg) if cursor_found else False,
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
                "infused": _has_anima_mcp(astr_cfg) if astr_cfg else False,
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
                "infused": False,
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
                "infused": False,
                "transport": "import_export",
            },
        ]

    def detect(self) -> list[dict[str, Any]]:
        existing_agents = {a["slug"]: a for a in self.agents.list()}
        out = []
        for s in self._specs():
            ag = existing_agents.get(s["id"])
            out.append({
                **s,
                "agent_id": ag["id"] if ag else None,
                "memory_count": ag["memory_count"] if ag else 0,
            })
        return out

    # ------------------------------------------------------------------ one-click infuse / uninfuse

    def infuse(self, vessel_id: str, *, server_url: str = "http://127.0.0.1:8730",
               token: str = "", config_path_override: str | None = None) -> dict[str, Any]:
        spec = next((s for s in self._specs() if s["id"] == vessel_id), None)
        if not spec:
            raise NotFound(vessel_id)
        cfg_str = (config_path_override or spec["config_path"] or "").strip()
        if not cfg_str or spec["transport"] != "http_mcp":
            raise PolicyViolation(f"容器「{spec['name']}」暂不支持一键写入 MCP 配置，请使用导入或灵魂胶囊")

        cfg_path = Path(cfg_str)
        cfg_path.parent.mkdir(parents=True, exist_ok=True)
        backup_path = ""
        if cfg_path.is_file():
            bak = cfg_path.with_name(cfg_path.name + ".anima.bak")
            shutil.copy2(cfg_path, bak)
            backup_path = str(bak)

        data = _read_json_safe(cfg_path)
        servers = data.get("mcpServers")
        if not isinstance(servers, dict):
            servers = {}
            data["mcpServers"] = servers

        clean_url = server_url.rstrip("/")
        if token.strip():
            entry: dict[str, Any] = {
                "url": f"{clean_url}/mcp",
                "headers": {"Authorization": f"Bearer {token.strip()}"},
            }
        else:
            entry = {
                "url": f"{clean_url}/mcp?agent={spec['id']}&platform={spec['platform']}",
            }
        # AstrBot's mcp_server.json uses "active": true alongside "url".
        if vessel_id == "astrbot":
            entry["active"] = True

        servers["anima"] = entry
        tmp = cfg_path.with_suffix(cfg_path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(cfg_path)

        category: AgentCategory = spec["category"]
        ag = self.agents.ensure(
            spec["id"],
            name=spec["name"],
            platform=spec["platform"],
            category=category,
            description=spec["description"],
        )
        return {
            "vessel_id": vessel_id,
            "name": spec["name"],
            "infused": True,
            "config_path": str(cfg_path),
            "backup_path": backup_path,
            "agent": ag,
            "entry": entry,
        }

    def uninfuse(self, vessel_id: str, *, config_path_override: str | None = None) -> dict[str, Any]:
        spec = next((s for s in self._specs() if s["id"] == vessel_id), None)
        if not spec:
            raise NotFound(vessel_id)
        cfg_str = (config_path_override or spec["config_path"] or "").strip()
        if not cfg_str:
            return {"vessel_id": vessel_id, "removed": False}
        cfg_path = Path(cfg_str)
        if not cfg_path.is_file():
            return {"vessel_id": vessel_id, "removed": False}
        data = _read_json_safe(cfg_path)
        servers = data.get("mcpServers")
        if isinstance(servers, dict) and "anima" in servers:
            del servers["anima"]
            tmp = cfg_path.with_suffix(cfg_path.suffix + ".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            tmp.replace(cfg_path)
            return {"vessel_id": vessel_id, "removed": True, "config_path": str(cfg_path)}
        return {"vessel_id": vessel_id, "removed": False}

    # ------------------------------------------------------------------ Soul Capsule (for Web AI)

    def generate_capsule(self, *, principal_id: str | None = None, limit: int = 12) -> dict[str, Any]:
        """Build a concise, paste-ready Soul Capsule for web AIs (ChatGPT / Claude / Gemini)."""
        snapshot = self.digests.refresh("global", "snapshot", use_llm=False)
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
        if snapshot.get("summary"):
            lines.append(f"## 全局概览\n{snapshot['summary']}\n")
        if global_mems:
            lines.append("## 关于我")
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
