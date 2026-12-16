"""Reading or correcting old evidence must not be limited to the current screen."""

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.db import utcnow
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn


@pytest.fixture
def scene(tmp_path):
    with Anima.open(tmp_path / "case", secret_store=MemorySecretStore()) as a:
        sid = a.characters.create("岚")
        stamp = utcnow()

        def record(*texts):
            a.log_realtime_events(
                platform="local",
                character_id=sid,
                external_session_id="conversation",
                audience="dm",
                events=[
                    EventIn("user", msg, stamp, sender_principal_id=a.owner_id, external_event_id=str(msg))
                    for msg in texts
                ],
            )

        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as client:
            yield a, sid, record, client, f"/api/people/{a.owner_id}/relationships/{sid}"


def test_an_old_promise_survives_a_busy_chat_with_many_greetings(scene):
    a, sid, record, client, path = scene
    record("约好明天一起写这个项目。", "我如约把项目交给你了。", "我昨晚失眠了。")
    initial = client.get(path).json()["feelings"]
    assert initial["trust"] > 0.62
    for i in range(6):
        record(*(f"我回来啦，第{i * 90 + n}次。" for n in range(90)))
    view = client.get(path).raise_for_status().json()["feelings"]
    assert view["trust"] == initial["trust"] and view["pending"]["topic"] == "sleep"
    assert len(view["timeline"]) == 12 and view["more"]
    # Retention and the decision to bring a subject up again are separate.
    assert "睡眠" not in a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "睡眠" in a.relationships.hint(a.owner_id, sid, "上次的事还记得吗？")


def test_earlier_records_are_owner_only_and_use_a_stable_cursor_even_after_another_arrival(scene):
    a, sid, record, client, path = scene
    record(*(f"我昨晚又失眠了，第{n}天。" for n in range(26)))
    view = client.get(path).json()
    f = view["feelings"]
    assert f["more"] and len(f["timeline"]) == 12
    assert {"care", "joy", "apology", "repair", "uncertain"} <= f["choices"].keys()
    assert f["choices"]["joy"]["mood"] == "愉悦"
    record("我好开心，刚才的事情终于做完了。")
    earlier = path + "/moments"
    last = f["timeline"][-1]["id"]
    auth = {"Authorization": "Bearer " + a.agents.issue_token(sid)["token"]}
    assert client.get(earlier, params={"before": last}, headers=auth).status_code in (401, 403)
    second = client.get(earlier, params={"before": last}).raise_for_status().json()
    oldest = client.get(earlier, params={"before": second["timeline"][-1]["id"]}).raise_for_status().json()
    combined = f["timeline"] + second["timeline"] + oldest["timeline"]
    assert len(set(e["id"] for e in combined)) == len(combined) == 26 and not oldest["more"]
    assert all("失眠" in e["excerpt"] for e in combined)
    other = a.characters.create("风")
    assert client.get(earlier.replace(sid, other), params={"before": last}).status_code == 404
    assert client.get(earlier, params={"before": "not-a-row"}).status_code == 404
    eid = combined[-1]["id"]
    assert client.patch(path, json={"revision": view["revision"], "reading": {"id": eid, "kind": "ignore"}}).is_success
    updated = client.get(earlier, params={"before": second["timeline"][-1]["id"]}).json()
    assert updated["timeline"][-1]["ignored"]
    assert client.get(earlier, params={"before": last}).json()["revision"] == view["revision"] + 1


def test_private_mood_path_tracks_only_actual_changes_including_after_reinterpretation(scene):
    _, _, record, client, path = scene
    record("我今天又没睡好。", "我回来了。", "我又回来了。")
    view = client.get(path).json()
    before = view["feelings"]
    assert [p["mood"] for p in before["trajectory"]] == ["挂念"]
    assert len(before["timeline"]) == 3
    assert all(set(p) == {"mood", "at"} for p in before["trajectory"])
    record("我们和好了。", "我考上了。", "我考上了，太好了！")
    after = client.get(path).json()["feelings"]
    assert [p["mood"] for p in after["trajectory"]] == ["挂念", "释然", "愉悦"]
    entry = next(e for e in after["timeline"] if e["kind"] == "repair")
    edited = client.patch(path, json={"revision": 0, "reading": {"id": entry["id"], "kind": "ignore"}})
    assert [p["mood"] for p in edited.json()["feelings"]["trajectory"]] == ["挂念", "愉悦"]
