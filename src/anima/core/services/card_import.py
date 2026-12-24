"""Bring a SillyTavern character card in as a companion. Nothing inside a card is ever run."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from anima.core.errors import PolicyViolation
from anima.formats.sillytavern import card as cards
from anima.formats.sillytavern.worldbook import LoreEntry, parse_world

if TYPE_CHECKING:
    from anima.core.instance import Anima

MAX_CARD = 24_000_000
MAX_LORE = 300
MAX_ENTRY = 4000
# These keep their placeholders: examples and prompts are read by the card rules in manner.py.
_RAW = {"mes_example", "system_prompt", "post_history_instructions", "alternate_greetings", "tags", "name"}


def _fill(text: str, name: str, user: str) -> str:
    text = re.sub(r"\{\{char\}\}|<bot>|<char>", lambda _: name, text, flags=re.I)
    return re.sub(r"\{\{user\}\}|<user>", user, text, flags=re.I).strip()


def read(data: bytes) -> tuple[cards.Card, list[LoreEntry]]:
    if len(data) > MAX_CARD:
        raise PolicyViolation("这张角色卡太大了，请换一张 24 MB 以内的")
    try:
        card = cards.parse(data)
        if not isinstance(card.persona.get("name"), str) or not card.persona["name"].strip():
            raise ValueError("no name")
        if card.source_spec == "v1" and not any(card.persona.get(k) for k in ("description", "personality", "first_mes")):
            raise ValueError("some other JSON that happens to have a name")
        lore = parse_world(card.character_book) if card.character_book else []
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        raise PolicyViolation("没有在这个文件里找到角色卡。请选酒馆导出的 PNG 或 JSON 角色卡，截图和转存过的图片会丢掉角色信息") from None
    return card, [e for e in lore if e.enabled and isinstance(e.content, str) and e.content.strip()]


def _persona(card: cards.Card) -> tuple[str, dict[str, Any]]:
    name = card.persona["name"].strip()[:100]
    persona = {}
    for key, value in card.persona.items():
        if isinstance(value, str) and key not in _RAW:
            value = _fill(value, name, "你" if key == "first_mes" else "对方")
        if value:
            persona[key] = value
    return name, persona


def preview(data: bytes) -> dict[str, Any]:
    card, lore = read(data)
    name, persona = _persona(card)
    about = str(persona.get("description") or persona.get("personality") or persona.get("scenario") or "")
    return {
        "name": name,
        "about": about[:400],
        "greeting": str(persona.get("first_mes") or "")[:400],
        "creator": str(persona.get("creator") or "")[:100],
        "lore": min(len(lore), MAX_LORE),
        "lore_left_out": max(0, len(lore) - MAX_LORE),
        "examples": bool(persona.get("mes_example")),
        "prompt": bool(persona.get("system_prompt") or persona.get("post_history_instructions")),
        "scripts": bool(card.extensions.get("regex_scripts") or card.extensions.get("tavern_helper")),
        "picture": data.startswith(b"\x89PNG\r\n\x1a\n"),
    }


def bring_in(core: Anima, data: bytes, *, name: str = "", lore: bool = True) -> dict[str, Any]:
    card, entries = read(data)
    own_name, persona = _persona(card)
    name = name.strip()[:100] or own_name
    added = 0
    with core.db.tx():
        soul = core.characters.create(name, persona=persona)
        core.souls.update_modules(soul, preset="full_soul")
        if lore:
            home = core.characters.get(soul)["self_namespace_id"]
            for entry in entries[:MAX_LORE]:
                title = _fill(str(entry.title or ""), name, "对方")[:80]
                text = _fill(entry.content, name, "对方")[:MAX_ENTRY]
                core.memories.add(core.owner_id, home, f"{title}：{text}" if title and title not in text else text,
                                  realm="fiction:" + own_name, epistemic="user_confirmed", pinned=False,
                                  importance=0.7 if entry.constant else 0.5, reason="来自角色卡的世界书")
                added += 1
    return {"id": soul, "name": name, "lore": added}
