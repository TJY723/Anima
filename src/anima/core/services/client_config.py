"""Small, reversible edits to supported local MCP client files."""

from __future__ import annotations

import json
import os
import re
import tempfile
import tomllib
from pathlib import Path
from typing import Any

from anima.core.errors import PolicyViolation

_BEGIN = "# Anima managed MCP - begin"
_END = "# Anima managed MCP - end"
_BLOCK = re.compile(r"\n\n" + re.escape(_BEGIN) + r"\n\[mcp_servers\.anima\]\nurl = [^\n]+\n" + re.escape(_END) + r"\n")
_CONFLICT = "已有同名配置。为保留你的设置，未覆盖。请在应用中检查 anima 连接。"


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate key")
    return obj


def _parse(text: str, codex: bool) -> dict:
    try:
        data = (tomllib.loads(text) if codex else json.loads(text, object_pairs_hook=_unique))
        servers = data.get("mcp_servers" if codex else "mcpServers", {})
        if not isinstance(servers, dict):
            raise ValueError
        return data
    except (ValueError, AttributeError, RecursionError) as exc:
        raise PolicyViolation("原配置格式无法识别，文件保持原样。请在应用中检查配置后重试。") from exc


def has_codex_entry(path: Path) -> bool:
    try:
        return "anima" in _parse(path.read_text(encoding="utf-8-sig"), True).get("mcp_servers", {})
    except (OSError, UnicodeError, PolicyViolation):
        return False


def _edit_toml(text: str, entry: dict | None) -> str:
    data = _parse(text, True)
    existing = data.get("mcp_servers", {}).get("anima")
    if existing is not None:
        if entry and existing == entry:
            return text
        original, count = _BLOCK.subn("", text)
        if count != 1 or entry or "anima" in _parse(original, True).get("mcp_servers", {}):
            raise PolicyViolation(_CONFLICT)
        return original
    if not entry:
        return text
    block = f"\n\n{_BEGIN}\n[mcp_servers.anima]\nurl = {json.dumps(entry['url'])}\n{_END}\n"
    updated = text + block
    if _parse(updated, True)["mcp_servers"]["anima"] != entry:
        raise PolicyViolation(_CONFLICT)
    return updated


def _edit_json(text: str, entry: dict | None, new: bool) -> str:
    data = {} if new else _parse(text, False)
    servers = data.setdefault("mcpServers", {})
    if "anima" in servers:
        old = servers["anima"]
        if old == entry and entry:
            return text
        # Keep custom commands, auth headers and non-Anima endpoints untouched.
        if not isinstance(old, dict) or not isinstance(old.get("url"), str):
            raise PolicyViolation(_CONFLICT)
        if entry:
            if old.get("url") != entry["url"] or any(entry.get(k) != v for k, v in old.items()):
                raise PolicyViolation(_CONFLICT)
        elif "/mcp?agent=" not in old["url"] and not old["url"].endswith("/mcp"):
            raise PolicyViolation(_CONFLICT)
    if entry:
        servers["anima"] = entry
    elif "anima" in servers:
        del servers["anima"]
    else:
        return text
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def _save(path: Path, before: bytes | None, after: bytes) -> str:
    """Exclusive backup names, no shared temp file, and reject a concurrent edit."""
    backup = ""
    if before is not None:
        for n in range(1000):
            suffix = f".{n}" if n else ""
            bak = path.with_name(f"{path.name}{suffix}.anima.bak")
            try:
                with os.fdopen(os.open(bak, os.O_CREAT | os.O_WRONLY | os.O_EXCL | getattr(os, "O_BINARY", 0),
                                       0o600), "wb") as stream:
                    stream.write(before)
                backup = str(bak)
                break
            except FileExistsError:
                continue
        if not backup:
            raise PolicyViolation("无法保留原配置的备份，已取消连接。")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(after)
    tmp = Path(f.name)
    try:
        if path.is_symlink() or (path.read_bytes() if path.exists() else None) != before:
            raise PolicyViolation("应用同时改动了配置，请重试。")
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
    return backup


def edit_client(path: Path, entry: dict[str, Any] | None, *, codex: bool) -> tuple[bool, str]:
    try:
        if path.is_symlink():
            raise PolicyViolation("检测到配置链接，请改用手动连接。")
        before = path.read_bytes() if path.exists() else None
        raw = before or b""
        text = raw.decode("utf-8-sig")
        updated = _edit_toml(text, entry) if codex else _edit_json(text, entry, before is None)
        if updated == text:
            return False, ""
        encoding = "utf-8-sig" if raw.startswith(b"\xef\xbb\xbf") else "utf-8"
        return True, _save(path, before, updated.encode(encoding))
    except (OSError, UnicodeError) as exc:
        raise PolicyViolation("无法安全写入配置。请关闭应用，确认文件可读写且为 UTF-8 后重试。") from exc
