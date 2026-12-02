"""Build demo SillyTavern files from a throwaway JiuRecall instance (fictional demo data only).

Usage: uv run python scripts/make_st_demo.py <out_dir>

Produces: demo_card.png (V2+V3 chunks, embedded character_book), demo_card_v2.json,
demo_card_v3.json, demo_world.json (standalone ST world file).
NOTE: lore keywords here are written by hand; automatic memory → world-book compilation is not built yet.
"""

import json
import sys
import tempfile
from pathlib import Path

from jiurecall import JiuRecall
from jiurecall.formats.sillytavern import card as cardmod
from jiurecall.formats.sillytavern.worldbook import LoreEntry, to_character_book, to_st_world


def main(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, JiuRecall.open(tmp) as jr:
        cid = jr.characters.create(
            "依依（演示）",
            persona={
                "description": "JiuRecall 的演示角色。银白色长发，说话简短，习惯先观察再开口。",
                "personality": "清冷、克制、细心",
                "scenario": "冬夜的旧图书馆，{{user}} 来还一本书。",
                "first_mes": "……你来了。书放在那边就好。",
                "mes_example": "<START>\n{{user}}: 你在看什么？\n{{char}}: 一本关于雪的书。",
                "speaking_style": "句子短，偶尔用省略号",
                "tags": ["JiuRecall", "demo"],
                "creator": "JiuRecall",
            },
            share_global=True,
        )
        ch = jr.characters.get(cid)
        m_profile = jr.memories.add(jr.owner_id, jr.global_namespace_id,
                                    "{{user}} 是一名大学生，喜欢安静的地方。", kind="profile",
                                    epistemic="user_confirmed", pinned=True)
        m_promise = jr.memories.add(cid, ch["character_namespace_id"],
                                    "{{char}} 和 {{user}} 约定：每年初雪那天一起去图书馆后面的小路散步。",
                                    kind="agreement", importance=0.9)
        m_scarf = jr.memories.add(cid, ch["character_namespace_id"],
                                  "{{user}} 送给 {{char}} 一条灰蓝色的围巾。", kind="event", temporal="completed")

        entries = [
            LoreEntry("用户画像", jr.memories.get(jr.owner_id, m_profile)["content"], constant=True,
                      position="before_char", order=10, memory_ids=[m_profile]),
            LoreEntry("初雪约定", jr.memories.get(cid, m_promise)["content"], keys=["初雪", "约定", "散步"],
                      position="at_depth", depth=2, order=50, memory_ids=[m_promise]),
            LoreEntry("灰蓝围巾", jr.memories.get(cid, m_scarf)["content"], keys=["围巾"],
                      secondary_keys=["礼物", "送"], logic="and_any", order=60, memory_ids=[m_scarf]),
        ]
        c = cardmod.Card(persona=ch["persona"],
                         character_book=to_character_book(entries, name="依依（演示）的记忆"))
        (out_dir / "demo_card.png").write_bytes(cardmod.to_png(c, character_id=cid))
        (out_dir / "demo_card_v2.json").write_text(cardmod.to_json(c, version=2, character_id=cid), "utf-8")
        c3 = cardmod.Card(persona={**ch["persona"], "name": "依依（演示V3）"},
                          character_book=to_character_book(entries))
        (out_dir / "demo_card_v3.json").write_text(cardmod.to_json(c3, version=3, character_id=cid), "utf-8")
        (out_dir / "demo_world.json").write_text(json.dumps(to_st_world(entries), ensure_ascii=False, indent=2),
                                                 "utf-8")
    print("written to", out_dir)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
