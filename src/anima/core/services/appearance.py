"""The owner's choice of colour, scenery and picture for a companion.

Purely visual. It never reaches recall, a model, a connected app or a shared package.
"""

from __future__ import annotations

import base64
import binascii
import json
from typing import Any

from anima.core.errors import PolicyViolation

TONES = ("tide", "mist", "fern", "clay", "rose", "dune")
AVATAR_CHARS = 120_000

# The browser re-encodes every picture, so nothing but these small raster formats is expected.
_MAGIC = {
    "data:image/webp;base64,": lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP",
    "data:image/jpeg;base64,": lambda b: b[:3] == b"\xff\xd8\xff",
    "data:image/png;base64,": lambda b: b[:8] == b"\x89PNG\r\n\x1a\n",
}


def _picture(value: str) -> str:
    if len(value) > AVATAR_CHARS:
        raise PolicyViolation("头像太大了，请换一张小一点的图片。")
    for head, matches in _MAGIC.items():
        if value.startswith(head):
            try:
                data = base64.b64decode(value[len(head):], validate=True)
            except (binascii.Error, ValueError):
                break
            if matches(data):
                return value
    raise PolicyViolation("头像只支持 PNG、JPG 或 WebP 图片。")


def read_appearance(raw: str | None) -> dict[str, Any]:
    try:
        saved = json.loads(raw or "{}")
    except ValueError:
        saved = {}
    if not isinstance(saved, dict):
        saved = {}
    look = {k: saved.get(k) if saved.get(k) in TONES else None for k in ("tone", "scene")}
    picture = saved.get("avatar")
    return {**look, "avatar": picture if isinstance(picture, str) else None}


def change_appearance(raw: str | None, change: dict[str, Any]) -> str:
    """Merge one edit. A field that is absent stays, null returns to the default."""
    look = read_appearance(raw)
    for key in ("tone", "scene"):
        if key in change:
            if change[key] is not None and change[key] not in TONES:
                raise PolicyViolation("没有这种配色或风景。")
            look[key] = change[key]
    if "avatar" in change:
        look["avatar"] = _picture(change["avatar"]) if change["avatar"] else None
    return json.dumps({k: v for k, v in look.items() if v}, ensure_ascii=False)
