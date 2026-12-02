import json

from jiurecall.formats.sillytavern import card as cardmod
from jiurecall.formats.sillytavern import png
from jiurecall.formats.sillytavern.worldbook import LoreEntry, parse_world, to_character_book, to_st_world

V2_WITH_UNKNOWN = {
    "spec": "chara_card_v2", "spec_version": "2.0",
    "data": {
        "name": "测试角色", "description": "描述", "personality": "温柔", "scenario": "", "first_mes": "你好",
        "mes_example": "", "creator_notes": "", "system_prompt": "", "post_history_instructions": "",
        "alternate_greetings": ["嗨"], "tags": ["测试"], "creator": "someone", "character_version": "1",
        "nickname": "小测",                                  # V3 field we don't model
        "extensions": {"talkativeness": "0.7", "regex_scripts": [{"findRegex": "x"}], "some_tool": {"a": 1}},
    },
}


def test_json_round_trip_preserves_unknown_fields():
    c = cardmod.parse(json.dumps(V2_WITH_UNKNOWN, ensure_ascii=False))
    v2, v3 = cardmod.build(c)
    assert v2["data"]["nickname"] == "小测"
    assert v2["data"]["extensions"]["regex_scripts"] == [{"findRegex": "x"}]
    assert v2["data"]["extensions"]["some_tool"] == {"a": 1}
    assert v2["data"]["extensions"]["talkativeness"] == "0.7"
    assert v3["spec"] == "chara_card_v3" and v3["data"]["name"] == "测试角色"
    again = cardmod.parse(v2)
    assert again.persona == c.persona and again.other_data == c.other_data


def test_png_contains_both_chunks_and_ccv3_wins():
    c = cardmod.parse(V2_WITH_UNKNOWN)
    blob = cardmod.to_png(c)
    keys = [body.split(b"\x00", 1)[0] for t, body in png.read_chunks(blob) if t == b"tEXt"]
    assert keys == [b"chara", b"ccv3"]
    assert json.loads(png.read_card_text(blob))["spec"] == "chara_card_v3"
    # re-embedding replaces instead of duplicating
    blob2 = png.embed_card(blob, '{"spec":"chara_card_v2","data":{"name":"x"}}', None)
    keys2 = [body.split(b"\x00", 1)[0] for t, body in png.read_chunks(blob2) if t == b"tEXt"]
    assert keys2 == [b"chara"]


def test_v1_and_jiurecall_fields():
    c = cardmod.parse({"name": "旧卡", "description": "d", "creatorcomment": "n", "tags": "a, b"})
    assert c.persona["creator_notes"] == "n" and c.persona["tags"] == ["a", "b"]
    c.persona.update(speaking_style="简短、冷静", background="生于北方")
    v2, _ = cardmod.build(c, character_id="chr_X")
    assert "【背景】" in v2["data"]["description"] and "【说话方式】" in v2["data"]["personality"]
    back = cardmod.parse(v2)
    assert back.persona["speaking_style"] == "简短、冷静"
    assert v2["data"]["extensions"]["jiurecall"]["character_id"] == "chr_X"


ENTRIES = [
    LoreEntry("核心画像", "用户是一名大学生，喜欢安静。", constant=True, position="before_char", order=10,
              memory_ids=["mem_1"]),
    LoreEntry("雪夜约定", "每年初雪一起散步。", keys=["初雪", "约定"], secondary_keys=["冬天"], logic="and_any",
              position="at_depth", depth=2, group="约定"),
]


def test_world_file_and_character_book_round_trip():
    world = to_st_world(ENTRIES)
    assert set(world["entries"]) == {"0", "1"}
    e1 = world["entries"]["1"]
    assert e1["key"] == ["初雪", "约定"] and e1["position"] == 4 and e1["depth"] == 2 and e1["selective"]
    assert world["entries"]["0"]["constant"] is True and world["entries"]["0"]["position"] == 0
    parsed = parse_world(world)
    assert [(p.title, p.position, p.depth, p.memory_ids) for p in parsed] == \
        [("核心画像", "before_char", 4, ["mem_1"]), ("雪夜约定", "at_depth", 2, [])]

    book = to_character_book(ENTRIES, name="依依的记忆")
    b1 = book["entries"][1]
    assert b1["keys"] == ["初雪", "约定"] and b1["insertion_order"] == 100 and b1["extensions"]["position"] == 4
    parsed_book = parse_world(book)
    assert [(p.title, p.position) for p in parsed_book] == [("核心画像", "before_char"), ("雪夜约定", "at_depth")]
