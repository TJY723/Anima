"""World Info / Lorebook generation and parsing.

Two different field systems exist and must not be mixed (docs/research/sillytavern-formats.md §4):
  * embedded `character_book` (Card V2/V3 spec fields + ST settings under `extensions`);
  * standalone ST world file `{ "entries": { "<uid>": {key, keysecondary, order, position: int, ...} } }`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

# ST `world_info_position`
POSITION_CODES = {"before_char": 0, "after_char": 1, "an_top": 2, "an_bottom": 3, "at_depth": 4,
                  "em_top": 5, "em_bottom": 6}
POSITION_NAMES = {v: k for k, v in POSITION_CODES.items()}
# ST `world_info_logic`
LOGIC_CODES = {"and_any": 0, "not_all": 1, "not_any": 2, "and_all": 3}

Position = Literal["before_char", "after_char", "an_top", "an_bottom", "at_depth", "em_top", "em_bottom"]


@dataclass
class LoreEntry:
    title: str
    content: str
    keys: list[str] = field(default_factory=list)
    secondary_keys: list[str] = field(default_factory=list)
    logic: str = "and_any"
    constant: bool = False
    enabled: bool = True
    order: int = 100
    position: Position = "after_char"
    depth: int = 4
    probability: int = 100
    group: str = ""
    case_sensitive: bool | None = None
    memory_ids: list[str] = field(default_factory=list)   # provenance back into JiuRecall
    extra: dict[str, Any] = field(default_factory=dict)   # unknown fields preserved on round-trip


def _st_entry_template(uid: int) -> dict[str, Any]:
    """Defaults from ST 1.19 `newWorldInfoEntryDefinition`."""
    return {
        "uid": uid, "key": [], "keysecondary": [], "comment": "", "content": "", "constant": False,
        "vectorized": False, "selective": True, "selectiveLogic": 0, "addMemo": True, "order": 100,
        "position": 1, "disable": False, "ignoreBudget": False, "excludeRecursion": False,
        "preventRecursion": False, "matchPersonaDescription": False, "matchCharacterDescription": False,
        "matchCharacterPersonality": False, "matchCharacterDepthPrompt": False, "matchScenario": False,
        "matchCreatorNotes": False, "delayUntilRecursion": 0, "probability": 100, "useProbability": True,
        "depth": 4, "outletName": "", "group": "", "groupOverride": False, "groupWeight": 100,
        "scanDepth": None, "caseSensitive": None, "matchWholeWords": None, "useGroupScoring": None,
        "automationId": "", "role": 0, "sticky": None, "cooldown": None, "delay": None, "triggers": [],
        "displayIndex": uid,
    }


def to_st_world(entries: list[LoreEntry]) -> dict[str, Any]:
    """Standalone world file importable via ST's World Info › Import."""
    out: dict[str, Any] = {}
    for uid, e in enumerate(entries):
        st = _st_entry_template(uid)
        st.update(e.extra.get("st", {}))
        st.update({
            "key": list(e.keys), "keysecondary": list(e.secondary_keys), "comment": e.title,
            "content": e.content, "constant": e.constant, "selective": bool(e.secondary_keys),
            "selectiveLogic": LOGIC_CODES[e.logic], "order": e.order, "position": POSITION_CODES[e.position],
            "depth": e.depth, "probability": e.probability, "disable": not e.enabled, "group": e.group,
            "caseSensitive": e.case_sensitive,
        })
        if e.memory_ids:
            st["extensions"] = {**st.get("extensions", {}), "jiurecall": {"memory_ids": e.memory_ids}}
        out[str(uid)] = st
    return {"entries": out}


def to_character_book(entries: list[LoreEntry], *, name: str = "", description: str = "",
                      scan_depth: int | None = None, token_budget: int | None = None) -> dict[str, Any]:
    """Embedded `character_book` (Card V2/V3)."""
    book_entries = []
    for i, e in enumerate(entries):
        ext: dict[str, Any] = {
            "position": POSITION_CODES[e.position], "depth": e.depth, "probability": e.probability,
            "useProbability": True, "selectiveLogic": LOGIC_CODES[e.logic], "group": e.group,
            "display_index": i, "role": 0,
        }
        if e.memory_ids:
            ext["jiurecall"] = {"memory_ids": e.memory_ids}
        entry = {
            "id": i, "keys": list(e.keys), "secondary_keys": list(e.secondary_keys), "comment": e.title,
            "content": e.content, "constant": e.constant, "selective": bool(e.secondary_keys),
            "insertion_order": e.order, "enabled": e.enabled,
            "position": "before_char" if e.position == "before_char" else "after_char",
            "extensions": ext,
        }
        if e.case_sensitive is not None:
            entry["case_sensitive"] = e.case_sensitive
        book_entries.append(entry)
    book: dict[str, Any] = {"name": name, "description": description, "extensions": {}, "entries": book_entries}
    if scan_depth is not None:
        book["scan_depth"] = scan_depth
    if token_budget is not None:
        book["token_budget"] = token_budget
    return book


def parse_world(obj: dict[str, Any]) -> list[LoreEntry]:
    """Parse either a standalone ST world file or an embedded character_book."""
    raw = obj.get("entries")
    if raw is None and isinstance(obj.get("data"), dict):  # lorebook_v3 wrapper
        raw = obj["data"].get("entries")
    if raw is None:
        raise ValueError("不是世界书：缺少 entries")
    result = []
    if isinstance(raw, dict):  # ST native
        for st in raw.values():
            known = {"key", "keysecondary", "comment", "content", "constant", "selectiveLogic", "order",
                     "position", "depth", "probability", "disable", "group", "caseSensitive"}
            result.append(LoreEntry(
                title=st.get("comment", ""), content=st.get("content", ""), keys=list(st.get("key", [])),
                secondary_keys=list(st.get("keysecondary", [])),
                logic={v: k for k, v in LOGIC_CODES.items()}.get(st.get("selectiveLogic", 0), "and_any"),
                constant=bool(st.get("constant")), enabled=not st.get("disable", False),
                order=int(st.get("order", 100)), position=POSITION_NAMES.get(st.get("position", 1), "after_char"),
                depth=int(st.get("depth", 4)), probability=int(st.get("probability", 100)),
                group=st.get("group", ""), case_sensitive=st.get("caseSensitive"),
                memory_ids=st.get("extensions", {}).get("jiurecall", {}).get("memory_ids", []),
                extra={"st": {k: v for k, v in st.items() if k not in known and k != "uid"}},
            ))
    else:  # character_book list
        for e in raw:
            ext = e.get("extensions", {}) or {}
            pos = ext.get("position")
            result.append(LoreEntry(
                title=e.get("comment") or e.get("name", ""), content=e.get("content", ""),
                keys=list(e.get("keys", [])), secondary_keys=list(e.get("secondary_keys", [])),
                logic={v: k for k, v in LOGIC_CODES.items()}.get(ext.get("selectiveLogic", 0), "and_any"),
                constant=bool(e.get("constant")), enabled=e.get("enabled", True),
                order=int(e.get("insertion_order", 100)),
                position=POSITION_NAMES.get(pos, "before_char" if e.get("position") == "before_char" else "after_char"),
                depth=int(ext.get("depth", 4)), probability=int(ext.get("probability", 100)),
                group=ext.get("group", ""), case_sensitive=e.get("case_sensitive"),
                memory_ids=ext.get("jiurecall", {}).get("memory_ids", []),
                extra={"book_entry_extensions": {k: v for k, v in ext.items() if k != "jiurecall"}},
            ))
    return result
