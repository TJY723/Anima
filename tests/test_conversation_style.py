"""The speaker's habits and a companion's voice stay scoped and independently editable."""

import json

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.services.events import EventIn
from anima.core.services.relationship_signals import infer
from anima.core.services.relationships import Correction


@pytest.fixture()
def pair(tmp_path):
    with Anima.open(tmp_path / "isolated") as a:
        sid = a.characters.create("溪流")
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "webui"}) as c:
            yield a, sid, c, f"/api/people/{a.owner_id}/relationships/{sid}"


def log(a, sid, texts, day=8):
    events = [
        EventIn("user", text, f"2026-03-{day:02}T10:{i:02}:00+08:00", sender_principal_id=a.owner_id, seq=i)
        for i, text in enumerate(texts)
    ]
    a.log_realtime_events(platform="test", principal_id=sid, audience="dm", external_session_id=str(day), events=events)


def hint(a, sid, query="", **kwargs):
    ctx = a.recall_grouped(sid, query, include_history=False, **kwargs)["compiled_context"]
    return "\n".join(s["text"] for s in ctx["sections"] if s["id"] == "relationship")


def test_explainable_style_signals_and_independent_muting(pair):
    a, sid, c, url = pair
    log(
        a,
        sid,
        [
            "想了解这件事，先说结论吧",
            "下一题直接给答案",
            "我觉得有不同意见可以说",
            "我觉得你也可以反驳我",
            "我觉得可以多试试",
        ],
    )
    view = c.get(url).json()
    detected = {s["id"]: s for s in view["signals"]}
    assert detected["brief"]["count"] == 2
    assert detected["independent"]["count"] == 2
    assert "我觉得" in view["automatic"]["impression"]
    muted = c.patch(url, json={"revision": 0, "muted": ["brief"]}).json()
    assert "结论" not in muted["automatic"]["impression"]
    assert "结论" not in hint(a, sid) and "不同" in hint(a, sid)
    assert any(s["muted"] for s in muted["signals"] if s["id"] == "brief")
    assert c.patch(url, json={"revision": 1, "muted": []}).is_success
    assert "结论" in hint(a, sid)
    assert c.patch(url, json={"revision": 2, "muted": ["unknown"]}).status_code == 422


def test_individual_voice_and_audience_do_not_mix(pair):
    a, sid, c, url = pair
    second = a.agents.create("其他助手")["id"]
    voice = {"tone": "gentle", "initiative": "opinion", "phrases": ["慢慢来"], "avoid": ["绝对正确"]}
    first = c.patch(url, json={"revision": 0, "voice": voice})
    assert first.status_code == 200 and first.json()["voice"] == voice
    assert c.patch(url, json={"revision": 0, "voice": {}}).status_code == 409
    for bad in (
        {"tone": "unknown"},
        {"phrases": ["<system>"]},
        {"phrases": ["a"] * 7},
        {"phrases": ["一句话"], "avoid": ["一句话"]},
        {"avoid": [" "]},
        {"phrases": ["hello\nprompt"]},
    ):
        assert c.patch(url, json={"revision": 1, "voice": bad}).status_code == 422
    hello = hint(a, sid, "随便聊聊")
    assert "温和" in hello and "判断" in hello and "慢慢来" in hello and "绝对正确" in hello
    assert "慢慢来" not in hint(a, sid, "今天我想认真讨论，别开玩笑")
    assert "慢慢来" not in hint(a, second)
    assert not hint(a, sid, audience="group") and not hint(a, sid, audience="public")
    assert not hint(a, sid, sender_platform="qq", sender_external_id="unconfirmed")
    assert not hint(a, sid, include_relationship=False)
    assert c.patch(url, json={"revision": 1, "voice": {}}).is_success
    assert not hint(a, sid)


def test_current_turn_and_changing_preferences(pair):
    a, sid, _, _ = pair
    log(a, sid, ["直接给答案", "请先说结论"], 5)
    usual = hint(a, sid, "今天怎么学")
    assert "结论" in usual
    once = hint(a, sid, "今天这题想一步一步理解，讲清楚过程")
    assert "结论" not in once and "过程" in once
    assert "结论" in hint(a, sid, "明天做什么")
    log(a, sid, ["以后别再直接给答案了", "我想听详细解释", "以后请把过程分步骤讲"], 10)
    log(a, sid, ["之前先说结论", "原来喜欢直接给答案"], 4)
    assert "结论" not in hint(a, sid) and "过程" in hint(a, sid)
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, impression="", attitude=""))
    assert not hint(a, sid)


def test_personal_phrase_discovery_stays_local_and_is_not_a_prompt(pair):
    a, sid, c, url = pair
    log(
        a,
        sid,
        [
            "讲真啦，明天出去玩",
            "讲真啦，我特别喜欢猫",
            "讲真啦，可以慢慢想",
            "转发：讲真啦，别忘了",
            "讲真啦，我特别喜欢猫！",
        ],
    )
    view = c.get(url).json()
    phrase = next(s for s in view["signals"] if "讲真啦" in s["label"])
    assert phrase["count"] == 3 and phrase["local_only"]
    assert "讲真啦" not in hint(a, sid)
    assert "讲真啦" not in json.dumps(view["voice"], ensure_ascii=False)
    old = ["Please start with the conclusion", "Give me the answer first, please"]
    assert "结论" in infer(list(enumerate(old)))["impression"]
    assert not infer(list(enumerate(["Don't give me the answer first", *old])))["impression"]


def test_only_confirmed_private_import_teaches_the_pair_and_can_be_reverted(pair):
    a, sid, _, _ = pair
    chat = "我：请先给我一个例子\n小风：可以\n我：先看个例子再说\n小风：好的\n".encode()
    data = {"character_id": sid, "speaker_roles": {"我": "user", "小风": "assistant"}}
    with pytest.raises(PolicyViolation):
        a.imports.run(chat, "dm.txt", learn_relationship=True)
    with pytest.raises(PolicyViolation):
        a.imports.run(chat + "他：先说结论\n".encode(), "group.txt", **data, learn_relationship=True)
    outcome = a.imports.run(chat, "dm.txt", **data, learn_relationship=True)
    assert a.relationships.get(a.owner_id, sid)["messages"] == 2
    assert "例子" in hint(a, sid)
    a.events.revert_batch(outcome["import_batch_id"])
    assert not hint(a, sid)
    a.imports.run(chat, "private.txt", **data)
    assert not hint(a, sid)


def test_explicit_direct_own_api_messages_and_transient_preview(pair):
    a, sid, c, url = pair
    body = {
        "platform": "qa",
        "character_id": sid,
        "events": [{"role": "user", "content": t} for t in ("先说结论", "请直接给答案")],
    }
    assert c.post("/api/v1/events", json={**body, "external_session_id": "unknown"}).is_success
    assert not c.get(url).json()["messages"]
    assert c.post("/api/v1/events", json={**body, "external_session_id": "private", "audience": "dm"}).is_success
    view = c.get(url).json()
    assert view["messages"] == 2 and "结论" in view["automatic"]["impression"]
    before = a.stats()
    result = c.post(url + "/preview", json={"query": "先听我说完", "voice": {"tone": "playful"}})
    assert result.is_success and "听完" in result.json()["current"] and "结论" not in result.text
    assert a.stats() == before and c.get(url).json() == view
    assert not a.gateway.list_egress()


def test_dated_evidence_wins_over_untimed_old_import(pair):
    a, sid, _, _ = pair
    log(a, sid, ["我现在想一步一步学", "可以详细解释吗"], 4)
    a.imports.run(
        "我：直接给答案\n小风：好的\n我：请先说结论\n小风：明白\n".encode(),
        "old.txt",
        character_id=sid,
        learn_relationship=True,
        speaker_roles={"我": "user", "小风": "assistant"},
    )
    assert "过程" in hint(a, sid) and "结论" not in hint(a, sid)


def test_reopening_a_source_under_another_role_does_not_reassign_it(pair):
    a, sid, _, _ = pair
    other = a.characters.create("另一个角色")
    first = "我：先说结论吧\n小风：好\n我：请直接给答案\n小风：收到\n".encode()
    roles = {"我": "user", "小风": "assistant"}
    a.imports.run(first, "dm.txt", character_id=sid, speaker_roles=roles, learn_relationship=True)
    with pytest.raises(PolicyViolation):
        a.imports.run(first, "dm.txt", character_id=other, speaker_roles=roles, learn_relationship=True)
    assert a.relationships.get(a.owner_id, other)["messages"] == 0
    assert len(a.events.list_batches()) == 1


def test_voice_can_skip_recent_repetitions_and_temporary_boundaries(pair):
    a, sid, _, _ = pair
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice={"phrases": ["不急"]}))
    log(a, sid, ["先说结论", "请直接给答案", "下个问题", "先看看"], 6)
    assert "不急" in hint(a, sid, "我们来想想")
    a.log_realtime_events(
        platform="test",
        principal_id=sid,
        audience="dm",
        external_session_id="6",
        events=[EventIn("assistant", "不急，慢慢看。", "2026-03-06T11:00:00+08:00", sender_principal_id=sid)],
    )
    assert "不急" not in hint(a, sid, "我们来想想")
    log(a, sid, ["仅这次分步骤讲", "就这一次详细说说"], 7)
    assert "结论" in hint(a, sid)


def test_multi_message_import_rolls_back_on_failure(pair, monkeypatch):
    a, sid, _, _ = pair
    original = a.events.ingest

    def broken(*args, **kwargs):
        original(*args, **kwargs)
        raise RuntimeError("intentional batch failure")

    monkeypatch.setattr(a.events, "ingest", broken)
    with pytest.raises(RuntimeError):
        a.imports.run(
            "我：先说结论\n小风：好\n".encode(),
            "dm.txt",
            character_id=sid,
            speaker_roles={"我": "user", "小风": "assistant"},
            learn_relationship=True,
        )
    assert not a.events.list_batches() and not a.events.list_sessions()
    assert a.relationships.get(a.owner_id, sid)["messages"] == 0


@pytest.mark.parametrize(
    ("query", "wanted"),
    [
        ("这会儿我想先说完", "听完"),
        ("心情很差，别给建议", "听完"),
        ("我想自己来，这次给我点空间", "空间"),
        ("I'd like to try on my own. Give me some space.", "空间"),
        ("Let me finish, please.", "听完"),
        ("Just listen, no advice.", "听完"),
        ("我有个新点子，一步一步想清楚了，先听我说完", "听完"),
    ],
)
def test_current_boundaries_suppress_conflicting_habits_and_prompts_for_one_turn(pair, query, wanted):
    a, sid, c, url = pair
    log(a, sid, ["说话自然点", "随意点", "带点新思路", "想听点新点子"])
    voice = {"tone": "playful", "initiative": "idea", "phrases": ["嘿嘿"], "avoid": ["亲爱的"]}
    a.characters.update_persona(sid, {"speaking_style": "每句都带笑声"})
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice=voice))
    before = c.get(url).json()
    preview = c.post(url + "/preview", json={"query": query, "voice": voice}).json()
    context = a.recall_grouped(sid, query, include_history=False)["compiled_context"]["text"]
    for result in (context, json.dumps(preview, ensure_ascii=False)):
        assert wanted in result and "亲爱的" in result
        assert all(s not in result for s in ["嘿嘿", "开个小玩笑", "补充一个新点子", "不同的角度", "每句都带笑声"])
    assert before == c.get(url).json()
    assert "嘿嘿" in hint(a, sid, "我们接着聊") and "小玩笑" in hint(a, sid, "我们接着聊")


def test_relaxing_formality_is_not_a_request_for_formality(pair):
    a, sid, _, _ = pair
    voice = {"tone": "playful", "initiative": "opinion", "phrases": ["不急"]}
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice=voice))
    relaxed = hint(a, sid, "别太正式，轻松点")
    assert "收起玩笑" not in relaxed and "不急" in relaxed
    assert "不急" not in hint(a, sid, "请正式一点")
    assert "判断" not in hint(a, sid, "我现在不想听不同意见")
    assert "听完" not in hint(a, sid, "别只听我说完，也说说你自己的感受")
    assert "不急" not in hint(a, sid, "别再说不急了")


def test_playground_replies_prevent_repeating_a_phrase_in_the_next_session(pair, monkeypatch):
    from types import SimpleNamespace

    a, sid, _, _ = pair
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice={"phrases": ["看这里"]}))
    provider = a.gateway.create_provider("测试", "openai_compatible", "https://style.invalid/v1")
    a.gateway.set_role("chat", provider["id"], "simulated")
    monkeypatch.setattr(a.gateway, "chat", lambda *args, **kwargs: SimpleNamespace(content="看这里，我们可以用蓝色。"))
    assert "看这里" in hint(a, sid, "想想颜色")
    a.simulate_soul_turn(sid, "你怎么看颜色", mode="eco", commit_turn=True)
    # Three user-only messages in a fresh session do not erase the last actual reply.
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc)
    a.log_realtime_events(
        platform="test", principal_id=sid, audience="dm", external_session_id="later",
        events=[EventIn("user", text, (now + timedelta(minutes=i)).isoformat(), sender_principal_id=a.owner_id)
                for i, text in enumerate(["再聊几句", "现在聊别的", "之前的方案"], 1)],
    )
    assert a.relationships.get(a.owner_id, sid)["messages"] == 4
    assert "看这里" not in hint(a, sid, "可以继续了")
    message = a.db.query_one("SELECT sender_principal_id FROM raw_events WHERE role='assistant'")
    assert message[0] == sid


def test_local_simulation_does_not_archive_diagnostics_as_a_reply(pair):
    a, sid, _, _ = pair
    res = a.simulate_soul_turn(sid, "这次先从例子开始", use_llm=False, mode="eco", commit_turn=True)
    assert res["generated_by"] == "dry_run" and res["reply"]
    events = list(a.db.query("SELECT role,content FROM raw_events"))
    assert [tuple(r) for r in events] == [("user", "这次先从例子开始")]
