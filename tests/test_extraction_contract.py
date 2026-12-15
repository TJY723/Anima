"""Extraction safety checks use a deterministic fake provider with synthetic inputs."""

import json
import re

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import ModelGatewayError
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn


def item(eid, content="用户喜欢雪松香气", **overrides):
    return {"action": "add", "target_space": "global", "content": content, "kind": "preference",
            "realm": "reality", "epistemic": "user_stated", "confidence": 0.98,
            "source_event_ids": [eid], **overrides}


def opened(tmp_path, responder):
    def handler(request):
        user = json.loads(request.content)["messages"][-1]["content"]
        ids = re.findall(r'<turn id="(evt_[A-Z0-9]+)"', user)
        answer = responder(ids)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer)}}]})

    app = Anima.open(tmp_path / "data", secret_store=MemorySecretStore(), transport=httpx.MockTransport(handler))
    provider = app.gateway.create_provider("Example", "openai_compatible", "https://mock.invalid")
    app.gateway.set_role("extraction", provider["id"], "fixed")
    return app


def ingest(a, content="我喜欢雪松香气", role="user", stamp="2026-03-03"):
    return a.events.ingest("import:qa", "session", [EventIn(role, content, stamp)], import_kind="json")


@pytest.mark.parametrize("malformed", [{"result": []}, {"items": {}}, {"items": ["not an object"]}])
def test_malformed_response_keeps_unread_for_retry(tmp_path, malformed):
    answers = [malformed, {"items": []}]
    with opened(tmp_path, lambda _: answers.pop(0)) as a:
        ingest(a)
        with pytest.raises(ModelGatewayError):
            a.dreaming.run_dream()
        assert not a.db.query("SELECT * FROM watermarks")
        assert not a.db.query("SELECT * FROM change_sets")
        assert a.dreaming.run_dream()["stats"]["events_read"] == 1
        assert a.dreaming.run_dream()["change_set_id"] is None


def test_quiet_mode_does_not_promote_assistant_suggestions(tmp_path):
    with opened(tmp_path, lambda ids: {"items": [item(ids[0])]}) as a:
        ingest(a, "我猜你喜欢雪松香气。", role="assistant")
        result = a.dreaming.run_dream()
        assert result["stats"]["created"] == 0 and result["stats"]["candidates"] == 1
        assert a.dreaming.list_candidates()[0]["epistemic"] == "ai_inferred"
        assert not a.memories.search(a.owner_id, "雪松")


def test_incomplete_evidence_does_not_count_as_a_statement(tmp_path):
    def respond(ids):
        return {"items": [
            item(ids[0]), item(ids[0], "用户喜欢鱼类", source_event_ids=[ids[0], "evt_FAKE"]),
            item(ids[0], "用户的虚构身份", realm="imaginary"),
            item(ids[0], "用户喜欢葡萄", target_space="invalid"),
        ]}

    with opened(tmp_path, respond) as a:
        ingest(a)
        result = a.dreaming.run_dream()
        assert result["stats"]["created"] == 1
        assert a.memories.list(a.owner_id, a.global_namespace_id)[0]["content"] == "用户喜欢雪松香气"


def test_write_failure_rolls_back_whole_chunk_and_allows_retry(tmp_path, monkeypatch):
    with opened(tmp_path, lambda ids: {"items": [item(ids[0]), item(ids[0], "用户喜欢薄荷香气")]}) as a:
        ingest(a, "我喜欢雪松和薄荷香气")
        original = a.dreaming._record_item
        calls = 0

        def fail_at_two(*args):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("write failed")
            return original(*args)

        with monkeypatch.context() as patch:
            patch.setattr(a.dreaming, "_record_item", fail_at_two)
            with pytest.raises(RuntimeError, match="write failed"):
                a.dreaming.run_dream()
        for name in ("memories", "change_sets", "change_set_items", "watermarks"):
            assert not a.db.query(f"SELECT * FROM {name}")
        assert a.dreaming.run_dream()["stats"]["created"] == 2


def test_import_removed_before_model_response_never_resurrects(tmp_path):
    def respond(ids):
        a.events.revert_batch(batch)
        return {"items": [item(ids[0])]}

    with opened(tmp_path, respond) as a:
        batch = ingest(a).import_batch_id
        with pytest.raises(ModelGatewayError):
            a.dreaming.run_dream()
        assert not a.memories.list(a.owner_id, a.global_namespace_id)
        assert not a.db.query("SELECT * FROM watermarks")


def test_import_revert_withdraws_only_unedited_automatic_memories(tmp_path):
    with opened(tmp_path, lambda ids: {"items": [item(ids[0]), item(ids[0], "用户喜欢薄荷香气")]}) as a:
        batch = ingest(a, "我喜欢雪松和薄荷香气").import_batch_id
        a.dreaming.run_dream()
        first, second = a.memories.list(a.owner_id, a.global_namespace_id)
        a.memories.update(a.owner_id, first["id"], {"content": "手工修改的记录"})
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
            result = c.post(f"/api/imports/{batch}/revert").json()
            remaining = c.get("/api/memories").json()
            assert [row["content"] for row in remaining] == ["手工修改的记录"]
            assert c.get("/api/memories/trash").json()[0]["id"] == second["id"]
            assert result["trashed_memories"] == result["preserved_memories"] == 1
            assert c.post(f"/api/imports/{batch}/revert").json()["trashed_memories"] == 0


def test_revert_last_batch_allows_new_rows_even_when_rowids_reused(tmp_path):
    with opened(tmp_path, lambda ids: {"items": []}) as a:
        ingest(a)
        batch = ingest(a, "我喜欢柠檬", stamp="2026-03-04").import_batch_id
        assert a.dreaming.run_dream()["stats"]["events_read"] == 2
        a.events.revert_batch(batch)
        ingest(a, "我喜欢苹果", stamp="2026-03-05")
        assert a.dreaming.run_dream()["stats"]["events_read"] == 1

def test_strictest_review_threshold_is_respected_in_quiet_mode(tmp_path):
    with opened(tmp_path, lambda ids: {"items": [item(ids[0], confidence=1.0)]}) as a:
        ingest(a)
        a.gateway.update_policy({"quiet_mode": True, "auto_admit_confidence": 1.0})
        stats = a.dreaming.run_dream()["stats"]
        assert stats["created"] == 0 and stats["candidates"] == 1
