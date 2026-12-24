"""Safe renewal of 0.1.1 registrations and token rotation for desktop clients."""

import json
import tomllib

import pytest

from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.services.vessels import VesselService


@pytest.fixture()
def setup(tmp_path):
    home = tmp_path / "user"
    (home / ".codex").mkdir(parents=True)
    with Anima.open(tmp_path / "data") as a:
        a.vessels = VesselService(a.db, a.agents, a.digests, a.permissions, a.owner_id, a.global_namespace_id,
                                  home_dir=home, scan_drives=False)
        yield a, home


def status(a, name):
    return next(v for v in a.vessels.detect() if v["id"] == name)


def test_codex_reauthorize_legacy_rotate_and_disconnect(setup):
    a, home = setup
    cfg = home / ".codex" / "config.toml"
    original = b'# retained\r\n[projects.example]\r\ntrust_level="trusted"\r\n'
    cfg.write_bytes(original + b'\n\n# Anima managed MCP - begin\n[mcp_servers.anima]\n'
                    b'url = "http://127.0.0.1:8730/mcp?agent=codex&platform=codex"\n# Anima managed MCP - end\n')
    ag = a.agents.create("Codex", slug="codex", share_global=True)
    manual = a.agents.issue_token(ag["id"])["token"]
    assert status(a, "codex")["connection"] == "legacy"
    assert not status(a, "codex")["infused"]

    def token():
        config = tomllib.loads(cfg.read_text(encoding="utf8"))["mcp_servers"]["anima"]
        return config["http_headers"]["Authorization"].split(" ")[1]

    receipt = a.vessels.infuse("codex", share_global=False)
    old = token()
    assert not a.agents.get(ag["id"])["share_global"]
    assert old not in json.dumps(receipt) and old not in json.dumps(a.vessels.detect())
    assert status(a, "codex")["connection"] == "ready"
    assert a.agents.verify_token(old)["principal_id"] == ag["id"]
    a.vessels.infuse("codex", share_global=True)
    renewed = token()
    assert renewed != old and not a.agents.verify_token(old)
    assert a.agents.verify_token(renewed)
    a.vessels.uninfuse("codex")
    assert not a.agents.verify_token(renewed)
    assert a.agents.verify_token(manual)
    assert cfg.read_bytes() == original


def test_json_renewal_revoked_and_custom_entries(setup):
    a, home = setup
    cfg = home / ".claude.json"
    cfg.write_text('{"theme": "dark", "mcpServers": {"anima": {"type": "http",'
                   '"url": "http://localhost:9876/mcp?agent=claude-code&platform=claude-code"}}}', encoding="utf8")
    assert status(a, "claude-code")["connection"] == "legacy"
    res = a.vessels.infuse("claude-code")
    data = json.loads(cfg.read_text(encoding="utf8"))
    token = data["mcpServers"]["anima"]["headers"]["Authorization"].split(" ")[1]
    assert token not in json.dumps(res)
    assert data["theme"] == "dark"
    a.agents.revoke_token(a.agents.verify_token(token)["id"])
    assert status(a, "claude-code")["connection"] == "revoked"
    a.vessels.infuse("claude-code")
    assert status(a, "claude-code")["infused"]
    custom = '{"mcpServers":{"anima":{"url":"https://service.invalid/mcp","headers":{"Other":"v"}}}}'
    cfg.write_text(custom, encoding="utf8")
    for op in (a.vessels.infuse, a.vessels.uninfuse):
        with pytest.raises(PolicyViolation):
            op("claude-code")
    assert cfg.read_text(encoding="utf8") == custom
    assert status(a, "claude-code")["connection"] == "custom"


def test_never_send_generated_tokens_to_other_servers(setup):
    a, _ = setup
    for target in ("https://example.org", "http://127.0.0.1:8080/forward", "https://a@localhost"):
        with pytest.raises(PolicyViolation):
            a.vessels.infuse("codex", server_url=target)
    assert not a.agents.list()


def test_missing_config_still_allows_revocation(setup):
    a, home = setup
    a.vessels.infuse("codex")
    cfg = home / ".codex" / "config.toml"
    credential = tomllib.loads(cfg.read_text())["mcp_servers"]["anima"]["http_headers"]["Authorization"].split()[1]
    cfg.rename(cfg.with_suffix(".renamed"))
    a.vessels.uninfuse("codex")
    assert not a.agents.verify_token(credential)


def test_explicit_renewal_downgrades_old_write_access(setup):
    a, _ = setup
    agent = a.vessels.infuse("codex", share_global=True)["agent"]
    a.agents.update(agent["id"], can_write_global=True)
    assert a.permissions.can(agent["id"], a.global_namespace_id, "write")
    renewed = a.vessels.infuse("codex", share_global=True)["agent"]
    assert renewed["share_global"] and not renewed["can_write_global"]


def test_disabling_and_reactivating_an_app_is_explicit_and_private(setup):
    from access_helpers import owner_client

    a, home = setup
    agent = a.vessels.infuse("codex", share_global=True)["agent"]
    aid, ns = agent["id"], agent["namespace_id"]
    a.memories.add(a.owner_id, ns, "私有空间里的旧偏好")
    old = a.agents.issue_token(aid)["token"]
    project = a.create_project_namespace("Project", [aid])["id"]
    cid = a.knowledge.create_collection("Notes")["id"]
    a.permissions.grant_collection(aid, cid, read=True, write=True)
    cfg = home / ".codex" / "config.toml"
    before = cfg.read_bytes()
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        route = "/api/agents/" + aid
        assert c.post(route + "/reactivate").status_code == 409
        assert c.delete(route).is_success
        assert not a.agents.verify_token(old)
        assert not a.permissions.readable_namespaces(aid)
        assert not a.permissions.readable_collections(aid)
        assert [g["principal_id"] for g in a.permissions.active_grants(namespace_id=project)] == [a.owner_id]
        assert status(a, "codex")["archived"]
        assert c.get("/api/agents").json() == []
        assert [v["id"] for v in c.get("/api/agents?archived=true").json()] == [aid]
        assert c.post(route + "/tokens", json={}).status_code == 404
        assert c.patch(route, json={"share_global": True}).status_code == 422
        with pytest.raises(PolicyViolation, match="停用"):
            a.vessels.infuse("codex")
        assert cfg.read_bytes() == before
        # Simulate a pre-upgrade inactive identity with left-over entries.
        a.permissions.grant(aid, project, read=True, write=True)
        a.permissions.grant_collection(aid, cid, read=True)
        other = a.agents.create("Other")
        auth = {"Authorization": "Bearer " + a.agents.issue_token(other["id"])["token"]}
        assert c.post(route + "/reactivate", headers=auth).status_code == 403
        result = c.post(route + "/reactivate")
        assert result.status_code == 200
        assert result.json()["id"] == aid and not result.json()["tokens"]
        assert c.get("/api/agents?archived=true").json() == []
        assert cfg.read_bytes() == before
        assert not a.agents.verify_token(old)
        assert a.permissions.readable_namespaces(aid) == [ns]
        assert not a.permissions.readable_collections(aid)
        assert status(a, "codex")["connection"] == "revoked"
        renewed = a.vessels.infuse("codex", share_global=False)["agent"]
        assert renewed["id"] == aid and renewed["memory_count"] == 1
        assert not renewed["share_global"]
        assert not a.agents.verify_token(old)
        assert status(a, "codex")["infused"]
        assert cfg.read_bytes() != before


def test_config_failure_rolls_back_new_grants_and_credentials(setup, monkeypatch):
    from anima.core.services import vessels

    a, home = setup

    def reject(*args, **kwargs):
        raise PolicyViolation("blocked")

    monkeypatch.setattr(vessels, "edit_client", reject)
    with pytest.raises(PolicyViolation, match="blocked"):
        a.vessels.infuse("codex", share_global=True)
    assert not a.agents.list(include_archived=True)
    assert not a.db.query("SELECT * FROM app_tokens")
    assert not (home / ".codex" / "config.toml").exists()
