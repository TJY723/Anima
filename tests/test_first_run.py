"""Offline acceptance of initial memory, local connectors and long extraction queues."""

import json
import tomllib

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.vessels import VesselService


def test_long_import_keeps_running_until_all_messages_have_been_read(tmp_path):
    requests = []

    def answer(request):
        requests.append(request)
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"items":[]}'}}]})

    with Anima.open(tmp_path / "db", transport=httpx.MockTransport(answer), secret_store=MemorySecretStore()) as a:
        p = a.gateway.create_provider("Mock", "openai_compatible", "http://127.0.0.1:9999/v1")
        a.gateway.set_role("extraction", p["id"], "fixture")
        a.gateway.update_policy({"auto_extract": True})
        # The cursor is a rowid, even with out-of-order timestamps.
        session = a.events.ingest("import:text", "long", [
            EventIn("user", f"笔记 {n}", f"2026-01-0{2 if n < 20 else 1}T10:00:00Z") for n in range(1000)
        ])
        a.dreaming.enqueue_sessions([session.session_id])
        a.dreaming.process_queued_jobs()
        assert a.dreaming.list_jobs()[0]["state"] == "queued"
        assert a.dreaming.pending_event_stats()["unread_events"] == 200
        a.gateway.update_policy({"paused": True})
        assert a.dreaming.process_queued_jobs() is None
        a.gateway.update_policy({"paused": False})
        a.dreaming.process_queued_jobs()
        assert a.dreaming.list_jobs()[0]["state"] == "done"
        assert a.dreaming.pending_event_stats()["unread_events"] == 0
        assert len(requests) == 25
        assert a.dreaming.process_queued_jobs() is None


@pytest.fixture
def isolated(tmp_path):
    home = tmp_path / "home"
    (home / ".codex").mkdir(parents=True)
    with Anima.open(tmp_path / "db", secret_store=MemorySecretStore()) as a:
        a.vessels = VesselService(a.db, a.agents, a.digests, a.permissions, a.owner_id,
                                   a.global_namespace_id, home_dir=home, scan_drives=False)
        yield a, home


def test_setup_and_recall(isolated):
    a, home = isolated
    cfg = home / ".codex/config.toml"
    original = b'# keep\r\n[projects.sandbox]\r\ntrust_level="trusted"\r\n'
    cfg.write_bytes(original)
    base = "http://127.0.0.1:9876"
    with owner_client(a, base_url=base, headers={"X-Anima-Client": "webui"}) as c:
        assert c.get("/api/first-run/progress").json()["total"] == 0
        assert c.post("/api/characters", json={"name": "星舟", "preset": "full_soul", "share_global": True}).is_success
        mem = c.post("/api/memories", json={"content": "展览编号是雪松", "kind": "preference",
                                             "namespace_id": a.global_namespace_id}).json()
        ep = "/api/vessels/codex/infuse"
        url = base + "/mcp?agent=codex&platform=codex"
        payload = {"server_url": base, "share_global": False}
        assert c.post(ep, json=payload).json()["agent"]["share_global"] is False
        assert cfg.read_bytes().startswith(original)
        assert tomllib.loads(cfg.read_text())["mcp_servers"]["anima"]["url"] == url
        assert c.post(ep, json={**payload, "share_global": True}).json()["agent"]["share_global"]
        assert cfg.read_bytes().count(b"[mcp_servers.anima]") == 1
        assert not c.get("/api/first-run/progress").json()["clients"]
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "recall_memory", "arguments": {"query": "展览编号", "audience": "dm", "mode": "eco"}}}
        headers = tomllib.loads(cfg.read_text())["mcp_servers"]["anima"]["http_headers"]
        reply = c.post(url, headers=headers, json=body).json()["result"]["structuredContent"]
        assert mem["id"] in [m["id"] for m in reply["about_me"]]
        assert c.get("/api/first-run/progress").json()["clients"]["codex"]["recalled"]
        assert c.post("/api/vessels/codex/uninfuse", json={}).json()["removed"]
        assert cfg.read_bytes() == original
        assert (home / ".codex/config.toml.anima.bak").read_bytes() == original


@pytest.mark.parametrize(("vid", "file", "content"), [
    ("claude-code", ".claude.json", '{"truncated": '),
    ("claude-code", ".claude.json", '{"mcpServers":[],"theme":"quiet"}'),
    ("codex", ".codex/config.toml", '[broken'),
    ("codex", ".codex/config.toml", '[mcp_servers.anima]\ncommand="custom"\n'),
    ("cursor", ".cursor/mcp.json", '{"mcpServers":{"anima":{"command":"custom"}}}'),
])
def test_never_clobber_existing_settings(isolated, vid, file, content):
    a, home = isolated
    cfg = home / file
    cfg.parent.mkdir(exist_ok=True)
    cfg.write_text(content, encoding="utf8")
    with pytest.raises(PolicyViolation):
        a.vessels.infuse(vid)
    assert cfg.read_text(encoding="utf8") == content
    assert not a.agents.list()


def test_json_connection_keeps_other_servers(isolated):
    a, home = isolated
    cfg = home / ".claude.json"
    cfg.write_text('{"mcpServers":{"other":{"command":"tool"}}}', encoding="utf8")
    a.vessels.infuse("claude-code")
    servers = json.loads(cfg.read_text(encoding="utf8"))["mcpServers"]
    assert servers["anima"]["type"] == "http"
    assert servers["other"]["command"] == "tool"
    with pytest.raises(PolicyViolation):
        a.vessels.infuse("claude-code", config_path_override=str(home / "other.json"))
    assert not (home / "other.json").exists()


def test_capsule_never_includes_other_spaces_or_unselected_summary_items(isolated):
    a, _ = isolated
    person = a.characters.create("Sample", share_global=True)
    private = a.characters.get(person)["character_namespace_id"]
    a.memories.add(a.owner_id, private, "只给这个灵魂看的约定", pinned=True)
    a.digests.refresh("global", "snapshot", use_llm=False)
    empty = a.vessels.generate_capsule()
    assert empty["memory_count"] == 0
    assert "灵魂看的约定" not in empty["text"]
    a.memories.add(a.owner_id, a.global_namespace_id, "第一条公用偏好", pinned=True)
    a.memories.add(a.owner_id, a.global_namespace_id, "数量限制之外的内容")
    other = a.agents.create(name="Journal", platform="journal")
    a.memories.add(a.owner_id, other["namespace_id"], "其他应用的草稿", pinned=True)
    with owner_client(a, base_url="http://127.0.0.1:8730") as c:
        c.get("/api/digests")
        text = c.get("/api/vessels/capsule?limit=1").json()["text"]
        assert "第一条公用偏好" in text and "数量限制" not in text
        assert "灵魂看的约定" not in text and "其他应用" not in text
        scoped = c.get("/api/vessels/capsule", params={"principal_id": person}).json()["text"]
        assert "灵魂看的约定" in scoped and "其他应用" not in scoped


def test_capsule_review_only_lists_active_memories_from_the_chosen_spaces(isolated):
    a, _ = isolated
    app = a.agents.create("Writer")
    ns = app["namespace_id"]
    private = a.memories.add(a.owner_id, a.global_namespace_id, "不应默认勾选", visibility="private")
    public = a.memories.add(a.owner_id, ns, "公开示例", visibility="public", temporal="ongoing")
    other = a.agents.create("Second")
    hidden = a.memories.add(a.owner_id, other["namespace_id"], "不在选择范围内")
    a.memories.add(a.owner_id, ns, "过去的偏好", temporal="expired")
    with owner_client(a, base_url="http://127.0.0.1:8730") as c:
        path = "/api/vessels/capsule"
        params = {"principal_id": app["id"]}
        assert [r["id"] for r in c.get(path).json()["items"]] == [private]
        before = c.get(path, params=params).json()
        assert [r["id"] for r in before["items"]] == [private, public]
        assert before["items"][0]["visibility"] == "private"
        assert before["items"][1]["visibility"] == "public"
        assert "进行中" in before["items"][1]["line"]
        assert "Writer" in before["items"][1]["section"]
        assert hidden not in json.dumps(before)
        a.memories.update(a.owner_id, private, {"content": "修正后的偏好"})
        after = c.get(path, params=params).json()
        assert after["items"][0]["revision"] > before["items"][0]["revision"]
        assert "不应默认勾选" not in str(after)
        a.memories.delete(a.owner_id, private)
        assert c.get(path, params=params).json()["memory_count"] == 1
        a.agents.archive(app["id"])
        assert c.get(path, params=params).status_code == 404


def test_connection_receipt_belongs_to_current_managed_token(isolated):
    app, home = isolated
    base = "http://127.0.0.1:9876"
    with owner_client(app, base_url=base, headers={"X-Anima-Client": "webui"}) as c:
        def current_config():
            return tomllib.loads((home / ".codex/config.toml").read_text())["mcp_servers"]["anima"]

        def receipts():
            return c.get("/api/first-run/progress").json()["clients"]

        path = "/api/vessels/codex/infuse"
        payload = {"server_url": base, "share_global": True}
        agent = c.post(path, json=payload).json()["agent"]
        manual = app.agents.issue_token(agent["id"], label="other machine")
        first = current_config()
        app.memories.add(app.owner_id, app.global_namespace_id, "喜欢冰茶")
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "recall_memory", "arguments": {"query": "冰茶", "mode": "eco"}}}
        other = {"Authorization": "Bearer " + manual["token"]}
        assert c.post(first["url"], headers=other, json=body).json()["result"]["structuredContent"]["about_me"]
        assert "codex" not in receipts()
        assert c.post(first["url"], headers=first["http_headers"], json=body).is_success
        assert receipts()["codex"]["recalled"]
        assert c.delete("/api/tokens/" + manual["id"]).is_success
        assert receipts()["codex"]["recalled"]

        assert c.post(path, json=payload).is_success
        assert "codex" not in receipts()
        assert c.post(first["url"], headers=first["http_headers"], json=body).status_code == 401
        second = current_config()
        assert c.post(second["url"], headers=second["http_headers"], json=body).is_success
        assert receipts()["codex"]["recalled"]
