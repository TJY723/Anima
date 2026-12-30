"""Newer versions, and a page of facts for a problem report. Neither ever carries memories, names or keys."""

from __future__ import annotations

import json
import logging
import platform
import re
import sys
import traceback
from collections import deque
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx

import anima
from anima.core.db import utcnow
from anima.core.errors import AnimaError
from anima.core.instance import Anima
from anima.core.services.gateway import PROVIDER_PRESETS

REPO = "TJY723/Anima"
PAGE = f"https://github.com/{REPO}/releases"
KEY = "updates"
_VERSION = re.compile(r"v?(\d+)\.(\d+)\.(\d+)(?:[-.]?(a|alpha|b|beta|rc)[-.]?(\d+))?", re.I)


def steady_platform() -> None:
    """Answer Python's question about the Windows version from what this process already knows.

    ``platform`` asks a system service on a thread that can outlive the question. On a busy computer that
    ends the whole program (python/cpython#125315, not mended in 3.12), and uvicorn asks it as well.
    """
    if sys.platform != "win32" or not hasattr(platform, "_wmi_query"):
        return
    now = sys.getwindowsversion()
    known = {"Version": ".".join(map(str, max(now[:3], now.platform_version))), "ProductType": str(now.product_type),
             "BuildType": "Multiprocessor Free", "ServicePackMajorVersion": str(now.service_pack_major),
             "ServicePackMinorVersion": str(now.service_pack_minor)}

    def answer(table: str, *keys: str) -> list[str]:
        if table != "OS" or not known.keys() >= set(keys):
            raise OSError("not asked")  # platform then reads the environment, as it did before.
        return [known[k] for k in keys]

    platform._wmi_query = answer


class UpdateError(AnimaError):
    pass


def order(version: str) -> tuple[int, ...] | None:
    """Sortable form of a version. A preview comes before the version it leads to."""
    m = _VERSION.fullmatch(version.strip())
    if not m:
        return None
    stage = {"a": 0, "alpha": 0, "b": 1, "beta": 1, "rc": 2}.get((m[4] or "").lower(), 3)
    return int(m[1]), int(m[2]), int(m[3]), stage, int(m[5] or 0)


class Updates:
    def __init__(self, core: Anima, *, transport: httpx.BaseTransport | None = None) -> None:
        self.core = core
        self.transport = transport

    def _saved(self) -> dict[str, Any]:
        row = self.core.db.query_one("SELECT value_json FROM settings WHERE key=?", (KEY,))
        return json.loads(row["value_json"]) if row else {}

    def _save(self, **changes: Any) -> None:
        with self.core.db.tx() as c:
            c.execute("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key)"
                      " DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
                      (KEY, json.dumps({**self._saved(), **changes}, ensure_ascii=False), utcnow()))

    def state(self) -> dict[str, Any]:
        saved = self._saved()
        latest = saved.get("latest")
        here, there = order(anima.__version__), order(latest or "")
        return {
            "current": anima.__version__,
            "watch": bool(saved.get("watch")),
            "latest": latest,
            "newer": bool(here and there and there > here),
            "url": f"{PAGE}/tag/{saved['tag']}" if latest and saved.get("tag") else PAGE,
            "checked_at": saved.get("checked_at"),
        }

    def watch(self, on: bool) -> dict[str, Any]:
        self._save(watch=on)
        return self.state()

    def check(self) -> dict[str, Any]:
        """Ask GitHub for the public list of versions. The request says nothing about this computer or its owner."""
        try:
            with httpx.Client(transport=self.transport, timeout=12, follow_redirects=False) as client:
                r = client.get(f"https://api.github.com/repos/{REPO}/releases?per_page=30",
                               headers={"Accept": "application/vnd.github+json", "User-Agent": "Anima"})
            if r.status_code in (403, 429):
                raise UpdateError("GitHub 现在请求太多，请过一会儿再试")
            if r.status_code != 200:
                raise UpdateError("暂时读不到版本信息，请稍后再试")
            tags = [str(x.get("tag_name")) for x in r.json() if isinstance(x, dict) and not x.get("draft")]
        except (httpx.HTTPError, ValueError, TypeError):
            raise UpdateError("连不上 GitHub，请检查网络后再试") from None
        known = [(o, tag) for tag in tags if (o := order(tag))]
        tag = max(known)[1] if known else None
        self._save(checked_at=utcnow(), latest=tag.removeprefix("v") if tag else None, tag=tag)
        return self.state()


class Trouble(logging.Handler):
    """The last few unexpected errors: what kind and where in Anima's own code, never what they were about."""

    def __init__(self) -> None:
        super().__init__(logging.ERROR)
        self.seen: deque[str] = deque(maxlen=12)

    def emit(self, record: logging.LogRecord) -> None:
        kind = place = ""
        if record.exc_info and record.exc_info[0]:
            kind = record.exc_info[0].__name__
            for frame in traceback.extract_tb(record.exc_info[2]):
                parts = Path(frame.filename).parts
                if "anima" in parts:
                    where = "/".join(parts[len(parts) - 1 - parts[::-1].index("anima"):])
                    place = f"{where}:{frame.lineno}"
        self.seen.append(f"{utcnow()[:19]} {kind or 'error'} {place or record.name}")


def _service(base_url: str) -> str:
    host = urlsplit(base_url).hostname
    return next((p["name"] for p in PROVIDER_PRESETS if urlsplit(p["base_url"]).hostname == host and
                 (host != "127.0.0.1" or p["base_url"].split("/v1")[0] == base_url.split("/v1")[0])), "其他服务")


def report(core: Anima, *, host: str, trouble: Trouble, links: dict[str, int]) -> str:
    """Plain text the owner reads before sending it to anyone."""
    stats, gateway = core.stats(), core.gateway
    lines = [
        f"Anima {anima.__version__}（{host}）",
        f"系统：{platform.system()} {platform.release()} {platform.version()} · {platform.machine()}",
        f"Python {platform.python_version()}",
        "",
        f"伙伴 {stats['characters']} 位，记忆 {stats['memories']} 条，消息 {stats['events']} 条",
        f"有效连接：DeepSeek Harness {links['dsh']}，AstrBot {links['astrbot']}，本机应用 {links['managed']}",
        "",
        "模型：",
    ]
    for role, label in (("extraction", "整理记忆"), ("chat", "对话"), ("embedding", "语义查找"), ("rerank", "结果排序"),
                        ("speech", "声音"), ("hearing", "听写"), ("vision", "看图"), ("drawing", "画图")):
        if bound := gateway.get_role(role):
            lines.append(f"- {label}：{_service(bound['base_url'])} / {bound['model']}")
    if lines[-1] == "模型：":
        lines.append("- 还没有接上")
    failed = [e for e in gateway.list_egress(limit=200) if e["status"] != "ok"][:8]
    lines += ["", "最近没成功的模型请求："]
    lines += [f"- {e['at'][:19]} {e['purpose']}：{re.sub(r'调用模型 .*? 失败：', '', e.get('error') or '未知原因')}"
              for e in failed] or ["- 没有"]
    lines += ["", "最近的程序错误："]
    lines += [f"- {x}" for x in trouble.seen] or ["- 没有"]
    return "\n".join(lines)
