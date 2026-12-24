"""Owner-only, bounded list synchronization without a second copy of memory text."""

import pytest
from fastapi.testclient import TestClient

from access_helpers import owner_client
from anima import Anima
from anima.server import create_app


@pytest.fixture()
def setup(tmp_path):
    with Anima.open(tmp_path / "data") as app, owner_client(
        app, base_url="http://localhost", headers={"X-Anima-Client": "test"}
    ) as c:
        yield app, c


def changes(c, **params):
    r = c.get("/api/memories/feed", params=params)
    assert r.status_code == 200, r.status_code
    return r.json()


def add(a, text):
    return a.memories.add(a.owner_id, a.global_namespace_id, text)


def test_feed_pages_only_return_changes_and_tombstones(setup):
    a, c = setup
    ids = [add(a, f"笔记 {i}") for i in range(5)]
    v = c.get("/api/memories/state").json()
    first = changes(c, limit=2)
    assert [r["id"] for r in first["items"]] == ids[:2]
    assert first["more"] and first["until"] == v["cursor"]
    a.memories.update(a.owner_id, ids[1], {"content": "更新笔记 1"})
    a.memories.set_locked(a.owner_id, ids[1], True)
    a.memories.delete(a.owner_id, ids[2])
    # A concurrent move out of the first window must be picked up by the next one.
    second = changes(c, after=first["cursor"], until=v["cursor"], limit=2)
    assert not second["more"] and second["cursor"] == v["cursor"]
    assert [r["id"] for r in second["items"]] == ids[3:]
    third = changes(c, after=second["cursor"])
    assert not third["more"]
    assert set(r["id"] for r in third["items"]) == {ids[1]}
    assert third["items"][0]["locked"] and third["items"][0]["content"] == "更新笔记 1"
    assert third["removed"] == [ids[2]]
    assert changes(c, after=third["cursor"])["items"] == []
    with a.db.tx() as db:
        db.execute("UPDATE memories SET deleted_at=NULL WHERE id=?", (ids[2],))
    assert changes(c, after=third["cursor"])["items"][0]["id"] == ids[2]


def test_owner_list_keeps_reading_changes_without_changing_edit_revision(setup):
    a, c = setup
    mid = add(a, "回忆")
    before = changes(c)
    a.souls.rehearse_memory(mid)
    changed = changes(c, after=before["cursor"])
    assert changed["items"][0]["id"] == mid
    assert changed["items"][0]["revision"] == before["items"][0]["revision"]
    assert changed["items"][0]["recall_count"] == 1
    assert c.get("/api/memories/feed?limit=2001").status_code == 422
    assert c.get("/api/memories/feed?after=-1").status_code == 422
    assert c.get("/api/memories/feed?after=5&until=2").status_code == 422


def test_purge_removes_feed_metadata_and_invalidates_stale_caches(setup):
    a, c = setup
    mid = add(a, "彻底删除")
    old = changes(c)
    a.memories.delete(a.owner_id, mid)
    rev = a.db.query_one("SELECT revision FROM memories WHERE id=?", (mid,))[0]
    result = c.post("/api/memories/batch", json={
        "action": "purge", "items": [{"id": mid, "revision": rev}], "permanent": True,
    })
    assert result.is_success, result.text
    state = c.get("/api/memories/state").json()
    assert state["epoch"] != old["epoch"]
    assert not a.db.query("SELECT * FROM memory_feed WHERE memory_id=?", (mid,))
    assert changes(c)["items"] == []


def test_unrelated_app_cannot_read_or_track_owner_feed(setup):
    a, _ = setup
    token = a.agents.issue_token(a.agents.create("Test")["id"])["token"]
    with TestClient(create_app(a), base_url="http://localhost") as c:
        assert c.get("/api/memories/feed").status_code == 401
        assert c.get("/api/memories/feed", headers={"Authorization": "Bearer " + token}).status_code == 403


def test_upgraded_feed_contains_existing_content(tmp_path, monkeypatch):
    from anima.core import db

    root = tmp_path / "v12"
    old = [m for m in db._migrations() if m[0] <= 12]
    with monkeypatch.context() as patch:
        patch.setattr(db, "_migrations", lambda: old)
        with Anima.open(root) as a:
            mid = add(a, "已保存")
    with Anima.open(root) as a, owner_client(a, base_url="http://localhost") as c:
        assert [row["id"] for row in changes(c)["items"]] == [mid]


def test_renaming_a_memory_owner_refreshes_joined_labels(setup):
    a, c = setup
    agent = a.agents.create("Blue", slug="sample")
    a.memories.add(a.owner_id, agent["namespace_id"], "集合地点")
    old = changes(c)
    assert old["items"][0]["owner_name"] == "Blue"
    a.agents.update(agent["id"], name="Green")
    new = changes(c)
    assert new["epoch"] != old["epoch"]
    assert new["items"][0]["owner_name"] == "Green"
    assert "Green" in new["items"][0]["namespace_title"]
    a.agents.update(agent["id"], name="Green")
    assert changes(c)["epoch"] == new["epoch"]
    with a.db.tx() as db:
        db.execute("UPDATE namespaces SET title=? WHERE id=?", ("归档", agent["namespace_id"]))
    assert changes(c)["epoch"] != new["epoch"]
    with a.db.tx() as db:
        db.execute("UPDATE principals SET display_name=? WHERE id=?", ("Lake", agent["id"]))
    assert changes(c)["epoch"] > new["epoch"] + 1
