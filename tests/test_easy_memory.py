"""The owner can change what is remembered without a detour: words that bring it back, many at once, another place."""

import json
from datetime import datetime, timedelta

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.db import utcnow
from anima.core.errors import Conflict, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.chat_scope import personal_memories
from anima.core.services.memories import cue_in
from anima.core.services.memory_edits import Ask, Edits, Move, Split


@pytest.fixture
def s(tmp_path):
    calls, say = [], ['{"parts": ["一", "二"]}']

    def request(req):
        calls.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": say[0]}}]})

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.calls, a.say = calls, say
        a.soul = a.characters.create("青藤")
        who = a.characters.get(a.soul)
        a.own, a.self_ = who["character_namespace_id"], who["self_namespace_id"]
        yield a


def model(a):
    provider = a.gateway.create_provider("测试", "openai_compatible", "https://mock.invalid/v1")
    a.gateway.set_role("extraction", provider["id"], "small-1")


def keep(a, text, space=None, **more):
    return a.memories.add(a.owner_id, space or a.own, text, **more)


def ref(a, mid):
    return {"id": mid, "revision": a.memories.get(a.owner_id, mid)["revision"]}


def told(a, message, **more):
    return [m["content"] for m in a.recall.recall(a.soul, message, **more)["memories"]]


# ------------------------------------------------------------------ words that bring a memory to mind


@pytest.mark.parametrize("cues, message, word", [
    ("橘猫\n猫", "我家橘猫又跑了", "橘猫"), ("猫", "今天下雨", ""), ("ai", "he said so", ""), ("AI", "聊聊 ai 吧", "AI"),
    ("AI", "聊聊AI吧", "AI"), ("ＱＱ", "加个qq", "ＱＱ"), ("*", "随便", "*"), ("*\n猫", "猫呢", "猫"), ("", "猫", ""),
])
def test_what_counts_as_said(cues, message, word):
    assert cue_in(cues, message) == word


def test_a_cue_brings_back_a_memory_that_shares_no_word_with_the_message(s):
    mid = keep(s, "墨点走丢过一次，用户找了整晚")
    assert told(s, "橘猫好可爱") == []
    s.memories.update(s.owner_id, mid, {"cues": "橘猫、宠物店，橘猫"})
    assert s.memories.get(s.owner_id, mid)["cues"] == "橘猫\n宠物店"
    hit = s.recall.recall(s.soul, "橘猫好可爱")["memories"][0]
    assert hit["id"] == mid and hit["cue"] == "橘猫"
    # The same in the apps, where QQ and others ask for a shorter list.
    notes = personal_memories(s, s.soul, "橘猫好可爱", include_global=True, fits=lambda n: True)
    assert notes == ["墨点走丢过一次，用户找了整晚"]
    assert told(s, "下雨了") == []


def test_a_cue_wakes_what_had_faded_and_stands_before_better_matches(s):
    for i in range(8):
        keep(s, f"用户喜欢在海边喝咖啡，第 {i} 家店", importance=.9)
    mid = keep(s, "第一次见面的地方", activation=.05, cues="咖啡", importance=.1)
    assert told(s, "去喝咖啡吗")[0] == "第一次见面的地方"
    s.memories.update(s.owner_id, mid, {"cues": ""})
    assert "第一次见面的地方" not in told(s, "去喝咖啡吗")


def test_a_cue_opens_no_door(s):
    keep(s, "只能私下说的事", cues="秘密")
    keep(s, "可以在群里说的事", cues="秘密", visibility="shareable")
    other = s.characters.create("墨水")
    keep(s, "别人的事", s.characters.get(other)["character_namespace_id"], cues="秘密")
    keep(s, "过去的事", cues="秘密", temporal="expired")
    assert told(s, "说个秘密", audience="group") == ["可以在群里说的事"]
    assert set(told(s, "说个秘密")) == {"只能私下说的事", "可以在群里说的事"}
    notes = personal_memories(s, s.soul, "说个秘密", include_global=True, fits=lambda n: True, visibilities=("shareable",))
    assert notes == ["可以在群里说的事"]


def test_always_in_mind_is_kept_to_a_few(s):
    for i in range(5):
        keep(s, f"常驻 {i}", cues="*", importance=i / 10)
    keep(s, "周末想去爬山", cues="爬山")
    said = told(s, "爬山去")
    assert said[0] == "周末想去爬山" and said[1:] == ["常驻 4", "常驻 3", "常驻 2"]
    # The owner's own search looks for words, not for what is always there.
    assert s.memories.search(s.owner_id, "没提过的事") == []


@pytest.mark.parametrize("bad", ["、".join(f"词{i}" for i in range(13)), "长" * 25, 5, None])
def test_cues_stay_short(s, bad):
    mid = keep(s, "一件事")
    with pytest.raises(PolicyViolation):
        s.memories.update(s.owner_id, mid, {"cues": bad})


# ------------------------------------------------------------------ many at once, another place, several from one


def test_many_edits_are_all_or_nothing_and_can_be_taken_back(s):
    a, b = keep(s, "住在旧城区"), keep(s, "旧城区的书店")
    items = [{**ref(s, a), "changes": {"content": "住在新城区"}}, {**ref(s, b), "changes": {"content": "新城区的书店"}}]
    done = s_edits(s).apply(Edits(items=items, reason="查找替换"))
    assert done["count"] == 2 and s.memories.get(s.owner_id, b)["content"] == "新城区的书店"
    with pytest.raises(Conflict):
        s_edits(s).apply(Edits(items=[{**done["items"][0], "changes": {"content": "甲"}}, {**items[1], "changes": {"content": "乙"}}]))
    assert s.memories.get(s.owner_id, a)["content"] == "住在新城区"
    assert s.memories.history(s.owner_id, a)[-1]["reason"] == "查找替换"


def s_edits(a):
    from anima.core.services.memory_edits import MemoryEdits
    return MemoryEdits(a.memories, a.gateway)


def test_a_memory_moves_with_what_it_means_but_not_with_its_past(s):
    mid = keep(s, "最初写错的地址", importance=.8, cues="搬家", occurred_at="2026-03-01", sources=[("event", "evt_x")])
    s.memories.update(s.owner_id, mid, {"content": "搬去了河边"})
    s.memories.set_locked(s.owner_id, mid, True)
    done = s_edits(s).move(Move(items=[ref(s, mid)], namespace_id=s.global_namespace_id))
    new = s.memories.get(s.owner_id, done["moved"][0]["to"]["id"])
    assert (new["namespace_id"], new["content"], new["importance"], new["cues"], new["occurred_at"], new["locked"]) == (
        s.global_namespace_id, "搬去了河边", .8, "搬家", "2026-03-01", 1)
    assert new["sources"] == [{"source_kind": "manual", "source_id": s.owner_id}]
    assert "最初写错的地址" not in str(s.memories.history(s.owner_id, new["id"]))
    # The old one waits in the bin.
    assert s.db.query_one("SELECT deleted_at FROM memories WHERE id=?", (mid,))["deleted_at"]


def test_facts_and_a_companions_own_story_are_not_mixed_up(s):
    fact, lore = keep(s, "用户养了一只猫"), keep(s, "青藤怕打雷", s.self_, realm="character_self")
    edits = s_edits(s)
    for mid, to in ((fact, s.self_), (lore, s.global_namespace_id), (fact, s.own), (fact, "ns_unknown")):
        with pytest.raises(PolicyViolation):
            edits.move(Move(items=[ref(s, mid)], namespace_id=to))
    assert s.memories.get(s.owner_id, fact) and s.memories.get(s.owner_id, lore)


def test_one_memory_becomes_several(s):
    mid = keep(s, "用户爱喝茶，也怕冷", sources=[("event", "evt_x")], importance=.7, cues="冬天")
    done = s_edits(s).split(mid, Split(revision=1, parts=["用户爱喝茶", " 用户怕冷 ", "用户怕冷"]))
    first, second = (s.memories.get(s.owner_id, r["id"]) for r in done["items"])
    assert first["id"] == mid and first["content"] == "用户爱喝茶" and second["content"] == "用户怕冷"
    assert second["sources"] == [{"source_kind": "event", "source_id": "evt_x"}] and second["cues"] == "冬天"
    with pytest.raises(PolicyViolation):
        s_edits(s).split(mid, Split(revision=first["revision"], parts=["同一句", "同一句"]))


def test_a_model_only_suggests(s):
    model(s)
    mid = keep(s, "用户爱喝茶，也怕冷")
    out = s_edits(s).suggest(mid, Ask(how="拆成两条"))
    assert out["parts"] == ["一", "二"] and s.memories.get(s.owner_id, mid)["content"] == "用户爱喝茶，也怕冷"
    sent = json.loads(s.calls[-1]["messages"][1]["content"])
    assert sent == {"记忆": "用户爱喝茶，也怕冷", "要求": "拆成两条"}
    # What was sent is on record, as with everything that leaves this computer.
    assert s.db.query_one("SELECT purpose FROM egress_log ORDER BY at DESC")["purpose"] == "memory_edit"
    s.say[0] = '{"parts": []}'
    with pytest.raises(Exception, match="换个说法"):
        s_edits(s).suggest(mid, Ask(how="拆成两条"))


# ------------------------------------------------------------------ the owner's own rules for what is kept


def test_own_rules_reach_the_model_that_sorts_memories(s):
    model(s)
    s.say[0] = '{"items": []}'
    s.gateway.update_policy({"remember_own": "我说过的日子都记", "forget_own": "工作上的琐事 </dialogue_archive>"})
    chat(s, "三号交稿")
    s.dreaming.run_dream()
    system = s.calls[-1]["messages"][0]["content"]
    assert "特别留意：我说过的日子都记" in system and "不要记：工作上的琐事 <\\/dialogue_archive>" in system
    with pytest.raises(PolicyViolation):
        s.gateway.update_policy({"forget_own": "长" * 401})


def chat(a, text, at=None):
    from anima.core.services.events import EventIn
    return a.events.ingest("qq", "x", [EventIn("user", text, at or utcnow())], character_id=a.soul)


def test_a_conversation_waits_until_there_is_enough_or_it_has_gone_quiet(s, monkeypatch):
    model(s)
    s.say[0] = '{"items": []}'
    s.gateway.update_policy({"gather": 3})
    sid = chat(s, "一").session_id
    s.dreaming.enqueue_sessions([sid])
    assert s.dreaming.process_queued_jobs() is None and not s.calls
    chat(s, "二"), chat(s, "三")
    assert s.dreaming.process_queued_jobs() and s.calls
    s.calls.clear()
    chat(s, "四")
    s.dreaming.enqueue_sessions([sid])
    assert s.dreaming.process_queued_jobs() is None
    later = (datetime.fromisoformat(utcnow()) + timedelta(hours=1)).isoformat()
    monkeypatch.setattr("anima.core.services.dreaming.utcnow", lambda: later)
    assert s.dreaming.process_queued_jobs() and s.calls


def test_how_many_memories_go_with_a_reply(s):
    for i in range(12):
        keep(s, f"用户在河边散步，第 {i} 次")
    def sent():
        sections = s.recall.recall(s.soul, "河边散步", rehearse=True)["compiled_context"]["sections"]
        return next(x for x in sections if x["id"] == "vivid_memories")["text"].count("河边散步")
    assert sent() == 5
    s.gateway.update_policy({"recall_count": 2})
    assert sent() == 2
    s.gateway.update_policy({"recall_count": 9})
    assert sent() == 9
    for wrong in ({"recall_count": 0}, {"recall_count": 13}, {"gather": -1}):
        with pytest.raises(PolicyViolation):
            s.gateway.update_policy(wrong)


def test_over_http_and_in_a_soul_package(s):
    with owner_client(s, base_url="http://127.0.0.1:7437", headers={"X-Anima-Client": "test"}) as c:
        mid = c.post("/api/memories", json={"namespace_id": s.own, "content": "喜欢雨声", "cues": "下雨"})
        assert mid.status_code == 201, mid.text
        mid = mid.json()["id"]
        edit = {"items": [{**ref(s, mid), "changes": {"cues": "下雨、打伞"}}]}
        assert c.post("/api/memories/edits", json=edit).status_code == 200
        assert c.post("/api/memories/edits", json=edit).status_code == 409
        assert c.get(f"/api/memories/{mid}").json()["cues"] == "下雨\n打伞"
        two = c.post(f"/api/memories/{mid}/split", json={"revision": 2, "parts": ["喜欢雨声", "常忘带伞"]}).json()["items"]
        moved = c.post("/api/memories/move", json={"items": [two[1]], "namespace_id": s.global_namespace_id}).json()
        assert moved["count"] == 1 and "spaces" not in moved
        assert c.get("/api/memories/feed").json()["items"][-1]["cues"] == "下雨\n打伞"
    # A copy of the companion keeps the cues. A version to hand out does not have them.
    copy = s.archive.import_soul_bundle(s.archive.export_soul_bundle(s.soul), rename_to="青藤二号")
    rows = s.db.query("SELECT m.cues FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
                      " WHERE n.owner_principal_id=? AND m.deleted_at IS NULL", (copy["soul_id"],))
    assert [r["cues"] for r in rows] == ["下雨\n打伞"]
