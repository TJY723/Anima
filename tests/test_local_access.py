"""Owner bootstrapping, agent isolation and revocation over the actual local API."""

import secrets

import pytest
from fastapi.testclient import TestClient

from anima import Anima
from anima.core.errors import PermissionDenied, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.server import create_app

BASE = "http://127.0.0.1:8730"
UI = {"X-Anima-Client": "webui"}


@pytest.fixture()
def local(tmp_path):
    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore()) as core:
        app = create_app(core, owner_token=secrets.token_urlsafe())
        with TestClient(app, base_url=BASE) as c:
            yield core, app, c


def rpc(method="tools/list", **params):
    return {"jsonrpc": "2.0", "method": method, "id": 1, "params": params}


def test_local_requires_credential_even_with_client_header(local):
    a, _, c = local
    for path in ("/api/overview", "/api/agents", "/api/openapi.json", "/api/archive/backup"):
        assert c.get(path, headers=UI).status_code == 401
    assert c.post("/api/v1/recall", json={"query": ""}, headers=UI).status_code == 401
    assert c.post("/api/agents", json={"name": "unapproved"}, headers=UI).status_code == 401
    assert c.post("/mcp?agent=codex", json=rpc("initialize", clientInfo={"name": "codex"})).status_code == 401
    assert not a.agents.list()
    health = c.get("/api/health").json()
    assert set(health) == {"status", "remote_mode", "version"}
    assert c.get("/api/health", headers={"Origin": "null"}).status_code == 403
    assert c.get("/api/health", headers={"Origin": "https://127.0.0.1:8730"}).status_code == 403


def test_one_use_ticket_tab_and_lock(local, monkeypatch):
    a, app, c = local
    now = 10
    monkeypatch.setattr("anima.server.security.monotonic", lambda: now)
    access = app.state.access
    ticket = access.issue_ticket()
    exchange = "/api/access/exchange"
    assert c.post(exchange, json={"ticket": ticket}).status_code == 403
    assert c.post(exchange, headers={**UI, "Origin": "null"}, json={"ticket": ticket}).status_code == 403
    result = c.post(exchange, headers=UI, json={"ticket": ticket})
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    assert c.post(exchange, headers=UI, json={"ticket": ticket}).status_code == 401
    assert c.post(exchange, headers=UI, json={"ticket": "wrong"}).status_code == 401
    owner = {**UI, "X-Anima-Owner-Token": result.json()["session"]}
    assert c.get("/api/overview", headers=owner).json()["owner_id"] == a.owner_id
    assert c.post("/mcp", json=rpc(), headers=owner).status_code == 401
    stale = access.issue_ticket()
    now += 125
    assert c.post(exchange, headers=UI, json={"ticket": stale}).status_code == 401
    assert c.post("/api/access/lock", headers=owner).is_success
    assert c.get("/api/overview", headers=owner).status_code == 401
    other = access.exchange(access.issue_ticket())
    now += 86401
    assert not access.valid(other)


def test_one_application_cannot_become_another_or_owner(local):
    a, _, c = local
    ag = a.agents.create("Coding", slug="coding")
    assert not ag["share_global"]
    other = a.agents.create("Other", slug="other")
    a.remember_from_principal(other["id"], "其他应用的数据")
    creds = a.agents.issue_token(ag["id"])
    h = {"Authorization": f"Bearer {creds['token']}"}
    assert c.get("/api/overview", headers=h).status_code == 403
    assert c.post("/api/access/exchange", headers={**UI, **h}, json={"ticket": "a"}).status_code == 403
    init = c.post("/mcp?agent=other", headers=h, json=rpc("initialize", clientInfo={"name": "Other"}))
    assert "Coding" in init.json()["result"]["instructions"]
    sid = {"Mcp-Session-Id": init.headers["mcp-session-id"]}
    assert c.post("/mcp", headers=sid, json=rpc()).status_code == 401
    assert not c.post("/api/v1/recall", headers=h, json={
        "query": "其他应用", "principal_id": other["id"],
    }).json()["own_memories"]
    a.agents.revoke_token(creds["id"])
    assert c.post("/mcp", headers={**sid, **h}, json=rpc()).status_code == 401
    assert c.post("/api/v1/recall", headers=h, json={"query": ""}).status_code == 401


def test_read_and_propose_are_not_write_privileges(local):
    a, _, _ = local
    app = a.agents.create("Reader", share_global=True)
    with pytest.raises((PermissionDenied, PolicyViolation)):
        a.remember_from_principal(app["id"], "不可直接写入公用区", scope="about_me")
    a.agents.update(app["id"], can_write_global=True)
    a.remember_from_principal(app["id"], "已授权的写入", scope="about_me")
    a.agents.update(app["id"], share_global=False)
    assert not a.agents.get(app["id"])["can_write_global"]
    with pytest.raises((PermissionDenied, PolicyViolation)):
        a.remember_from_principal(app["id"], "已授权的写入", scope="about_me")
    own = a.remember_from_principal(app["id"], "原内容")
    a.permissions.revoke(app["id"], app["namespace_id"])
    with pytest.raises((PermissionDenied, PolicyViolation)):
        a.remember_from_principal(app["id"], own["content"])
    assert not a.recall_grouped(app["id"], "原内容")["own_memories"]
