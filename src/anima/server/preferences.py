"""General settings. Only the local tray can manage its Windows login shortcut."""

from __future__ import annotations

import base64
import re
import secrets
import threading
from concurrent.futures import Future
from typing import Callable, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict

from anima.core.errors import Conflict
from anima.core.instance import Anima


class StartupChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: Literal["off", "quiet", "window", "old_quiet", "old_window"]
    mode: Literal["off", "quiet", "window"]


def connections(core: Anima) -> dict[str, int]:
    """Count grants, not live clients. A pending or revoked invitation is not a pairing."""
    row = core.db.query_one(
        "SELECT COUNT(d.workspace_hash) AS dsh,"
        " COUNT(CASE WHEN substr(t.token_prefix,1,4)='anb_' THEN b.token_id END) AS astrbot,"
        " COUNT(m.client_id) AS managed"
        " FROM app_tokens t JOIN principals p ON p.id=t.principal_id"
        " LEFT JOIN dsh_links d ON t.id=d.token_id"
        " LEFT JOIN astrbot_links b ON t.id=b.token_id"
        " LEFT JOIN managed_connections m ON t.id=m.token_id"
        " WHERE t.revoked_at IS NULL AND p.archived_at IS NULL"
    )
    return dict(row)


class TrayBridge:
    """Serialize the small fixed vocabulary on the existing parent/child pipe."""

    def __init__(self, send: Callable[[str], None], *, timeout: float = 5.0):
        self.send = send
        self.timeout = timeout
        self._serial = threading.Lock()
        self._pending: tuple[str, Future[str]] | None = None

    def receive(self, line: str) -> None:
        match = re.fullmatch(
            r"startup ([0-9a-f]{32}) (off|quiet|window|old_quiet|old_window|foreign|stale|unavailable)", line
        )
        pending = self._pending
        if match and pending and pending[0] == match[1] and not pending[1].done():
            pending[1].set_result(match[2])

    def _request(self, expected: str, action: str) -> str:
        if not self._serial.acquire(timeout=self.timeout):
            return "unavailable"
        try:
            key, reply = secrets.token_hex(16), Future()
            self._pending = (key, reply)
            self.send(f"ANIMA_STARTUP {key} {expected} {action}")
            return reply.result(timeout=self.timeout)
        except OSError:
            # Includes a closed pipe or a timeout. Never infer success on a missing reply.
            return "unavailable"
        finally:
            self._pending = None
            self._serial.release()

    def note(self, name: str, text: str) -> None:
        """A small note beside the tray icon. The words travel as base64, so a line stays a line."""
        packed = (base64.b64encode(part.encode()).decode() for part in (name[:40], text[:200]))
        try:
            self.send("ANIMA_NOTE " + " ".join(packed))
        except (OSError, ValueError):
            pass  # The tray is closing. The reminder still waits inside.

    def read(self) -> str:
        state = self._request("-", "read")
        return "unavailable" if state == "stale" else state

    def change(self, body: StartupChange) -> str:
        result = self._request(body.expected, body.mode)
        if result == "stale":
            raise Conflict("启动设置已有变化，请刷新后再试。")
        if result == "foreign":
            raise Conflict("发现同名的启动项，Anima 已保留原文件。请检查 Windows 启动文件夹。")
        if result != body.mode:
            raise HTTPException(503, "未能确认启动设置。请刷新核对，或从托盘重新打开 Anima。")
        return result
