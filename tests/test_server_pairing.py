"""Pair a remote browser without handing it a reusable server administrator key."""

from __future__ import annotations

import secrets

import pytest
from fastapi.testclient import TestClient

from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.server.app import create_app

PAIR = "/api/access/pair"
LOGIN = "/api/access/login"
DASH = "/api/overview"
UI = {"X-Anima-Client": "webui", "Origin": "https://memory.example.org"}


def credential(value: str) -> dict:
    return {"X-Anima-Owner-Token": value}


@pytest.fixture()
def server(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        key = secrets.token_urlsafe()
        app = create_app(a, allow_remote=True, owner_token=key)
        with TestClient(app, base_url=UI["Origin"]) as c:
            yield a, c, key


def test_one_time_console_code_and_short_lived_tab(server, monkeypatch):
    a, c, key = server
    now = 100
    monkeypatch.setattr("anima.server.security.monotonic", lambda: now)
    assert c.post(PAIR).status_code == 401
    receipt = c.post(PAIR, headers=credential(key))
    assert receipt.status_code == 200
    assert receipt.headers["cache-control"] == "no-store"
    assert key not in receipt.text
    code = receipt.json()["code"]
    assert receipt.json()["expires_in"] == 300
    assert len(code) >= 22 and code != key
    assert c.get(DASH, headers=credential(code)).status_code == 401
    assert c.post(LOGIN, headers=credential(code)).status_code == 403
    grant = c.post(LOGIN, headers={**UI, **credential(code)})
    assert grant.status_code == 200 and grant.headers["cache-control"] == "no-store"
    assert key not in grant.text and code not in grant.text
    assert c.post(LOGIN, headers={**UI, **credential(code)}).status_code == 401
    tab = credential(grant.json()["session"])
    assert c.get(DASH, headers=tab).json()["owner_id"] == a.owner_id
    assert c.post(PAIR, headers=tab).status_code == 403
    assert c.post(LOGIN, headers={**UI, **tab}).status_code == 401
    assert c.post("/api/access/lock", headers={**UI, **tab}).is_success
    assert c.get(DASH, headers=tab).status_code == 401
    stale = c.post(PAIR, headers=credential(key)).json()["code"]
    now += 301
    assert c.post(LOGIN, headers={**UI, **credential(stale)}).status_code == 401
    own = c.post(LOGIN, headers={**UI, **credential(key)}).json()["session"]
    assert own != key
    now += 16 * 3600
    assert c.get(DASH, headers=credential(own)).status_code == 401
    assert c.get(DASH, headers=credential(key)).is_success


def test_same_origin_only_and_app_credentials_are_not_owner_keys(server):
    a, c, key = server
    for origin in ("null", "http://memory.example.org", "https://other.example.org", "http://127.0.0.1"):
        assert c.post(LOGIN, headers={**UI, **credential(key), "Origin": origin}).status_code == 403
        assert c.get(DASH, headers={**credential(key), "Origin": origin}).status_code == 403
    aid = a.agents.create("Bridge")["id"]
    token = a.agents.issue_token(aid)["token"]
    auth = {"Authorization": f"Bearer {token}"}
    assert c.post(PAIR, headers=auth).status_code == 401
    assert c.post(LOGIN, headers={**UI, **auth, **credential(key)}).status_code == 401
    assert c.post(LOGIN, headers={**UI, **credential(token)}).status_code == 401
    assert c.post("/api/access/exchange", json={"ticket": key}).status_code == 401
    # An HTTPS reverse proxy preserves the external Host while forwarding over loopback HTTP.
    with TestClient(c.app, base_url="http://memory.example.org") as proxied:
        assert proxied.post(LOGIN, headers={**UI, **credential(key)}).is_success
        bad = {**UI, **credential(key), "Origin": "http://memory.example.org"}
        assert proxied.post(LOGIN, headers=bad).status_code == 403
    with TestClient(c.app, base_url="http://127.0.0.1:18730") as tunnel:
        local = {**UI, **credential(key), "Origin": "http://127.0.0.1:18730"}
        assert tunnel.post(LOGIN, headers=local).is_success


def test_desktop_manual_access_also_issues_a_revocable_session(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        key = secrets.token_urlsafe()
        app = create_app(a, owner_token=key)
        with TestClient(app, base_url="http://localhost") as c:
            headers = {"X-Anima-Client": "webui", **credential(key)}
            assert c.post(PAIR, headers=headers).status_code == 403
            session = c.post(LOGIN, headers=headers).json()["session"]
            assert session != key
            assert c.get(DASH, headers=credential(session)).is_success
            assert c.post("/api/access/lock", headers={**headers, **credential(session)}).is_success
            assert c.get(DASH, headers=credential(session)).status_code == 401
