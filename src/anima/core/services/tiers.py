"""Four levels of memory, from never forgotten to everyday.

A level follows from what a memory is, until the owner decides otherwise. Pinning and the top
level are one and the same, so there is no second switch that could disagree with it.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

TIERS = ("core", "milestone", "habit", "daily")
KEPT = ("core", "milestone")
HABIT_PACE = 4.0  # habits fade this many times more slowly than everyday notes

_CORE = ("address", "profile")
_MILESTONE = ("agreement", "plan", "relationship")
_HABIT = ("preference", "habit")
_STRONG = 0.6


def tier_of(memory: Mapping[str, Any]) -> str:
    if memory["pinned"]:
        return "core"
    if memory["tier"]:
        return memory["tier"]
    # A guess stays an everyday note until the owner confirms it.
    if memory["epistemic"] not in ("user_confirmed", "user_stated"):
        return "daily"
    kind = memory["kind"]
    if kind in _CORE:
        return "core"
    if kind in _MILESTONE or (kind == "event" and float(memory["emotion_intensity"] or 0) >= _STRONG):
        return "milestone"
    return "habit" if kind in _HABIT else "daily"


def kept(memory: Mapping[str, Any]) -> bool:
    """Levels that never fade."""
    return tier_of(memory) in KEPT


def settle(changes: dict[str, Any]) -> dict[str, Any]:
    """Turn a chosen level into the two columns that hold it. The newest choice replaces the older one."""
    out = dict(changes)
    if "tier" in out:
        if out["tier"] == "core":
            out.update(tier=None, pinned=1)
        elif out["tier"] or "pinned" not in out:
            out["pinned"] = 0
    elif out.get("pinned"):
        out["tier"] = None
    return out
