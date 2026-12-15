"""A permission comparison is an owner-only view and never a second cloud search."""

import json

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore


@pytest.fixture
def setup(tmp_path):
    with Anima.open(tmp_path / "isolated", secret_store=MemorySecretStore()) as a:
        first = a.agents.create("First")["id"]
        second = a.agents.create("Second")["id"]
        a.remember_from_principal(first, "北极探险，已授权")
        a.remember_from_principal(second, "北极探险，未开放的记录")
        a.memories.add(a.owner_id, a.global_namespace_id, "北极探险，已过期", temporal="expired")
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "webui"}) as client:
            yield a, first, client


@pytest.mark.parametrize("mode", ["eco", "deep"])
def test_only_the_selected_reader_goes_through_model_ranking(setup, monkeypatch, mode):
    a, first, c = setup
    sent = []
    original_role = a.gateway.get_role

    def role(name):
        return {"model": "simulated"} if name == "rerank" else original_role(name)

    def rank(query, memories, knowledge, history):
        sent.append([m["content"] for m in memories])
        return memories, knowledge, history

    monkeypatch.setattr(a.gateway, "get_role", role)
    monkeypatch.setattr(a.recall, "_rerank_all", rank)
    body = {"as_principal_id": first, "mode": mode, "query": "北极探险"}
    reply = c.post("/api/recall", json={**body, "compare_permissions": True})
    assert reply.is_success
    data = reply.json()
    assert [r["content"] for r in data.pop("blocked")] == ["北极探险，未开放的记录"]
    assert "未开放的记录" not in json.dumps(data, ensure_ascii=False)
    assert sent == ([] if mode == "eco" else [["北极探险，已授权"]])
    assert not a.db.query("SELECT 1 FROM access_log WHERE action='recall' AND principal_id=?", (a.owner_id,))
    assert "blocked" not in c.post("/api/recall", json=body).json()
    assert not a.gateway.list_egress()


def test_application_cannot_request_owner_comparison(setup):
    a, first, c = setup
    token = {"Authorization": "Bearer " + a.agents.issue_token(first)["token"]}
    body = {"as_principal_id": first, "mode": "eco", "query": "北极探险", "compare_permissions": True}
    assert c.post("/api/recall", headers=token, json=body).status_code == 403
    result = c.post("/api/v1/recall", headers=token, json=body)
    assert "未开放的记录" not in result.text and "blocked" not in result.json()
