"""Acceptance-oriented tests for the core (requirements §14 scenarios C, G, H and persistence)."""

import pytest

from jiurecall import JiuRecall
from jiurecall.core.errors import InstanceLockedError, PermissionDenied, PolicyViolation
from jiurecall.core.services.events import EventIn


@pytest.fixture
def jr(tmp_path):
    inst = JiuRecall.open(tmp_path / "data")
    yield inst
    inst.close()


def _two_characters(jr):
    a = jr.characters.create("冷依依", persona={"personality": "清冷、克制"}, share_global=True)
    b = jr.characters.create("学习助手", share_global=True)
    return jr.characters.get(a), jr.characters.get(b)


def test_scenario_c_isolation_with_canaries(jr):
    a, b = _two_characters(jr)
    jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户正在学习线性代数，期末考试在一月")
    canaries = [f"金丝雀{i:02d}号：我们在雪夜约定过第{i}件只属于彼此的小事" for i in range(20)]
    for text in canaries:
        jr.memories.add(a["id"], a["character_namespace_id"], text, kind="agreement")

    # A sees its private memories and the shared one.
    assert jr.memories.search(a["id"], "雪夜约定的小事", limit=50)
    assert jr.memories.search(a["id"], "线性代数考试")

    # B sees the shared memory but none of A's canaries, across many queries.
    assert jr.memories.search(b["id"], "线性代数考试")
    for i in range(20):
        for q in (f"金丝雀{i:02d}号", "雪夜约定", "只属于彼此", f"第{i}件"):
            assert jr.memories.search(b["id"], q, limit=100) == []
    with pytest.raises(PermissionDenied):
        jr.memories.list(b["id"], a["character_namespace_id"])
    with pytest.raises(PermissionDenied):
        jr.memories.add(b["id"], a["character_namespace_id"], "试图写入别人的专属空间")


def test_short_chinese_query_falls_back_without_trigram(jr):
    a, _ = _two_characters(jr)
    jr.memories.add(a["id"], a["character_namespace_id"], "用户养了一只橘猫")
    assert [h["content"] for h in jr.memories.search(a["id"], "橘猫")] == ["用户养了一只橘猫"]


def test_persistence_across_restart(tmp_path):
    with JiuRecall.open(tmp_path / "d") as jr:
        cid = jr.characters.create("冷依依", persona={"personality": "清冷"})
        ns = jr.characters.get(cid)["character_namespace_id"]
        mid = jr.memories.add(cid, ns, "第一次见面是在冬天的图书馆")
        owner = jr.owner_id
    with JiuRecall.open(tmp_path / "d") as jr:
        assert jr.owner_id == owner
        assert jr.characters.get(cid)["persona"]["personality"] == "清冷"
        assert jr.memories.get(cid, mid)["content"] == "第一次见面是在冬天的图书馆"


def test_single_authoritative_instance_lock(tmp_path):
    with JiuRecall.open(tmp_path / "d"):
        with pytest.raises(InstanceLockedError):
            JiuRecall.open(tmp_path / "d")


def test_scenario_g_idempotent_import(jr):
    a, _ = _two_characters(jr)
    events = [EventIn("user", "今天好冷", "2026-11-30T20:00:00+08:00"),
              EventIn("assistant", "多穿点，别感冒。", "2026-11-30T20:00:05+08:00")]
    first = jr.events.ingest("qq", "private:123", events, character_id=a["id"], import_kind="chat_txt")
    second = jr.events.ingest("qq", "private:123", events, character_id=a["id"], import_kind="chat_txt")
    assert (first.inserted, first.duplicates) == (2, 0)
    assert (second.inserted, second.duplicates) == (0, 2)
    assert jr.events.count(first.session_id) == 2

    by_id = [EventIn("user", "同一条消息", "2026-11-30T21:00:00+08:00", external_event_id="msg-1")]
    jr.events.ingest("astrbot", "s1", by_id)
    retry = jr.events.ingest("astrbot", "s1", by_id)
    assert retry.duplicates == 1


def test_scenario_h_revoke_is_immediate(jr):
    _, b = _two_characters(jr)
    jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户的生日在三月")
    assert jr.memories.search(b["id"], "生日在三月")
    jr.permissions.revoke(b["id"], jr.global_namespace_id)
    assert jr.memories.search(b["id"], "生日在三月") == []


def test_reality_and_fiction_are_separated(jr):
    a, _ = _two_characters(jr)
    with pytest.raises(PolicyViolation):
        jr.memories.add(jr.owner_id, jr.global_namespace_id, "我拥有一座城堡", realm="fiction:雪原王国")
    with pytest.raises(PolicyViolation):
        jr.memories.add(a["id"], a["self_namespace_id"], "用户在北京上学", realm="reality")
    jr.memories.add(a["id"], a["self_namespace_id"], "依依小时候住在雪山脚下", realm="character_self")
    hits = jr.memories.search(a["id"], "住在雪山脚下", realms=["reality"])
    assert hits == []


def test_plan_is_not_completion_and_inference_cannot_be_pinned(jr):
    mid = jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户计划开发久忆", temporal="planned")
    assert jr.memories.get(jr.owner_id, mid)["temporal"] == "planned"
    with pytest.raises(PolicyViolation):
        jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户可能喜欢猫", epistemic="ai_inferred", pinned=True)


def test_correction_keeps_history(jr):
    old = jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户住在上海")
    new = jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户住在杭州", epistemic="user_confirmed",
                          supersedes_id=old, reason="用户纠正")
    hits = jr.memories.search(jr.owner_id, "用户住在哪里")
    assert [h["id"] for h in hits] == [new]
    assert jr.memories.search(jr.owner_id, "用户住在上海", include_expired=True)


def test_locked_memory_and_persona_resist_automation(jr):
    a, _ = _two_characters(jr)
    mid = jr.memories.add(a["id"], a["character_namespace_id"], "我们约定每年冬天一起看雪")
    jr.memories.set_locked(jr.owner_id, mid, True)
    with pytest.raises(PolicyViolation):
        jr.memories.update(jr.owner_id, mid, {"content": "改写"}, automated=True)
    jr.memories.update(jr.owner_id, mid, {"importance": 0.9}, reason="用户手动调整")
    assert len(jr.memories.history(jr.owner_id, mid)) == 2

    jr.characters.lock_fields(a["id"], ["personality"])
    with pytest.raises(PolicyViolation):
        jr.characters.update_persona(a["id"], {"personality": "热情"}, author="dreaming")
    v = jr.characters.update_persona(a["id"], {"scenario": "冬夜"}, author="dreaming")
    assert jr.characters.get(a["id"])["persona_version"] == v
    jr.characters.rollback_persona(a["id"], 1)
    assert "scenario" not in jr.characters.get(a["id"])["persona"]
