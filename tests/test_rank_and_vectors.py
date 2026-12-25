"""Keep less frequent facts discoverable in long-lived memory spaces."""

import json
from array import array

import httpx

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn


def test_rare_long_terms_and_short_intersections_survive_candidate_limits(tmp_path):
    with Anima.open(tmp_path / "rank") as a:
        reader = a.agents.create("Reader", share_global=True)["id"]
        space = a.global_namespace_id
        with a.db.tx():
            for i in range(360):
                a.memories.add(a.owner_id, space, "项目测试记录 AI 项目开发" + str(i))
                a.memories.add(a.owner_id, space, "UI 项目开发记录" + str(i))
            rare = a.memories.add(a.owner_id, space, "项目测试记录中仅保存蓝鲸草图")
            short = a.memories.add(a.owner_id, space, "AI UI 以清爽为先")
            mixed = a.memories.add(a.owner_id, space, "项目开发 乔木")
            for i in range(360):
                a.memories.add(a.owner_id, space, "项目测试记录 AI 项目开发 归档" + str(i))
        for term, expected in (("项目测试记录蓝鲸草图", rare), ("AI UI", short), ("项目开发 乔木", mixed)):
            assert a.recall_grouped(reader, term, limit=1)["memories"][0]["id"] == expected


def test_history_and_document_search_respect_rare_matches(tmp_path):
    with Anima.open(tmp_path / "search") as a:
        lines = [f"每周例行项目周报相同模板 第{i}周" for i in range(420)] + ["每周例行项目周报 交接雨滴日历"]
        a.events.ingest("test", "one", [EventIn("user", s, "2026-02-01", seq=i) for i, s in enumerate(lines)])
        collection = a.knowledge.create_collection("文档")
        a.knowledge.ingest_bytes("年册", "\n\n".join("# 日志\n" + s for s in lines).encode(), filename="book.md",
                                 collection_ids=[collection["id"]])
        question = "每周例行项目周报 雨滴日历"
        assert "雨滴日历" in a.recall.search_history(a.owner_id, question, limit=1)[0]["snippet"]
        assert "雨滴日历" in a.knowledge.search_chunks(a.owner_id, question, limit=1)[0]["content"]


def test_warm_vector_cache_and_inflight_requests_respect_corrections(tmp_path):
    edited = False

    def provider(request):
        nonlocal edited
        inputs = json.loads(request.content)["input"]
        if "风景线" in inputs:
            a.memories.update(a.owner_id, second, {"content": "第二条已经改过"})
            edited = True
        return httpx.Response(200, json={"data": [{"embedding": [1, 0], "index": i} for i in range(len(inputs))]})

    with Anima.open(tmp_path / "embed", secret_store=MemorySecretStore(), transport=httpx.MockTransport(provider)) as a:
        conf = a.gateway.create_provider("Example", "openai_compatible", "https://mock.invalid")
        a.gateway.set_role("embedding", conf["id"], "dummy")
        model = a.gateway.embedding_model_key()
        one = a.memories.add(a.owner_id, a.global_namespace_id, "第一个")
        second = a.memories.add(a.owner_id, a.global_namespace_id, "风景线")
        a.vectors.index_items("memory", [(one, "第一个")])
        vec = array("f", [1, 0])
        assert a.vectors.score_candidates("memory", vec, model, [one])
        a.memories.update(a.owner_id, one, {"content": "第一个已改变"})
        assert not a.vectors.score_candidates("memory", vec, model, [one])
        stat = a.vectors.index_items("memory", [(second, "风景线")])
        assert edited and stat["indexed"] == 0 and stat["skipped"] == 1
        assert not a.vectors.score_candidates("memory", vec, model, [second])

def test_deep_search_considers_vectors_beyond_first_2000_rows(tmp_path):
    def provider(req):
        return httpx.Response(200, json={"data": [{"index": i, "embedding": [0.9, 0.1]}
                                                  for i, _ in enumerate(json.loads(req.content)["input"])]})

    with Anima.open(tmp_path / "many", secret_store=MemorySecretStore(), transport=httpx.MockTransport(provider)) as a:
        conf = a.gateway.create_provider("Example", "openai_compatible", "https://mock.invalid")
        a.gateway.set_role("embedding", conf["id"], "small")
        reader = a.agents.create("Reader", share_global=True)
        own = reader["namespace_id"]
        text = "琉璃青"
        with a.db.tx():
            for i in range(2100):
                a.memories.add(a.owner_id, own, f"同类日记条目 {i}")
            mid = a.memories.add(a.owner_id, own, text)
        a.vectors.index_items("memory", [(mid, text)])
        hits = a.recall_grouped(reader["id"], "azure", mode="deep", include_history=False)["memories"]
        assert [h["id"] for h in hits] == [mid]
        assert hits[0]["explanation"]["semantic_similarity"] > 0.95


def test_new_memories_join_an_index_the_owner_has_built(tmp_path):
    sent, broken = [], False

    def provider(request):
        if broken:
            return httpx.Response(500, json={"error": {"message": "down"}})
        inputs = json.loads(request.content)["input"]
        sent.append(inputs)
        return httpx.Response(200, json={"data": [{"embedding": [1, 0], "index": i} for i in range(len(inputs))]})

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(provider)) as a:
        conf = a.gateway.create_provider("Example", "openai_compatible", "https://mock.invalid")
        a.gateway.set_role("embedding", conf["id"], "finder")
        first = a.memories.add(a.owner_id, a.global_namespace_id, "领养了团子")
        a.vectors.tick()
        assert not sent, "choosing a model alone sends nothing"
        a.vectors.reindex_all()
        a.memories.add(a.owner_id, a.global_namespace_id, "团子怕打雷")
        a.vectors.tick()
        a.vectors.tick()
        assert sent == [["领养了团子"], ["团子怕打雷"]]
        a.memories.update(a.owner_id, first, {"content": "领养了团子和年糕"})
        a.vectors.tick()
        assert sent[-1] == ["领养了团子和年糕"] and a.vectors.stats()["embedded_memories"] == 2
        broken = True
        a.memories.add(a.owner_id, a.global_namespace_id, "又添了一件事")
        a.vectors.tick()
        broken = False
        a.vectors.tick()
        assert len(sent) == 3, "a failing service is left alone for a while"
