"""Character Card V1/V2/V3 parsing and V2+V3 export, following SillyTavern 1.19 behaviour.

Lossless round-trip rule: every `data.*` field we don't model, and all of
`data.extensions`, is kept and written back unchanged. Imported scripts/regex
in extensions are stored as data only and never executed.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from jiurecall.formats.sillytavern import png

SPEC_FIELDS = (
    "name", "description", "personality", "scenario", "first_mes", "mes_example", "creator_notes",
    "system_prompt", "post_history_instructions", "alternate_greetings", "tags", "creator",
    "character_version",
)
_LIST_FIELDS = {"alternate_greetings", "tags"}


@dataclass
class Card:
    persona: dict[str, Any]                       # SPEC_FIELDS (+ JiuRecall speaking_style/background)
    extensions: dict[str, Any] = field(default_factory=dict)
    character_book: dict[str, Any] | None = None
    other_data: dict[str, Any] = field(default_factory=dict)   # unknown data.* fields (V3 assets, nickname…)
    source_spec: str = "chara_card_v2"


def parse(data: bytes | str | dict[str, Any]) -> Card:
    """Parse a PNG (bytes), JSON text, or already-decoded dict."""
    if isinstance(data, (bytes, bytearray)):
        obj = json.loads(png.read_card_text(bytes(data))) if bytes(data).startswith(png.SIGNATURE) \
            else json.loads(bytes(data).decode("utf-8-sig"))
    elif isinstance(data, str):
        obj = json.loads(data)
    else:
        obj = data
    if not isinstance(obj, dict):
        raise ValueError("角色卡格式错误")

    if "spec" in obj:  # V2 / V3
        d = obj.get("data") or {}
        persona = {k: d.get(k) for k in SPEC_FIELDS if d.get(k) is not None}
        ext = dict(d.get("extensions") or {})
        other = {k: v for k, v in d.items() if k not in SPEC_FIELDS and k not in ("extensions", "character_book")}
        card = Card(persona, ext, d.get("character_book"), other, obj.get("spec", "chara_card_v2"))
    elif "name" in obj:  # V1 flat
        persona = {k: obj.get(k) for k in ("name", "description", "personality", "scenario", "first_mes",
                                           "mes_example", "creator", "tags") if obj.get(k) is not None}
        if obj.get("creator_notes") or obj.get("creatorcomment"):
            persona["creator_notes"] = obj.get("creator_notes") or obj.get("creatorcomment")
        card = Card(persona, source_spec="v1")
    elif "char_name" in obj:  # Pygmalion / Gradio
        persona = {"name": obj["char_name"], "description": obj.get("char_persona", ""),
                   "first_mes": obj.get("char_greeting", ""), "mes_example": obj.get("example_dialogue", ""),
                   "scenario": obj.get("world_scenario", "")}
        card = Card(persona, source_spec="pygmalion")
    else:
        raise ValueError("无法识别的角色卡：缺少 spec / name / char_name")

    jr = card.extensions.get("jiurecall") or {}
    for k in ("speaking_style", "background"):
        if jr.get(k):
            card.persona[k] = jr[k]
    if isinstance(card.persona.get("tags"), str):
        card.persona["tags"] = [t.strip() for t in card.persona["tags"].split(",") if t.strip()]
    return card


def _compose_text(persona: dict[str, Any]) -> tuple[str, str]:
    """Fold JiuRecall-only fields into standard card text so other tools see them."""
    description = persona.get("description", "") or ""
    personality = persona.get("personality", "") or ""
    if persona.get("background"):
        description = (description + "\n\n" if description else "") + "【背景】\n" + persona["background"]
    if persona.get("speaking_style"):
        personality = (personality + "\n\n" if personality else "") + "【说话方式】" + persona["speaking_style"]
    return description, personality


def build(card: Card, *, character_id: str | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return (v2_obj, v3_obj). V2 is the primary format SillyTavern stores internally."""
    p = card.persona
    description, personality = _compose_text(p)
    data: dict[str, Any] = {}
    for k in SPEC_FIELDS:
        data[k] = ([] if k in _LIST_FIELDS else "") if p.get(k) is None else p[k]
    data["description"], data["personality"] = description, personality
    data.update(card.other_data)
    ext = dict(card.extensions)
    jr_ext = dict(ext.get("jiurecall") or {})
    if character_id:
        jr_ext["character_id"] = character_id
    for k in ("speaking_style", "background"):
        if p.get(k):
            jr_ext[k] = p[k]
        else:
            jr_ext.pop(k, None)
    jr_ext["note"] = "Exported by JiuRecall (久忆). Snapshot only — not live-synced."
    ext["jiurecall"] = jr_ext
    ext.setdefault("talkativeness", "0.5")
    ext.setdefault("fav", False)
    ext.setdefault("world", "")
    ext.setdefault("depth_prompt", {"prompt": "", "depth": 4, "role": "system"})
    data["extensions"] = ext
    if card.character_book is not None:
        data["character_book"] = card.character_book

    v2 = {"spec": "chara_card_v2", "spec_version": "2.0", "data": data}
    # Top-level V1 mirror fields, as SillyTavern itself writes, for older tools.
    for k in ("name", "description", "personality", "scenario", "first_mes", "mes_example"):
        v2[k] = data[k]
    v2["creatorcomment"] = data["creator_notes"]
    v2["tags"] = data["tags"]

    v3_data = dict(data)
    v3_data.setdefault("group_only_greetings", [])
    v3 = {"spec": "chara_card_v3", "spec_version": "3.0", "data": v3_data}
    return v2, v3


def to_json(card: Card, *, version: int = 2, character_id: str | None = None) -> str:
    v2, v3 = build(card, character_id=character_id)
    return json.dumps(v2 if version == 2 else v3, ensure_ascii=False, indent=2)


def to_png(card: Card, avatar: bytes | None = None, *, character_id: str | None = None) -> bytes:
    v2, v3 = build(card, character_id=character_id)
    return png.embed_card(avatar or png.solid_png(), json.dumps(v2, ensure_ascii=False),
                          json.dumps(v3, ensure_ascii=False))
