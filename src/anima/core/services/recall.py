"""Unified Fast & Deep Recall engine: Global Summary + Memories + Knowledge Base + Cross-Chat History.

- **Fast mode** (``mode="fast"``): pure local SQLite FTS5 + bigram fallback across memories,
  authorized knowledge chunks, and cross-conversation history snippets. Sub-10ms, zero
  outbound API calls.
- **Deep mode** (``mode="deep"``): calls the configured Embedding API to score semantic
  similarity across all authorized memories & knowledge chunks, expands the candidate pool,
  and calls the configured Rerank API (``/rerank``) to re-score the top cross-source
  candidates. Gracefully falls back when Embedding or Rerank is not configured and always
  reports honestly in ``meta`` what actually ran.
"""

from __future__ import annotations

import time
from typing import Any, Literal

from anima.core import textsearch
from anima.core.db import Database
from anima.core.errors import ModelGatewayError, NotFound
from anima.core.services.agents import AgentService, normalize_platform
from anima.core.services.characters import CharacterService
from anima.core.services.digest import DigestService
from anima.core.services.gateway import ModelGateway
from anima.core.services.knowledge import KnowledgeService
from anima.core.services.memories import MemoryService
from anima.core.services.permissions import PermissionService
from anima.core.services.vectors import VectorService

RecallMode = Literal["fast", "deep"]


class RecallService:
    def __init__(
        self,
        db: Database,
        owner_id: str,
        global_namespace_id: str,
        permissions: PermissionService,
        memories: MemoryService,
        knowledge: KnowledgeService,
        vectors: VectorService,
        gateway: ModelGateway,
        digests: DigestService,
        characters: CharacterService,
        agents: AgentService,
    ) -> None:
        self.db = db
        self.owner_id = owner_id
        self.global_namespace_id = global_namespace_id
        self.permissions = permissions
        self.memories = memories
        self.knowledge = knowledge
        self.vectors = vectors
        self.gateway = gateway
        self.digests = digests
        self.characters = characters
        self.agents = agents

    def recall(
        self,
        principal_id: str,
        query: str,
        *,
        mode: RecallMode = "fast",
        limit: int = 10,
        include_knowledge: bool = True,
        include_history: bool = True,
        knowledge_limit: int = 6,
        history_limit: int = 4,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        use_deep = mode == "deep"
        notes: list[str] = []

        # 1. Optional query embedding in Deep mode
        query_vec = None
        emb_cfg = self.gateway.get_role("embedding")
        if use_deep:
            if emb_cfg:
                query_vec = self.vectors.embed_query(query)
                if query_vec is None:
                    notes.append("嵌入模型调用失败，已回退本地词法检索")
            else:
                notes.append("未配置 Embedding 模型，深度检索本次未启用语义向量")

        # 2. L1: Global + Subject summaries
        summaries: dict[str, Any] = {}
        if self.permissions.can(principal_id, self.global_namespace_id, "read"):
            summaries["global"] = self.digests.refresh("global", "global", use_llm=False)
        try:
            ag = self.agents.get(principal_id)
            summaries["own"] = self.digests.refresh("agent", ag["id"], use_llm=False)
        except NotFound:
            try:
                ch = self.characters.get(principal_id)
                summaries["own"] = self.digests.refresh("character", ch["id"], use_llm=False)
            except NotFound:
                pass

        # 3. L2: Structured memories (FTS5 + optional vector recall in deep mode)
        mem_pool_limit = max(limit * 3, 24) if use_deep else limit
        mem_hits = self._search_memories(principal_id, query, limit=mem_pool_limit, query_vec=query_vec)

        # 4. L3: Authorized knowledge base chunks
        kb_hits: list[dict[str, Any]] = []
        if include_knowledge:
            kb_pool_limit = max(knowledge_limit * 3, 18) if use_deep else knowledge_limit
            kb_hits = self.knowledge.search_chunks(principal_id, query, limit=kb_pool_limit, query_vec=query_vec)

        # 5. L4: Cross-conversation raw history snippets (ChatGPT Reference Chat History equivalent)
        hist_hits: list[dict[str, Any]] = []
        if include_history:
            hist_pool_limit = max(history_limit * 3, 12) if use_deep else history_limit
            hist_hits = self.search_history(principal_id, query, limit=hist_pool_limit)

        # 6. Deep mode Rerank API across memories + knowledge + history
        rerank_cfg = self.gateway.get_role("rerank")
        rerank_used = False
        if use_deep:
            if rerank_cfg:
                try:
                    mem_hits, kb_hits, hist_hits = self._rerank_all(query, mem_hits, kb_hits, hist_hits)
                    rerank_used = True
                except ModelGatewayError as exc:
                    notes.append(f"重排序模型调用失败（{exc}），已保留混合打分顺序")
            else:
                notes.append("未配置重排序（Rerank）模型，深度检索按混合相关度排序")

        mem_hits = mem_hits[:limit]
        kb_hits = kb_hits[:knowledge_limit]
        hist_hits = hist_hits[:history_limit]

        about_me = [h for h in mem_hits if h.get("namespace_kind") == "global"]
        self_lore = [h for h in mem_hits if h.get("namespace_kind") == "character_self"]
        own_mems = [h for h in mem_hits if h.get("namespace_kind") not in ("global", "character_self")]

        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "mode": mode,
            "as_principal_id": principal_id,
            "query": query,
            "readable_namespaces": self.permissions.readable_namespaces(principal_id),
            "readable_collections": self.permissions.readable_collections(principal_id),
            "summaries": summaries,
            "memories": mem_hits,
            "about_me": about_me,
            "own_memories": own_mems,
            "self_lore": self_lore,
            "knowledge": kb_hits,
            "history": hist_hits,
            # Keep ``hits`` for backward compatibility with existing REST clients & tests.
            "hits": mem_hits,
            "meta": {
                "mode": mode,
                "latency_ms": latency_ms,
                "embedding_used": query_vec is not None,
                "embedding_model": emb_cfg["model"] if emb_cfg else None,
                "rerank_used": rerank_used,
                "rerank_model": rerank_cfg["model"] if rerank_cfg else None,
                "notes": notes,
            },
        }

    # ------------------------------------------------------------------ internals

    def _search_memories(self, principal_id: str, query: str, *, limit: int,
                         query_vec) -> list[dict[str, Any]]:
        base_hits = self.memories.search(principal_id, query, limit=limit)
        if query_vec is None:
            return base_hits

        q_arr, mk = query_vec
        readable = self.permissions.readable_namespaces(principal_id)
        if not readable:
            return base_hits
        marks = ",".join("?" * len(readable))
        allowed_rows = self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE m.namespace_id IN ({marks}) AND m.deleted_at IS NULL AND m.temporal != 'expired' LIMIT 2000",
            readable,
        )
        allowed_map = {r["id"]: dict(r) for r in allowed_rows}
        sem_scores = self.vectors.score_candidates("memory", q_arr, mk, allowed_map.keys())

        by_id: dict[str, dict[str, Any]] = {h["id"]: h for h in base_hits}
        for mid, sim in sorted(sem_scores.items(), key=lambda kv: kv[1], reverse=True)[:max(limit * 2, 24)]:
            if sim < 0.25:
                continue
            row = by_id.get(mid)
            if row is None:
                row = allowed_map[mid]
                row["explanation"] = {
                    "namespace": row["namespace_title"],
                    "namespace_kind": row["namespace_kind"],
                    "lexical_overlap": 0.0,
                    "importance": row["importance"],
                    "activation": row["activation"],
                    "status": f"{row['realm']} / {row['epistemic']} / {row['temporal']}",
                }
                by_id[mid] = row
            lex = float(row.get("explanation", {}).get("lexical_overlap", 0.0))
            row["semantic_score"] = round(sim, 4)
            row["explanation"]["semantic_similarity"] = round(sim, 4)
            hybrid = (max(lex, sim) * 0.72 + (lex + sim) * 0.14) * (0.65 + 0.35 * row["importance"])
            row["score"] = round(hybrid, 4)

        merged = list(by_id.values())
        merged.sort(key=lambda h: float(h.get("score") or 0.0), reverse=True)
        return merged[:limit]

    def search_history(self, principal_id: str, query: str, *, limit: int = 5) -> list[dict[str, Any]]:
        """Permission-scoped cross-conversation search over ``raw_events_fts`` with ±1 turn context."""
        session_ids = self._readable_session_ids(principal_id)
        if not session_ids:
            return []
        marks = ",".join("?" * len(session_ids))
        candidates: dict[str, dict[str, Any]] = {}

        expr = textsearch.trigram_match_expr(query)
        if expr:
            for r in self.db.query(
                "SELECT e.rowid AS _rowid, e.id, e.session_id, e.role, e.content, e.occurred_at,"
                " s.title AS session_title, s.platform, s.character_id"
                " FROM raw_events_fts f JOIN raw_events e ON e.rowid=f.rowid"
                " JOIN sessions s ON s.id=e.session_id"
                f" WHERE raw_events_fts MATCH ? AND e.session_id IN ({marks}) LIMIT 200",
                [expr, *session_ids],
            ):
                candidates.setdefault(r["id"], dict(r))

        like_terms = [t for t in textsearch.terms(query) if len(t) < 3]
        if len(candidates) < limit * 3:
            like_terms += sorted(g for g in textsearch.bigrams(query) if len(g) == 2)
        for term in list(dict.fromkeys(like_terms))[:12]:
            for r in self.db.query(
                "SELECT e.rowid AS _rowid, e.id, e.session_id, e.role, e.content, e.occurred_at,"
                " s.title AS session_title, s.platform, s.character_id"
                " FROM raw_events e JOIN sessions s ON s.id=e.session_id"
                f" WHERE e.content LIKE ? AND e.session_id IN ({marks}) LIMIT 100",
                [f"%{term}%", *session_ids],
            ):
                candidates.setdefault(r["id"], dict(r))

        scored: list[dict[str, Any]] = []
        for row in candidates.values():
            lex = textsearch.overlap_score(query, row["content"])
            if lex <= 0:
                continue
            row["score"] = round(lex, 4)
            row["source_platform"] = normalize_platform(row.get("platform") or "")
            scored.append(row)
        scored.sort(key=lambda x: (x["score"], x["occurred_at"]), reverse=True)

        # Pick top distinct non-overlapping conversation windows (±1 neighbor turn for natural context).
        out: list[dict[str, Any]] = []
        seen_sessions: dict[str, int] = {}
        covered_event_ids: set[str] = set()
        for item in scored:
            if item["id"] in covered_event_ids:
                continue
            sid = item["session_id"]
            if seen_sessions.get(sid, 0) >= 2:
                continue
            seen_sessions[sid] = seen_sessions.get(sid, 0) + 1
            turns = self.db.query(
                "SELECT id, role, content, occurred_at FROM raw_events"
                " WHERE session_id=? ORDER BY occurred_at, seq, rowid",
                (sid,),
            )
            turn_list = [dict(t) for t in turns]
            pos = next((i for i, t in enumerate(turn_list) if t["id"] == item["id"]), 0)
            window = turn_list[max(0, pos - 1):min(len(turn_list), pos + 2)]
            covered_event_ids.update(t["id"] for t in window)
            snippet = "\n".join(
                f"{'我' if t['role'] == 'user' else '对方' if t['role'] == 'assistant' else '旁白'}：{t['content']}"
                for t in window
            )
            out.append({
                "event_id": item["id"],
                "session_id": sid,
                "session_title": item["session_title"] or "未命名对话",
                "source_platform": item["source_platform"],
                "occurred_at": item["occurred_at"],
                "matched_content": item["content"],
                "snippet": snippet,
                "turns": window,
                "score": item["score"],
            })
            if len(out) >= limit:
                break
        return out

    def _readable_session_ids(self, principal_id: str) -> list[str]:
        if principal_id == self.owner_id:
            return [r["id"] for r in self.db.query("SELECT id FROM sessions")]
        # Character sees its own sessions + sessions explicitly opted into cross-chat sharing.
        if self.db.query_one("SELECT 1 FROM characters WHERE id=?", (principal_id,)):
            rows = self.db.query(
                "SELECT id FROM sessions WHERE character_id=? OR share_cross_chat=1", (principal_id,)
            )
            return [r["id"] for r in rows]
        # Agent/plugin sees sessions in its own namespace + sessions explicitly opted into cross-chat sharing.
        ag = self.db.query_one("SELECT namespace_id FROM agents WHERE id=?", (principal_id,))
        if ag:
            rows = self.db.query(
                "SELECT id FROM sessions WHERE namespace_id=? OR share_cross_chat=1", (ag["namespace_id"],)
            )
            return [r["id"] for r in rows]
        return []

    def _rerank_all(
        self,
        query: str,
        mem_hits: list[dict[str, Any]],
        kb_hits: list[dict[str, Any]],
        hist_hits: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        docs: list[str] = []
        refs: list[tuple[str, int, str]] = []  # (bucket, index, ref_id)
        for i, m in enumerate(mem_hits[:24]):
            docs.append(m["content"])
            refs.append(("mem", i, m["id"]))
        for i, k in enumerate(kb_hits[:18]):
            docs.append(k["content"])
            refs.append(("kb", i, k["id"]))
        for i, h in enumerate(hist_hits[:10]):
            docs.append(h["snippet"])
            refs.append(("hist", i, h["event_id"]))
        if not docs:
            return mem_hits, kb_hits, hist_hits

        ranked = self.gateway.rerank(query, docs, top_n=len(docs), item_refs=[r[2] for r in refs])
        score_map = {idx: score for idx, score in ranked}

        def apply(bucket: str, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
            for idx, (b, orig_i, _) in enumerate(refs):
                if b == bucket and idx in score_map:
                    sc = round(score_map[idx], 4)
                    items[orig_i]["rerank_score"] = sc
                    items[orig_i]["score"] = sc
                    if "explanation" in items[orig_i] and isinstance(items[orig_i]["explanation"], dict):
                        items[orig_i]["explanation"]["rerank_score"] = sc
            return sorted(items, key=lambda x: float(x.get("rerank_score", x.get("score", 0.0))), reverse=True)

        return apply("mem", mem_hits), apply("kb", kb_hits), apply("hist", hist_hits)
