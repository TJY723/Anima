"""REST API over a real core instance: guards, characters, memories, recall isolation, import flow."""

import json

import pytest
from fastapi.testclient import TestClient

from jiurecall import JiuRecall
from jiurecall.server import create_app

H = {"X-JiuRecall-Client": "test"}


@pytest.fixture()
def client(tmp_path):
    with JiuRecall.open(tmp_path / "data") as jr:
        with TestClient(create_app(jr), base_url="http://127.0.0.1:8730") as c:
            yield c


def test_guards(client):
    assert client.get("/api/health").json()["status"] == "ok"
    # DNS rebinding: a foreign Host header is refused.
    assert client.get("/api/health", headers={"Host": "evil.example:8730"}).status_code == 421
    # Writes need the client header, and cross-site origins are refused.
    assert client.post("/api/characters", json={"name": "x"}).status_code == 403
    r = client.post("/api/characters", json={"name": "x"}, headers={**H, "Origin": "http://evil.example"})
    assert r.status_code == 403
    assert "access-control-allow-origin" not in r.headers
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json()["error"] == "http_404"
    home = client.get("/")
    assert "default-src 'self'" in home.headers["content-security-policy"]
    assert home.headers["cache-control"] == "no-cache"  # upgrades must not keep serving old WebUI scripts
    assert client.get("/api/health").headers["cache-control"] == "no-store"


def test_characters_persona_versions_and_locks(client):
    c = client.post("/api/characters", json={"name": "依依", "persona": {"personality": "清冷"}}, headers=H).json()
    cid = c["id"]
    assert c["persona_version"] == 1
    r = client.patch(f"/api/characters/{cid}/persona", json={"changes": {"personality": "温柔"}, "reason": "改"},
                     headers=H).json()
    assert r["persona"]["personality"] == "温柔" and [h["version"] for h in r["history"]] == [1, 2]
    r = client.post(f"/api/characters/{cid}/persona/rollback", json={"version": 1}, headers=H).json()
    assert r["persona"]["personality"] == "清冷" and r["persona_version"] == 3
    r = client.put(f"/api/characters/{cid}/persona/locks", json={"fields": ["personality"]}, headers=H).json()
    assert r["locked_fields"] == ["personality"]
    assert client.put(f"/api/characters/{cid}/persona/locks", json={"fields": ["bogus"]}, headers=H).status_code == 422
    assert client.get(f"/api/characters/{cid}/persona/versions/2").json()["fields"]["personality"] == "温柔"
    assert client.get("/api/characters/chr_missing").status_code == 404


def test_memories_policy_and_recall_isolation(client):
    ov = client.get("/api/overview").json()
    g = ov["global_namespace_id"]
    a = client.post("/api/characters", json={"name": "依依"}, headers=H).json()
    b = client.post("/api/characters", json={"name": "学习助手"}, headers=H).json()

    m_pub = client.post("/api/memories", json={"namespace_id": g, "content": "用户在读研究生，专业是材料学"},
                        headers=H).json()
    m_priv = client.post("/api/memories", json={"namespace_id": a["character_namespace_id"],
                                                "content": "依依和用户约定初雪那天去散步", "kind": "agreement"},
                         headers=H).json()
    # Fiction cannot enter the global space.
    r = client.post("/api/memories", json={"namespace_id": g, "content": "魔法学院", "realm": "fiction:x"}, headers=H)
    assert r.status_code == 422 and "公用记忆" in r.json()["message"]

    def recall(who, q):
        return [h["id"] for h in client.post("/api/recall", json={"as_principal_id": who, "query": q},
                                             headers=H).json()["hits"]]

    assert recall(a["id"], "初雪散步") == [m_priv["id"]]
    assert recall(b["id"], "初雪散步") == []           # B never sees A's private memory
    assert recall(b["id"], "研究生专业") == [m_pub["id"]]  # but shares the global space

    # Revoking B's read on the global space takes effect immediately.
    client.put("/api/grants", json={"principal_id": b["id"], "namespace_id": g}, headers=H)
    assert recall(b["id"], "研究生专业") == []

    # Edit → version history; lock; delete.
    r = client.patch(f"/api/memories/{m_pub['id']}", json={"changes": {"content": "用户在读材料学研究生二年级"}},
                     headers=H).json()
    assert [h["version"] for h in r["history"]] == [1, 2] and r["history"][0]["snapshot"]["content"].startswith("用户在读研究生")
    assert {x["principal_id"] for x in r["readers"]} == {a["id"]}
    assert r["namespace_title"] == "公用记忆"
    assert client.put(f"/api/memories/{m_pub['id']}/lock", json={"locked": True}, headers=H).json()["locked"] == 1
    assert client.get("/api/memories", params={"q": "研究生"}).json()[0]["id"] == m_pub["id"]
    assert client.delete(f"/api/memories/{m_pub['id']}", headers=H).status_code == 200
    assert client.get(f"/api/memories/{m_pub['id']}").status_code == 404


def test_upload_preview_import_and_revert(client):
    cid = client.post("/api/characters", json={"name": "依依"}, headers=H).json()["id"]
    text = "[2026-11-30 21:00] 我：今天下雪了\n依依：……嗯。\n我：一起去散步吧\n".encode()
    up = client.post("/api/uploads", params={"filename": "chat.txt"}, content=text, headers=H).json()
    assert up["size"] == len(text)

    pv = client.post("/api/imports/preview", json={"upload_id": up["upload_id"]}, headers=H).json()
    assert pv["format"] == "text" and pv["message_count"] == 3
    assert {s["name"]: s["suggested"] for s in pv["speakers"]} == {"我": "user", "依依": "assistant"}

    r = client.post("/api/imports", json={"upload_id": up["upload_id"], "character_id": cid}, headers=H).json()
    assert r["inserted"] == 3
    # The upload is consumed; a second run needs a new upload and inserts nothing new.
    assert client.post("/api/imports", json={"upload_id": up["upload_id"]}, headers=H).status_code == 404
    up2 = client.post("/api/uploads", params={"filename": "chat.txt"}, content=text, headers=H).json()
    r2 = client.post("/api/imports", json={"upload_id": up2["upload_id"], "character_id": cid}, headers=H).json()
    assert (r2["inserted"], r2["duplicates"]) == (0, 3)

    [s] = client.get("/api/sessions", params={"character_id": cid}).json()
    assert s["event_count"] == 3
    events = client.get(f"/api/sessions/{s['id']}/events").json()
    assert [e["role"] for e in events] == ["user", "assistant", "user"]

    assert client.post(f"/api/imports/{r['import_batch_id']}/revert", headers=H).json()["deleted_events"] == 3
    assert client.get("/api/overview").json()["stats"]["events"] == 0

    bad = client.post("/api/uploads", params={"filename": "x.json"}, content=b"{}", headers=H).json()
    r = client.post("/api/imports/preview", json={"upload_id": bad["upload_id"], "format": "chatgpt"}, headers=H)
    assert r.status_code == 422 and r.json()["error"] == "ImportFormatError"
    assert client.post("/api/imports/preview", json={"upload_id": "../../etc"}, headers=H).status_code == 404


def test_api_persists_across_restart(tmp_path):
    with JiuRecall.open(tmp_path / "d") as jr, TestClient(create_app(jr), base_url="http://127.0.0.1") as c:
        cid = c.post("/api/characters", json={"name": "依依"}, headers=H).json()["id"]
    with JiuRecall.open(tmp_path / "d") as jr, TestClient(create_app(jr), base_url="http://127.0.0.1") as c:
        assert [x["id"] for x in c.get("/api/characters").json()] == [cid]
        assert json.loads(json.dumps(c.get("/api/overview").json()))["stats"]["characters"] == 1
