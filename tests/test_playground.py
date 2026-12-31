"""The playground renders local recall and external model answers as different actions."""

from types import SimpleNamespace

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import ModelGatewayError
from anima.core.secrets import MemorySecretStore


@pytest.fixture
def play(tmp_path, monkeypatch):
    with Anima.open(tmp_path / "private", secret_store=MemorySecretStore()) as a:
        sid = a.characters.create("语境", share_global=True)
        a.memories.add(a.owner_id, a.global_namespace_id, "计划去浮桥拍星星", activation=0.08)
        calls = []

        def embed(*args):
            calls.append("embedding")

        def rerank(_query, memories, knowledge, history):
            calls.append("rerank")
            return memories, knowledge, history

        def chat(*args, **kwargs):
            assert kwargs["approved"] == a.gateway.writing_target("chat")
            calls.append(kwargs["role"])
            return SimpleNamespace(content="我记得，是去浮桥。")

        provider = a.gateway.create_provider("测试", "openai_compatible", "https://playground.invalid/v1")
        for role in ("chat", "embedding", "rerank"):
            a.gateway.set_role(role, provider["id"], "simulated")
        monkeypatch.setattr(a.vectors, "embed_query", embed)
        monkeypatch.setattr(a.recall, "_rerank_all", rerank)
        monkeypatch.setattr(a.gateway, "chat", chat)
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "webui"}) as c:
            yield a, c, f"/api/souls/{sid}/simulate", calls


@pytest.mark.parametrize("extra", [{}, {"use_llm": False}, {"mode": "deep", "use_llm": False}])
def test_local_preview_never_calls_embedding_reranking_or_chat(play, extra):
    a, c, path, calls = play
    r = c.post(path, json={"message": "还记得去浮桥拍星星的计划吗", **extra}).raise_for_status().json()
    assert not calls
    assert r["runtime_mode"] == "deep" and r["generated_by"] == "dry_run"
    assert [m["content"] for m in r["memories"]] == ["计划去浮桥拍星星"]
    assert not a.db.query("SELECT 1 FROM raw_events")
    assert not a.db.query("SELECT 1 FROM access_log WHERE action='recall'")
    assert not a.gateway.list_egress()


def test_intentional_model_turn_uses_authorized_context_and_real_reply(play):
    a, c, path, calls = play
    r = c.post(path, json={
        "message": "还记得去浮桥拍星星的计划吗", "mode": "deep", "use_llm": True, "commit_turn": True,
    }).raise_for_status().json()
    assert calls == ["embedding", "rerank", "chat"]
    assert r["generated_by"] == "llm" and r["reply"] == "我记得，是去浮桥。"
    lines = a.db.query("SELECT role,content FROM raw_events ORDER BY rowid")
    assert [x["role"] for x in lines] == ["user", "assistant"]
    assert lines[1]["content"] == r["reply"]


def test_failed_model_turn_discloses_failure_without_archiving_a_fake_message(play, monkeypatch):
    a, c, path, _ = play

    def error(*_args, **_kwargs):
        raise ModelGatewayError("模型暂不可用")

    monkeypatch.setattr(a.gateway, "chat", error)
    r = c.post(path, json={
        "message": "去浮桥拍星星", "mode": "eco", "use_llm": True, "commit_turn": True,
    }).raise_for_status().json()
    assert r["generated_by"] == "dry_run" and "模型暂不可用" in " ".join(r["meta"]["notes"])
    assert "未调用外部" not in r["reply"]
    assert not a.db.query("SELECT 1 FROM raw_events WHERE role='assistant'")
