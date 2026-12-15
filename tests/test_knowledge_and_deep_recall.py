"""Tests for Unified Knowledge Base (SHA-256 dedupe, chunking, collection grants),
Embedding vectors (OpenAI & Ollama), Cross-Conversation History FTS with privacy isolation,
Global Snapshot Digest, and Fast vs Deep Recall with Rerank API.
"""

from __future__ import annotations

import json

import httpx

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn

H = {"X-Anima-Client": "test"}


def _semantic_vec(text: str) -> list[float]:
    """Deterministic toy embedding where semantic concepts map onto distinct orthogonal axes
    even when surface characters do not overlap (e.g., '部署架构' <-> 'Docker 容器反向代理')."""
    t = text.lower()
    axes = [
        1.0 if any(w in t for w in ("docker", "容器", "反代", "caddy", "部署", "服务器", "server")) else 0.05,
        1.0 if any(w in t for w in ("雪", "图书馆", "黑胶", "画展", "美术馆")) else 0.05,
        1.0 if any(w in t for w in ("过敏", "芒果", "饮食", "甜品")) else 0.05,
        1.0 if any(w in t for w in ("sqlite", "fts5", "索引", "向量", "数据库")) else 0.05,
    ]
    return axes


def test_knowledge_dedupe_chunking_grants_and_fast_deep_recall(tmp_path):
    calls: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        url = str(req.url)
        calls.append(url)
        body = json.loads(req.content.decode("utf-8"))
        if url.endswith("/v1/embeddings"):
            inp = body["input"]
            data = [{"index": i, "embedding": _semantic_vec(t)} for i, t in enumerate(inp)]
            return httpx.Response(200, json={"data": data, "usage": {"prompt_tokens": len(inp) * 12}})
        if url.endswith("/v1/rerank"):
            docs = body["documents"]
            # Score documents mentioning 'Caddy' or 'FTS5' highest so we verify rerank reordering!
            results = []
            for idx, d in enumerate(docs):
                sc = 0.98 if "caddy" in d.lower() else (0.88 if "fts5" in d.lower() else 0.35)
                results.append({"index": idx, "relevance_score": sc})
            return httpx.Response(200, json={"results": results, "usage": {"total_tokens": 40}})
        return httpx.Response(404, text="not found")

    transport = httpx.MockTransport(handler)
    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore(), transport=transport) as jr:
        prov = jr.gateway.create_provider("SiliconFlow", "openai_compatible", "https://api.siliconflow.cn/v1",
                                          api_key="sk-sf-12345678")
        jr.gateway.set_role("embedding", prov["id"], "BAAI/bge-m3")
        jr.gateway.set_role("rerank", prov["id"], "BAAI/bge-reranker-v2-m3")

        companion_id = jr.characters.create("星舟", share_global=True)
        cc = jr.agents.create("Claude Code", slug="claude-code", platform="claude-code", share_global=True)

        # 1. Knowledge collections & SHA-256 deduplicated file vault.
        tech_col = jr.knowledge.create_collection("技术资料馆", description="部署与架构文档")
        jr.permissions.grant_collection(cc["id"], tech_col["id"], read=True)

        md = (
            "# Anima服务器部署手册\n\n"
            "## HTTPS 反向代理\n"
            "推荐在云服务器前挂载 Caddy 自动签发证书，并开启 --allow-remote 与 Bearer 令牌。\n\n"
            "## 存储引擎\n"
            "底层采用 SQLite WAL 与 FTS5 trigram 分词，兼顾中文全文检索与零外部依赖。\n"
        ).encode("utf-8")
        doc1 = jr.knowledge.ingest_bytes("部署手册", md, filename="deploy.md", collection_ids=[tech_col["id"]])
        doc2 = jr.knowledge.ingest_bytes("部署手册副本", md, filename="deploy_copy.md", collection_ids=[tech_col["id"]])
        assert doc1["chunk_count"] >= 2
        assert doc1["embedded_chunks"] == doc1["chunk_count"]
        # Exact SHA-256 deduplication in files table: only 1 physical file stored!
        assert jr.db.query_one("SELECT COUNT(*) FROM files")[0] == 1
        assert doc1["sha256"] == doc2["sha256"]

        # Seed a global memory whose wording has ZERO character overlap with "服务器部署方案"
        jr.memories.add(jr.owner_id, jr.global_namespace_id, "本地优先原则：容器环境用 Docker 与反向代理托管",
                        source_platform="manual")
        reindex = jr.vectors.reindex_all()
        assert reindex["memories_indexed"] == 1
        # Second reindex skips everything (incremental content hash).
        assert jr.vectors.reindex_all()["memories_indexed"] == 0

        # 2. Cross-conversation raw history + strict privacy isolation.
        jr.events.ingest(
            "import:sillytavern",
            "companion-private-chat",
            [
                EventIn("user", "星舟，我们秘密约定的暗号是北极星。", "2026-12-05T22:00:00+08:00"),
                EventIn("assistant", "记住了，只属于我们的暗号。", "2026-12-05T22:01:00+08:00"),
            ],
            character_id=companion_id,
            title="秘密暗号",
        )
        shared_res = jr.events.ingest(
            "import:chatgpt",
            "chatgpt-work-chat",
            [
                EventIn("user", "上周我在另一段对话里随口提过，服务器前想用 Caddy 做反代。", "2026-12-04T15:00:00+08:00"),
                EventIn("assistant", "Caddy 自动 TLS 很省心，配一个 reverse_proxy 即可。", "2026-12-04T15:01:00+08:00"),
            ],
            title="服务器讨论",
        )
        # Mark the ChatGPT work session shareable across tools (while companion's stays private!).
        with jr.db.tx() as c:
            c.execute("UPDATE sessions SET share_cross_chat=1 WHERE id=?", (shared_res.session_id,))

        # 3. FAST recall: zero outbound API calls, finds knowledge + cross-chat history, enforces isolation!
        egress_before = len(jr.gateway.list_egress())
        fast_cc = jr.recall.recall(cc["id"], "Caddy 反代", mode="fast")
        assert len(jr.gateway.list_egress()) == egress_before  # zero outbound API calls in fast mode!
        assert fast_cc["meta"]["embedding_used"] is False
        assert fast_cc["meta"]["rerank_used"] is False
        assert len(fast_cc["knowledge"]) >= 1
        assert len(fast_cc["history"]) == 1 and "Caddy" in fast_cc["history"][0]["snippet"]

        # Privacy check: Claude Code NEVER sees 星舟's private history; 星舟 NEVER sees tech_col!
        assert jr.recall.recall(cc["id"], "北极星暗号", mode="fast")["history"] == []
        assert len(jr.recall.recall(companion_id, "北极星暗号", mode="fast")["history"]) == 1
        assert jr.recall.recall(companion_id, "Caddy 反代", mode="fast")["knowledge"] == []

        # 4. DEEP recall: hits memory via pure semantic similarity (no shared chars!) + Rerank API!
        deep_cc = jr.recall.recall(cc["id"], "服务器部署方案", mode="deep")
        assert deep_cc["meta"]["embedding_used"] is True
        assert deep_cc["meta"]["rerank_used"] is True
        assert any("Docker" in m["content"] for m in deep_cc["memories"])
        assert deep_cc["knowledge"][0]["rerank_score"] == 0.98
        assert any(e["purpose"] == "deep_rerank" for e in jr.gateway.list_egress())

        # Revoking collection grant blocks knowledge immediately.
        jr.permissions.revoke_collection(cc["id"], tech_col["id"])
        assert jr.recall.recall(cc["id"], "Caddy", mode="fast")["knowledge"] == []


def test_knowledge_and_deep_recall_rest_and_mcp(tmp_path):
    def handler(req: httpx.Request) -> httpx.Response:
        url = str(req.url)
        body = json.loads(req.content.decode("utf-8"))
        if url.endswith("/api/embed"):
            return httpx.Response(200, json={"embeddings": [_semantic_vec(t) for t in body["input"]], "prompt_eval_count": 10})
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore(), transport=transport) as jr:
        with owner_client(jr, base_url="http://127.0.0.1:8730") as c:
            # Configure Ollama embedding model via REST.
            p = c.post("/api/models/providers", json={"name": "Ollama", "kind": "ollama", "base_url": "http://127.0.0.1:11434"}, headers=H).json()
            c.put("/api/models/roles/embedding", json={"provider_id": p["id"], "model": "bge-m3"}, headers=H)

            col = c.post("/api/knowledge/collections", json={"title": "项目笔记"}, headers=H).json()
            doc = c.post("/api/knowledge/documents", json={
                "title": "架构要点",
                "content": "# 检索\nSQLite FTS5 trigram 配合本地 float32 向量与 Rerank API。",
                "collection_ids": [col["id"]],
            }, headers=H).json()
            assert doc["chunk_count"] == 1
            assert c.get("/api/overview").json()["capabilities"]["knowledge"]["available"] is True

            # Authorize an MCP agent to read this collection and run deep recall over /mcp!
            ag = c.post("/api/agents", json={"name": "Cursor", "slug": "cursor", "platform": "cursor"}, headers=H).json()
            c.put(f"/api/knowledge/collections/{col['id']}/grants", json={"principal_id": ag["id"], "read": True}, headers=H)

            h = {"Authorization": "Bearer " + jr.agents.issue_token(ag["id"])["token"]}
            r_mcp = c.post("/mcp?agent=cursor&platform=cursor", headers=h, json={
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "recall_memory", "arguments": {"query": "数据库向量", "mode": "deep"}},
            }).json()["result"]["structuredContent"]
            assert r_mcp["mode"] == "deep"
            assert r_mcp["meta"]["embedding_used"] is True
            assert len(r_mcp["knowledge"]) == 1 and r_mcp["knowledge"][0]["document"] == "架构要点"
            # Global snapshot digest is returned by /api/digests.
            assert "snapshot" in c.get("/api/digests").json()
