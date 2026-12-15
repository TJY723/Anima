"""Local-only timeline search, speaker attribution and precise source navigation."""

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.services.events import EventIn

NOW = "2026-01-01T00:00:00.000+00:00"


@pytest.fixture()
def pair(tmp_path):
    with Anima.open(tmp_path / "d") as a:
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as client:
            yield a, client


def test_import_counts_use_batch_index_and_skip_unrelated_messages(pair):
    a, _ = pair
    plan = a.db.query("EXPLAIN QUERY PLAN SELECT count(*) FROM raw_events WHERE import_batch_id=?", ("abc",))
    assert any("raw_events_batch" in r["detail"] for r in plan)
    first = a.imports.run("我：早安\nA：天气不错".encode(), "test.txt")
    a.imports.run("我：早安\nA：天气不错".encode(), "another.txt")
    assert [b["live_events"] for b in a.events.list_batches()] == [0, 2]
    a.events.revert_batch(first["import_batch_id"])
    assert [b["live_events"] for b in a.events.list_batches()] == [0, 0]


def test_deep_link_past_first_thousand_sessions_and_two_thousand_messages(pair):
    a, c = pair
    sid = a.events.ingest("sample", "oldest", [
        EventIn("user", f"第{i}轮", NOW, external_event_id=f"row-{i}", seq=i, sender_principal_id=a.owner_id)
        for i in range(2010)
    ], title="下雪那天").session_id
    for i in range(1001):
        a.events.ingest("sample", f"filler{i}", [EventIn("assistant", f"后续消息{i}", NOW)])
    listing = c.post("/api/timeline", json={"offset": 1000, "limit": 50}).json()
    assert listing["total"] == 1002 and len(listing["items"]) == 2
    assert listing["items"][-1]["id"] == sid
    focused = c.post("/api/timeline", json={"session_id": sid}).json()
    assert focused["total"] == 1 and focused["items"][0]["event_count"] == 2010
    found = c.post("/api/timeline", json={"q": "第2005轮"}).json()
    [hit] = found["items"]
    assert hit["id"] == sid and "第2005轮" in hit["snippet"]
    assert "external_session_id" not in hit and "sender_principal_id" not in hit
    page = c.get(f"/api/sessions/{sid}/window", params={"anchor": hit["event_id"], "limit": 40}).json()
    assert page["offset"] == 2000 and len(page["events"]) == 10 and page["total"] == 2010
    assert page["events"][5]["id"] == hit["event_id"] and page["events"][5]["speaker"] == "我"
    assert a.events.list_events(sid, offset=2005, limit=1)[0]["content"] == "第2005轮"
    other = listing["items"][0]["id"]
    assert c.get(f"/api/sessions/{other}/window", params={"anchor": hit["event_id"]}).status_code == 404
    assert c.get("/api/sessions/missing/window").status_code == 404
    assert not a.gateway.list_egress()


def test_literal_message_or_title_search_filters_and_ties(pair):
    a, c = pair
    cid = a.characters.create("微光")
    data = "我：今天看海 #1\n微光：下面讲原理\n我：喜欢这个 50%_ 的例子\n微光：第二段也去看海\n".encode()
    result = a.imports.run(data, "第一节.txt", character_id=cid)
    a.imports.run("我：去看海吧\n助手：今晚去灯塔".encode(), "第二节.txt")

    def find(q, **options):
        r = c.post("/api/timeline", json={"q": q, **options})
        assert r.is_success
        return r.json()

    assert find("看海")["total"] == 3
    hits = find("看海", character_id=cid)
    assert hits["total"] == 2 and hits["items"][0]["snippet"] == "第二段也去看海"
    assert find("看海", unassigned=True)["total"] == 1
    assert find("第一节")["items"][0]["event_id"] is None
    assert find("看海", limit=1, offset=1)["items"][0]["event_id"] == find("看海")["items"][1]["event_id"]
    assert find("50%_")["total"] == 1
    assert find('" OR *')["total"] == find("%_x")["total"] == 0
    for invalid in [{"q": "x" * 257}, {"offset": -1}, {"limit": 101}, {"q": "\x00bad"}]:
        assert c.post("/api/timeline", json=invalid).status_code == 422
    a.events.revert_batch(result["import_batch_id"])
    assert find("看海")["total"] == 1 and find("第一节")["total"] == 0


def test_friend_and_unknown_senders_are_never_labeled_owner_or_exposed_to_apps(pair):
    a, c = pair
    agent = a.agents.create("记录助手", share_global=False, platform="qq")["id"]
    auth = {"Authorization": "Bearer " + a.agents.issue_token(agent)["token"]}
    person = a.people.save("阿北")["id"]
    a.people.link(person, "qq", "fake-ext-friend")
    body = {"platform": "qq", "audience": "group", "external_session_id": "shared",
            "events": [{"content": "今天去看海吗", "sender_external_id": "fake-ext-friend"},
                       {"content": "晚点去", "sender_external_id": "unknown"},
                       {"role": "assistant", "content": "天气如何"}]}
    response = c.post("/api/v1/events", json=body, headers=auth)
    assert response.is_success
    sid = response.json()["session_id"]
    url = f"/api/sessions/{sid}/window"
    page = c.get(url)
    assert [e["speaker"] for e in page.json()["events"]] == ["阿北", "未识别的发言人", "记录助手"]
    assert not any(e["mine"] for e in page.json()["events"])
    assert "fake-ext-friend" not in page.text and "sender_principal_id" not in page.text
    assert c.post("/api/timeline", json={}, headers=auth).status_code == c.get(url, headers=auth).status_code == 403
    assert not a.recall.search_history(agent, "今天去看海吗")
    snippet = a.recall.search_history(a.owner_id, "今天去看海吗")[0]["snippet"]
    assert "阿北：" in snippet and "我：" not in snippet
    assert not a.gateway.list_egress()
