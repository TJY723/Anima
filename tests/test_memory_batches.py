"""Atomic owner edits, rejection of stale selections, and recoverable removal."""

import json

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.secrets import MemorySecretStore


@pytest.fixture()
def owner(tmp_path):
    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore()) as a:
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
            yield a, c


def add(c, namespace, text, **kwargs):
    result = c.post("/api/memories", json={"namespace_id": namespace, "content": text, **kwargs})
    assert result.status_code == 201
    return result.json()


def select(*items):
    return [{"id": row["id"], "revision": row["revision"]} for row in items]


def apply(c, action, *items, **extra):
    return c.post("/api/memories/batch", json={"items": select(*items), "action": action, **extra})


def test_no_stale_digests_after_raw_or_automated_edits(owner):
    a, c = owner
    reader = a.agents.create("Reader", share_global=True)["id"]
    mem = add(c, a.global_namespace_id, "不会遗留的青色短句")
    a.digests.refresh("global", "snapshot", use_llm=False)
    assert "青色短句" in json.dumps(a.recall_grouped(reader, ""), ensure_ascii=False)
    a.memories.delete(a.owner_id, mem["id"])
    assert "青色短句" not in json.dumps(a.recall_grouped(reader, ""), ensure_ascii=False)
    assert "青色短句" not in json.dumps(a.digests.list_all(), ensure_ascii=False)


def test_every_selected_item_commits_or_none_do(owner):
    a, c = owner
    x = add(c, a.global_namespace_id, "第一条偏好")
    y = add(c, a.global_namespace_id, "自动推测", epistemic="ai_inferred")
    assert apply(c, "pin", x, y).status_code == 422
    assert not a.memories.get(a.owner_id, x["id"])["pinned"]
    assert a.memories.get(a.owner_id, x["id"])["revision"] == x["revision"]
    assert apply(c, "trash", x, x).status_code == 422
    assert apply(c, "lock", x, y).is_success
    assert apply(c, "trash", x, y).status_code == 409
    assert all(m["locked"] for m in c.get("/api/memories").json())
    fresh = c.get("/api/memories").json()
    assert apply(c, "unlock", *fresh).is_success
    assert apply(c, "expire", *c.get("/api/memories").json()).is_success
    assert not a.memories.search(a.owner_id, "第一条偏好")
    assert len(a.memories.history(a.owner_id, x["id"])) == 2


def test_trash_survives_restart_and_purge_is_explicit(tmp_path):
    path = tmp_path / "db"
    with Anima.open(path) as a, owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        items = [add(c, a.global_namespace_id, text) for text in ("湖蓝展签", "红色卡片")]
        assert apply(c, "purge", *items, permanent=True).status_code == 409
        assert apply(c, "trash", *items).json()["count"] == 2
        assert not a.memories.search(a.owner_id, "卡片")
    with Anima.open(path) as a, owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        trash = c.get("/api/memories/trash").json()
        assert len(trash) == 2
        restore, discard = sorted(trash, key=lambda m: m["content"])
        assert apply(c, "restore", restore).is_success
        assert apply(c, "restore", restore).status_code == 409
        assert a.memories.search(a.owner_id, restore["content"])[0]["id"] == restore["id"]
        assert apply(c, "purge", discard).status_code == 422
        assert apply(c, "purge", discard, permanent=True).is_success
        assert not c.get("/api/memories/trash").json()
        assert not a.db.query("SELECT 1 FROM memories WHERE id=?", (discard["id"],))
        assert not a.db.query("SELECT 1 FROM memory_versions WHERE memory_id=?", (discard["id"],))
        assert not a.db.query("SELECT 1 FROM memory_sources WHERE memory_id=?", (discard["id"],))
        assert not a.db.query("SELECT 1 FROM memories_fts WHERE memories_fts MATCH ?", (discard["content"],))
        assert not a.db.query("PRAGMA foreign_key_check")


def test_merge_keeps_provenance_and_never_widens_visibility(owner):
    a, c = owner
    ns = a.global_namespace_id
    x = add(c, ns, "出行喜欢靠窗坐", visibility="public")
    y = add(c, ns, "短途更喜欢窗边", visibility="private")
    z = add(c, a.agents.create("Private")["namespace_id"], "第三条偏好")
    assert apply(c, "merge", x, z, content="不应跨空间合并").status_code == 422
    assert apply(c, "merge", x, y, content="短途偏好靠窗座位").is_success
    new = c.get("/api/memories/" + x["id"]).json()
    assert new["visibility"] == "private" and new["content"] == "短途偏好靠窗座位"
    assert len(new["history"]) == 2 and new["history"][0]["snapshot"]["content"] == x["content"]
    assert any(ref["source_kind"] == "memory" and ref["source_id"] == y["id"] for ref in new["sources"])
    assert c.get("/api/memories/trash").json()[0]["id"] == y["id"]
    assert "短途偏好" not in a.recall_grouped(a.owner_id, "短途", audience="group")["compiled_context"]["text"]
    assert new["can_unmerge"]
    assert apply(c, "unmerge", new).is_success
    assert not c.get("/api/memories/trash").json()
    original = c.get("/api/memories/" + x["id"]).json()
    assert original["content"] == x["content"] and original["visibility"] == "public"
    assert original["sources"] == x["sources"] and not original["can_unmerge"]
    assert a.memories.get(a.owner_id, y["id"])["content"] == y["content"]


def test_empty_and_malformed_updates_never_damage_records(owner):
    a, c = owner
    data = add(c, a.global_namespace_id, "原来保存的内容")
    path = "/api/memories/" + data["id"]
    for edits in ({"content": "  "}, {"visibility": "outside"}, {"importance": -1}, {"activation": {}},
                  {"realm": None}, {"namespace_id": "unknown"}, {}, {"content": []}, {"pinned": "false"}):
        assert c.patch(path, json={"changes": edits}).status_code == 422
    assert c.get(path).json()["content"] == data["content"]
    app = a.agents.create("Other")
    with pytest.raises(PolicyViolation):
        a.memories.add(a.owner_id, app["namespace_id"], "替代", supersedes_id=data["id"])
    assert a.memories.get(a.owner_id, data["id"])["temporal"] == "timeless"


def test_content_edits_invalidate_vectors_and_stale_versions(owner):
    a, c = owner
    mem = add(c, a.global_namespace_id, "湖蓝展签")
    with a.db.tx() as db:
        db.execute("INSERT INTO embeddings VALUES ('memory',?,'local',1,?,'abc','2026-01-01')", (mem["id"], bytes(4)))
    uri = "/api/memories/" + mem["id"]
    r = c.patch(uri, json={"changes": {"content": "浅蓝展签"}, "revision": mem["revision"]})
    assert r.is_success and r.json()["revision"] > mem["revision"]
    assert not a.db.query("SELECT * FROM embeddings")
    assert c.patch(uri, json={"changes": {"content": "过时文本"}, "revision": mem["revision"]}).status_code == 409
    assert not a.memories.search(a.owner_id, "过时文本")
    assert c.get(uri).json()["content"] == "浅蓝展签"

def test_revision_monitor_only_reports_committed_changes(owner):
    a, c = owner

    def version():
        return c.get("/api/memories/state").json()["version"]

    before = version()
    x = add(c, a.global_namespace_id, "白天使用浅色模式")
    y = add(c, a.global_namespace_id, "推测", epistemic="speculative")
    active = version()
    assert active > before
    assert apply(c, "pin", x, y).status_code == 422
    assert version() == active
    a.memories.update(a.owner_id, x["id"], {"content": "白天仍使用浅色模式"})
    assert version() > active


def test_recent_access_only_reports_returned_rows(owner):
    a, c = owner
    agent = a.agents.create("Reader", share_global=True)["id"]
    x = add(c, a.global_namespace_id, "喜爱薄荷叶")
    y = add(c, a.global_namespace_id, "喜爱薄荷曲奇")
    hit = a.recall_grouped(agent, "薄荷", limit=1)["memories"][0]["id"]
    for row in (x, y):
        recent = c.get("/api/memories/" + row["id"]).json()["recent_access"]
        assert len(recent) == int(row["id"] == hit)
    standing = a.recall_grouped(agent, "", limit=1)["memories"][0]
    assert c.get("/api/memories/" + standing["id"]).json()["recent_access"][0]["name"] == "Reader"


def test_unlabeled_documents_stay_out_of_shared_context(owner):
    a, _ = owner
    reader = a.agents.create("Reader")["id"]
    collection = a.knowledge.create_collection("Notes")
    a.permissions.grant_collection(reader, collection["id"], read=True)
    a.knowledge.ingest_bytes("私有笔记", "彩纸草图用月光纸".encode(), filename="demo.md",
                             collection_ids=[collection["id"]])
    assert a.recall_grouped(reader, "彩纸草图")["knowledge"]
    for audience in ("group", "public"):
        result = a.recall_grouped(reader, "彩纸草图", audience=audience)
        assert not result["knowledge"] and "月光纸" not in json.dumps(result, ensure_ascii=False)
