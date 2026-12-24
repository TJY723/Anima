"""Black-box relationship progress through real ingest, owner management and provider-free recall."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn


def offline(request):
    raise AssertionError("This path must not require a model")


@pytest.fixture
def a(tmp_path):
    with Anima.open(
        tmp_path / "sample", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)
    ) as core:
        yield core


def say(a, sid, text, *, who=None, hours=0, at=None, audience="dm", event_id=None, role="user", sender=None):
    who = who or a.owner_id
    stamp = (at or datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="microseconds")
    data = EventIn(role, text, stamp, sender_principal_id=sender or who, external_event_id=event_id)
    return a.log_realtime_events(
        platform="qq",
        external_session_id=f"{sid}/{who}/{audience}",
        audience=audience,
        character_id=sid,
        events=[data],
        separate_senders=who != a.owner_id,
    )


def feelings(a, sid, who=None):
    row = a.relationships.get(who or a.owner_id, sid)
    assert "feelings" in row, "A private relationship needs its own visible, reversible state"
    return row["feelings"]


def test_state_moves_on_first_turn_per_person_and_character_without_a_provider(a):
    sid, other = a.characters.create("东岸"), a.characters.create("西岸")
    p = a.people.save("同行者")["id"]
    say(a, sid, "今天我有些失眠，天亮才睡着。", event_id="001")
    assert a.souls.get_soul(sid)["affect"]["mood"] == "挂念"
    origin = feelings(a, sid)
    assert origin["mood"] == "挂念" and origin["trust"] == 0.62 and origin["warmth"] == 0.60
    assert say(a, sid, "重试一条失眠消息", event_id="001")["duplicates"] == 1
    say(a, sid, "我终于考上了！", who=p)
    say(a, other, "我们和好了。")
    assert feelings(a, sid, p)["mood"] == "愉悦"
    assert feelings(a, sid, p)["warmth"] < origin["warmth"]
    assert feelings(a, other)["mood"] == "释然"
    assert feelings(a, sid)["mood"] == "挂念"
    assert len(feelings(a, sid)["timeline"]) == 1
    assert not a.gateway.list_egress()


def test_late_arrivals_do_not_undo_a_repair_and_a_temporary_mood_cools(a):
    sid = a.characters.create("东岸")
    say(a, sid, "你明明说好来接我，我等你一晚上也没来。", hours=7)
    say(a, sid, "对不起，我刚才没说清楚。", hours=4)
    first = feelings(a, sid)
    assert first["pending"]["kind"] == "repair"
    assert first["mood"] == "动容"
    say(a, sid, "我们已经和好了。", hours=1)
    say(a, sid, "我真的讨厌你。", hours=5)
    restored = feelings(a, sid)
    assert restored["pending"] is None
    assert restored["mood"] == "释然"
    assert restored["trust"] == first["trust"]
    assert [row["kind"] for row in restored["timeline"]] == ["repair", "apology", "friction", "miss"]
    quiet = a.characters.create("西岸")
    say(a, quiet, "我讨厌你。", hours=6 * 24)
    assert feelings(a, quiet)["mood"] == "平静"
    assert feelings(a, quiet)["timeline"][0]["kind"] == "friction"
    assert feelings(a, quiet)["trust"] == 0.62


def test_recovery_separates_topics_and_clears_past_concern(a):
    sid = a.characters.create("东岸")
    say(a, sid, "我失眠了，最近好累。", hours=26)
    assert feelings(a, sid)["pending"]["kind"] == "care"
    say(a, sid, "这段代码的问题已经解决了。", hours=2)
    assert feelings(a, sid)["pending"]["kind"] == "care"
    say(a, sid, "昨晚终于睡了个好觉！")
    assert feelings(a, sid)["mood"] == "释然" and not feelings(a, sid)["pending"]
    assert feelings(a, sid)["trust"] == 0.62


def test_expectation_is_not_entitlement_and_silence_is_not_rejection(a):
    sid = a.characters.create("溪")
    say(a, sid, "我们说好了，明天一起把项目文档写完。", hours=76)
    overdue = feelings(a, sid)
    assert overdue["pending"]["kind"] == "plan"
    assert overdue["pending"]["status"] == "overdue"
    assert overdue["mood"] not in ("低落", "失落") and overdue["trust"] == 0.62
    say(a, sid, "我回来了。", hours=3)
    assert feelings(a, sid)["pending"]["status"] == "overdue"
    say(a, sid, "如约带来了写好的项目文档。")
    final = feelings(a, sid)
    assert final["pending"] is None and final["mood"] == "欣慰" and final["trust"] > 0.62
    assert a.souls.get_soul(sid)["affect"]["trust"] == final["trust"]
    for i in range(10):
        say(a, sid, f"第{i + 1}次说我如约带来了写好的项目文档。")
    assert feelings(a, sid)["trust"] == final["trust"]


def test_kindness_does_not_stack_forever_or_raise_trust(a):
    sid = a.characters.create("溪")
    for i in range(13):
        say(a, sid, f"谢谢你陪我，第{i}次看晚霞。")
    after = feelings(a, sid)
    assert 0.60 < after["warmth"] <= 0.64
    assert after["trust"] == 0.62
    assert len(after["timeline"]) <= 12


def test_new_opinion_is_explainable_ignorable_and_reversible(a):
    sid = a.characters.create("弦")
    p = a.people.save("同行者")["id"]
    say(a, sid, "我最近又失眠了。")
    event = feelings(a, sid)["timeline"][0]
    assert event["kind"] == "care" and "失眠" in event["excerpt"]
    owner = f"/api/people/{a.owner_id}/relationships/{sid}"
    friend = f"/api/people/{p}/relationships/{sid}"
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:

        def patch(revision, kind, path=owner):
            return c.patch(path, json={"revision": revision, "reading": {"id": event["id"], "kind": kind}})

        assert patch(0, "ignore", friend).status_code == 404
        assert patch(0, "echo fake instructions").status_code == 422
        ignored = patch(0, "ignore").raise_for_status().json()
        assert ignored["feelings"]["mood"] == "平静" and ignored["messages"] == 1
        assert ignored["feelings"]["timeline"][0]["ignored"]
        assert patch(0, "joy").status_code == 409
        edited = patch(1, "joy").raise_for_status().json()
        assert edited["feelings"]["mood"] == "愉悦"
        assert edited["feelings"]["timeline"][0]["original"] == "care"
        restored = patch(2, "auto").raise_for_status().json()
        assert restored["feelings"]["mood"] == "挂念"
        skip = c.patch(owner, json={"revision": 3, "source_id": event["id"], "excluded": True})
        assert skip.raise_for_status().json()["feelings"]["mood"] == "平静"
        assert a.souls.get_soul(sid)["affect"]["mood"] == "平静"
        assert c.patch(owner, json={"revision": 4, "source_id": event["id"], "excluded": False}).is_success
        assert a.souls.get_soul(sid)["affect"]["mood"] == "挂念"


def test_missing_consent_and_non_private_traffic_never_creates_an_event(a):
    sid = a.characters.create("溪")
    for audience in ["public", "group", None]:
        say(a, sid, "我很难过。", audience=audience)
    say(a, sid, "谢谢你陪我。", role="assistant", sender=sid)
    assert not feelings(a, sid)["timeline"]
    a.souls.update_modules(sid, preset="memory_only")
    say(a, sid, "我失眠了")
    assert not feelings(a, sid)["enabled"]
    a.souls.update_modules(sid, preset="full_soul")
    assert not feelings(a, sid)["timeline"]
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:
        path = f"/api/people/{a.owner_id}/relationships/{sid}"
        res = c.patch(path, json={"revision": 0, "paused": True}).raise_for_status().json()
        say(a, sid, "你让我白等了一晚上。")
        assert c.patch(path, json={"revision": res["revision"], "paused": False}).is_success
    assert not feelings(a, sid)["timeline"]


def test_manual_affect_and_lock_are_preserved_without_exposing_them_to_a_friend(a):
    sid = a.characters.create("溪")
    person = a.people.save("访客")["id"]
    say(a, sid, "我好累。")
    assert a.souls.get_soul(sid)["affect"]["mood"] == "挂念"
    fixed = a.souls.update_affect(sid, mood="温暖", mood_note="仅留给自己", locked=True, warmth=0.82)
    say(a, sid, "这次我失眠了。")
    assert a.souls.get_soul(sid)["affect"] == fixed["affect"]
    assert feelings(a, sid)["locked"] and feelings(a, sid)["mood"] == "温暖"
    assert "仅留给自己" not in str(feelings(a, sid, person))
    a.souls.update_affect(sid, locked=False)
    assert feelings(a, sid)["mood"] == "温暖"
    say(a, sid, "我好难过。")
    assert feelings(a, sid)["mood"] == "挂念"
    assert feelings(a, sid)["warmth"] == 0.82


def test_event_log_survives_restart_without_reviewing_the_same_text_twice(tmp_path):
    root = tmp_path / "new"
    with Anima.open(root, secret_store=MemorySecretStore()) as core:
        sid = core.characters.create("舟")
        say(core, sid, "谢谢你陪我，真的很温暖。", event_id="q1")
        initial = feelings(core, sid)
    with Anima.open(root, secret_store=MemorySecretStore()) as core:
        say(core, sid, "谢谢你陪我，真的很温暖。", event_id="q1")
        current = feelings(core, sid)
        assert current["warmth"] == initial["warmth"] > 0.60
        assert len(current["timeline"]) == 1
        assert not core.db.query("PRAGMA foreign_key_check")
