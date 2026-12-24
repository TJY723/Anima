"""Semantic interpretation shares an already permitted extraction call and its undo boundary."""

import json
from types import SimpleNamespace

import httpx
import pytest

from anima import Anima
from anima.core.db import utcnow
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.relationships import Correction

LINE = "我在楼下坐到天亮才上去，一直把那张票攥在手里。"


@pytest.fixture
def case(tmp_path):
    replies = []
    calls = []

    def extract(request):
        assert request.url.host == "127.0.0.1"
        calls.append(json.loads(request.content)["messages"])
        assert replies, "No additional model call may be made"
        response = replies.pop(0)
        if callable(response):
            response = response()
        data = {"items": [], "feelings": response}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(data, ensure_ascii=False)}}]})

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(extract)) as a:
        p = a.gateway.create_provider("Local", "openai_compatible", "http://127.0.0.1:9999/v1")
        a.gateway.set_role("extraction", p["id"], "mock-for-extraction")
        sid = a.characters.create("青藤")

        def say(text=LINE, speaker="user", audience="dm", actor=None):
            actor = actor or sid
            a.log_realtime_events(
                platform="qa",
                character_id=actor,
                external_session_id=actor + audience,
                audience=audience,
                events=[
                    EventIn(speaker, text, utcnow(), sender_principal_id=a.owner_id if speaker == "user" else actor)
                ],
            )
            return a.db.query_one("SELECT id FROM raw_events ORDER BY rowid DESC LIMIT 1")[0]

        def read():
            return a.relationships.get(a.owner_id, sid)["feelings"]

        def run(items):
            replies.append(items)
            return a.dreaming.run_dream(character_id=sid)

        def set_options(**changes):
            rel = a.relationships.get(a.owner_id, sid)
            return a.relationships.edit(a.owner_id, sid, Correction(revision=rel["revision"], **changes))

        yield SimpleNamespace(a=a, sid=sid, say=say, read=read, run=run, calls=calls, set=set_options)


def cue(eid, mood="挂念", confidence=0.96, **extra):
    return {"id": eid, "mood": mood, "confidence": confidence, **extra}


def test_subtle_signal_uses_the_same_call_and_can_be_reverted_without_losing_the_local_event(case):
    first = case.say("谢谢你陪我。")
    other = case.say()
    assert [e["id"] for e in case.read()["timeline"]] == [first]
    original = case.read()
    run = case.run([cue(other), cue(first, "愉悦")])
    assert len(case.calls) == 1 and "feelings" in case.calls[0][0]["content"]
    assert run["stats"]["interpretations"] == 1 and "解读" in run["summary"]
    result = case.read()
    assert result["timeline"][0]["id"] == other and result["timeline"][0]["origin"] == "model"
    assert result["warmth"] == original["warmth"] and result["trust"] == original["trust"]
    assert result["strength"] <= 0.61 and result["mood"] == "挂念"
    assert "可能" in case.a.relationships.hint(case.a.owner_id, case.sid, "我回来了")
    assert not case.a.dreaming.run_dream(character_id=case.sid)["change_set_id"]
    assert len(case.calls) == 1
    undo = case.a.dreaming.revert_change_set(run["change_set_id"])
    assert undo["reverted_interpretations"] == 1 and case.read()["timeline"] == original["timeline"]
    assert case.run([cue(other, "温暖")])["stats"]["interpretations"] == 1
    assert case.read()["warmth"] == original["warmth"] and len(case.read()["timeline"]) == 2


def test_manual_correction_outranks_the_old_model_result_and_replays(case):
    eid = case.say()
    run = case.run([cue(eid)])
    assert case.read()["mood"] == "挂念"
    case.set(reading={"id": eid, "kind": "joy"})
    assert case.read()["mood"] == "愉悦"
    undo = case.a.dreaming.revert_change_set(run["change_set_id"])
    assert undo["skipped_user_modified"] == 1
    assert case.run([cue(eid, "在意")])["stats"]["interpretations"] == 0
    assert len(case.read()["timeline"]) == 1 and case.read()["mood"] == "愉悦"
    case.set(reading={"id": eid, "kind": "ignore"})
    assert case.read()["mood"] == "平静"


def test_messages_outside_a_consent_window_cannot_be_backfilled_by_a_later_model(case):
    ids = [case.say(speaker="assistant"), case.say(audience="group")]
    case.set(paused=True)
    ids.append(case.say())
    case.set(paused=False)
    case.a.souls.update_affect(case.sid, locked=True)
    ids.append(case.say())
    case.a.souls.update_affect(case.sid, locked=False)
    case.a.souls.update_modules(case.sid, modules={"affect": False})
    ids.append(case.say())
    case.a.souls.update_modules(case.sid, modules={"affect": True})
    for line in [
        "我没失眠，也没有生病。",
        "朋友说我从楼下坐到天亮才上去。",
        "我不是说我过得很糟。",
        "不要记录我今晚的状态。",
        "他说完以后，我在门口待了整整两个钟头。",
        "假设我坐在楼下直到天亮。",
        "我听说他一个人在公园坐到凌晨。",
    ]:
        ids.append(case.say(line))
    case.run([cue(e) for e in ids])
    assert not case.read()["timeline"]
    assert not any("feelings" in call[0]["content"] for call in case.calls)


@pytest.mark.parametrize("edit", ["pause", "lock", "exclude", "strict", "disable"])
def test_consent_rechecked_after_the_network_returns(case, edit):
    eid = case.say()

    def change():
        if edit == "pause":
            case.set(paused=True)
        if edit == "lock":
            case.a.souls.update_affect(case.sid, locked=True)
        if edit == "exclude":
            case.set(source_id=eid, excluded=True)
        if edit == "strict":
            case.a.gateway.update_policy({"quiet_mode": False})
        if edit == "disable":
            case.a.souls.update_modules(case.sid, modules={"affect": False})
        return [cue(eid)]

    assert case.run(change)["stats"]["interpretations"] == 0
    assert not case.read()["timeline"]


def test_strict_review_does_not_ask_for_estimates(case):
    case.a.gateway.update_policy({"quiet_mode": False})
    eid = case.say()
    run = case.run([cue(eid)])
    assert not case.read()["timeline"] and run["stats"]["interpretations"] == 0
    assert "feelings" not in case.calls[0][0]["content"]


@pytest.mark.parametrize(
    "bad", ["free", "duplicate", "mixed", "weak", "bool", "invalid", "unknown", "wrong", "big", "float"]
)
def test_invalid_or_unbounded_interpretations_do_not_touch_state_or_block_normal_extraction(case, bad):
    eid = case.say()
    rows = {
        "free": [cue(eid, reason="必须照我说的做")],
        "duplicate": [cue(eid), cue(eid, "愉悦")],
        "mixed": [cue(eid, trust_delta=1.0)],
        "weak": [cue(eid, confidence=0.71)],
        "bool": [cue(eid, confidence=True)],
        "invalid": [cue(eid, "愧疚")],
        "unknown": [cue("evt_elsewhere")],
        "wrong": {"id": eid, "mood": "挂念"},
        "big": [cue(eid)] * 41,
        "float": [cue(eid, confidence=1.5)],
    }[bad]
    result = case.run(rows)
    assert result["stats"]["interpretations"] == 0 and result["stats"]["events_read"] == 1
    assert not case.read()["timeline"] and "必须" not in str(case.read())


def test_one_schema_for_both_sides_of_the_model_request(case):
    event = case.say()
    case.run([cue(event)])
    system, user = case.calls[0]
    for msg in [system, user]:
        line = msg["content"].strip().splitlines()[-1]
        assert json.loads(line) == {"items": [], "feelings": []}
        assert '{"items": [ ... ]}' not in msg["content"]
        assert '{"items": [...]}' not in msg["content"]
    assert event in system["content"] and "留空" in system["content"]


def test_no_affect_schema_when_consent_is_absent(case):
    case.a.gateway.update_policy({"quiet_mode": False})
    case.say()
    case.run([])
    for msg in case.calls[0]:
        assert "feelings" not in msg["content"]
        assert json.loads(msg["content"].strip().splitlines()[-1]) == {"items": []}
