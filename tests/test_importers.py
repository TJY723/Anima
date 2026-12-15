"""Chat importers: format parsing, speaker mapping, idempotent re-import, revert (scenario G)."""

import io
import json
import zipfile

import pytest

from anima import Anima
from anima.importers import ImportFormatError, parse
from anima.importers.base import detect, norm_time


def chatgpt_export() -> list:
    # One conversation where the user edited their first message: two branches, current_node picks the second.
    def node(nid, parent, children, role, parts, t, ctype="text", hidden=False):
        msg = {"id": nid, "author": {"role": role}, "create_time": t,
               "content": {"content_type": ctype, "parts": parts},
               "metadata": {"is_visually_hidden_from_conversation": hidden}}
        return {"id": nid, "message": msg, "parent": parent, "children": children}

    mapping = {
        "root": {"id": "root", "message": None, "parent": None, "children": ["sys"]},
        "sys": node("sys", "root", ["u1a", "u1b"], "system", [""], None, hidden=True),
        "u1a": node("u1a", "sys", ["a1a"], "user", ["旧问题"], 1700000000.0),
        "a1a": node("a1a", "u1a", [], "assistant", ["旧回答"], 1700000001.0),
        "u1b": node("u1b", "sys", ["tool"], "user", ["推荐一本关于雪的书", {"content_type": "image_asset_pointer"}],
                    1700000100.0, ctype="multimodal_text"),
        "tool": node("tool", "u1b", ["a1b"], "tool", ["搜索结果……"], 1700000101.0),
        "a1b": node("a1b", "tool", [], "assistant", ["可以读《雪国》。"], 1700000102.0),
    }
    return [{"title": "雪的书", "create_time": 1700000000.0, "mapping": mapping, "current_node": "a1b",
             "conversation_id": "conv-1"}]


def test_chatgpt_follows_current_branch_and_skips_tool_and_hidden():
    data = json.dumps(chatgpt_export()).encode()
    pf = parse(data, "conversations.json")
    assert pf.format == "chatgpt"
    [conv] = pf.conversations
    assert [(m.role_hint, m.content) for m in conv.messages] == [
        ("user", "推荐一本关于雪的书\n[图片]"), ("assistant", "可以读《雪国》。")]
    assert conv.messages[0].external_id == "u1b"
    assert conv.messages[0].occurred_at.startswith("2023-11-14T22:15:00")
    assert any("工具" in w for w in pf.warnings)


def test_chatgpt_zip_export():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("conversations.json", json.dumps(chatgpt_export()))
        z.writestr("chat.html", "<html></html>")
    pf = parse(buf.getvalue(), "export.zip")
    assert pf.format == "chatgpt" and pf.message_count == 2


def st_chat(extra_lines: int = 0) -> bytes:
    lines = [
        {"user_name": "旅人", "character_name": "星舟（演示）", "create_date": "2026-12-01@10h00m00s",
         "chat_metadata": {"integrity": "3f1c-demo"}},
        {"name": "星舟（演示）", "is_user": False, "send_date": "2026-12-01T02:00:00.000Z", "mes": "……你来了。", "extra": {}},
        {"name": "旅人", "is_user": True, "send_date": "2026-12-01T02:01:00.000Z", "mes": "嗯", "extra": {}},
        {"name": "旅人", "is_user": True, "send_date": "2026-12-01T02:01:00.000Z", "mes": "嗯", "extra": {}},
        {"name": "旁白", "is_user": False, "is_system": True, "send_date": "1764554500000", "mes": "窗外开始下雪。",
         "extra": {"type": "narrator"}},
    ]
    for i in range(extra_lines):
        lines.append({"name": "旅人", "is_user": True, "send_date": "2026-12-01@10h05m00s", "mes": f"追加 {i}"})
    return "\n".join(json.dumps(x, ensure_ascii=False) for x in lines).encode()


def test_sillytavern_unused_header_uses_file_name():
    # SillyTavern 1.19 writes user_name/character_name = "unused" (verified on a real chat file).
    lines = [{"user_name": "unused", "character_name": "unused", "chat_metadata": {"integrity": "x"}},
             {"name": "星舟", "is_user": False, "is_system": "", "send_date": "2026-12-02T07:29:57.503Z", "mes": "嗯"}]
    data = "\n".join(json.dumps(x, ensure_ascii=False) for x in lines).encode()
    pf = parse(data, "星舟 - 2026-12-02@00h29m03s429ms.jsonl")
    assert pf.conversations[0].title == "星舟 - 2026-12-02@00h29m03s429ms"


def test_sillytavern_jsonl():
    pf = parse(st_chat(), "星舟 - 2026-12-01.jsonl")
    assert pf.format == "sillytavern"
    [conv] = pf.conversations
    assert conv.key == "sillytavern:3f1c-demo" and conv.title == "星舟（演示）"
    assert [m.role_hint for m in conv.messages] == ["assistant", "user", "user", "system"]
    assert len({m.external_id for m in conv.messages}) == 4  # the two identical "嗯" stay distinct
    assert conv.messages[3].occurred_at == "2025-12-01T02:01:40.000+00:00"


@pytest.mark.parametrize("payload", [
    [{"role": "user", "content": "你好"}, {"role": "assistant", "content": "你好呀"}],
    {"title": "t", "messages": [{"speaker": "我", "text": "你好"}, {"speaker": "星舟", "text": "你好呀"}]},
    {"conversations": [{"id": "c1", "messages": [{"name": "我", "content": [{"text": "你好"}]},
                                                 {"name": "星舟", "content": "你好呀"}]}]},
])
def test_generic_json_shapes(payload):
    pf = parse(json.dumps(payload, ensure_ascii=False).encode(), "chat.json")
    assert pf.format == "json" and pf.message_count == 2
    assert pf.conversations[0].messages[0].content == "你好"


def test_text_lines_timestamps_and_continuation():
    text = ("聊天记录导出\n"
            "[2026-11-30 21:00] 我：今天下雪了\n"
            "星舟: ……嗯。\n"
            "我记得你说过，\n"
            "初雪要一起散步。\n"
            "注意：明天更冷\n")
    pf = parse(text.encode("gb18030"), "chat.txt")
    assert pf.format == "text" and pf.conversations[0].title == "chat"
    msgs = pf.conversations[0].messages
    assert [m.speaker for m in msgs] == ["我", "星舟", "注意"]
    assert msgs[1].content == "……嗯。\n我记得你说过，\n初雪要一起散步。"
    assert msgs[0].occurred_at is not None and msgs[1].occurred_at is None
    assert any("1 行" in w for w in pf.warnings)


def test_detect_and_errors():
    assert detect(b"a: b") == "text"
    with pytest.raises(ImportFormatError):
        parse(b"no speakers here", "x.txt")
    with pytest.raises(ImportFormatError):
        parse(b"{}", "x.json", "chatgpt")
    assert norm_time("2024-6-5 @14h 56m 50s 682ms") == "2024-06-05T14:56:50.682+00:00"
    assert norm_time(None) is None and norm_time("not a date") is None
    # ST's old "June 19, 2023 2:20pm" format is local time, like naive ISO strings.
    assert norm_time("December 1, 2026 10:05pm") == norm_time("2026-12-01T22:05:00")


def test_import_service_mapping_idempotency_and_revert(tmp_path):
    with Anima.open(tmp_path / "d") as jr:
        cid = jr.characters.create("星舟（演示）")
        preview = jr.imports.preview(st_chat(), "c.jsonl")
        assert preview["message_count"] == 4 and preview["already_imported"] == 0
        assert {s["name"]: s["suggested"] for s in preview["speakers"]} == {
            "旅人": "user", "星舟（演示）": "assistant", "旁白": "system"}

        r1 = jr.imports.run(st_chat(), "c.jsonl", character_id=cid, speaker_roles={"旁白": "skip"})
        assert (r1["inserted"], r1["duplicates"], r1["skipped"]) == (3, 0, 1)
        [session] = jr.events.list_sessions(character_id=cid)
        events = jr.events.list_events(session["id"])
        assert [e["content"] for e in events] == ["……你来了。", "嗯", "嗯"]
        assert events[0]["sender_principal_id"] == cid and events[1]["sender_principal_id"] == jr.owner_id

        # Same file again: nothing new. Longer version of the same chat: only the new lines.
        assert jr.imports.run(st_chat(), "c.jsonl", character_id=cid, speaker_roles={"旁白": "skip"})["inserted"] == 0
        assert jr.imports.preview(st_chat(2), "c.jsonl")["already_imported"] == 3  # 旁白 was skipped the first time
        r3 = jr.imports.run(st_chat(2), "renamed.jsonl", character_id=cid, speaker_roles={"旁白": "skip"})
        assert (r3["inserted"], r3["duplicates"]) == (2, 3)

        # Revert the first batch: its events go, the later batch's stay; re-import restores them.
        assert jr.events.revert_batch(r1["import_batch_id"]) == 3
        assert jr.events.count() == 2
        assert jr.imports.run(st_chat(), "c.jsonl", character_id=cid, speaker_roles={"旁白": "skip"})["inserted"] == 3
        batches = jr.events.list_batches()
        assert batches[-1]["reverted_at"] is not None and batches[-1]["live_events"] == 0


def test_text_merge_action_and_estimated_time(tmp_path):
    text = "我：明天见\n星舟：好\n注意：明天更冷\n".encode()
    with Anima.open(tmp_path / "d") as jr:
        r = jr.imports.run(text, "t.txt", speaker_roles={"注意": "merge"})
        assert r["inserted"] == 2
        [s] = jr.events.list_sessions()
        events = jr.events.list_events(s["id"])
        assert events[1]["content"] == "好\n注意：明天更冷"
        assert all(e["time_estimated"] == 1 for e in events)
        assert [e["role"] for e in events] == ["user", "assistant"]


def test_import_batches_are_newest_first_with_equal_millisecond_timestamps(tmp_path, monkeypatch):
    with Anima.open(tmp_path / "d") as jr:
        monkeypatch.setattr("anima.core.services.events.utcnow", lambda: "2026-01-01T00:00:00.000+00:00")
        first = jr.events.create_batch("text", "first.txt")
        second = jr.events.create_batch("text", "second.txt")
        third = jr.events.create_batch("text", "third.txt")
        jr.events.revert_batch(first)
        rows = jr.events.list_batches()
        assert [row["id"] for row in rows] == [third, second, first]
        assert rows[-1]["reverted_at"] is not None
