"""Unified Eco (Fast) & Deep Thinking Recall + Context Compiler.

Two first-class runtime modes matching real conversational needs:
- **Eco mode** (``mode="eco"`` or alias ``"fast"``):
  Short context budget (~750 tokens), sub-10ms pure local SQLite FTS5 + clarity ranking,
  zero external API latency. Dormant (forgotten) memories remain asleep so quick replies
  stay lean and focused.
- **Deep mode** (``mode="deep"``):
  Long context budget (~3200 tokens), Embedding semantic search + ``/rerank`` API across
  memories, authorized knowledge chunks, and cross-group/cross-platform history snippets
  belonging to the active Soul. Matching Dormant memories are woken up and rehearsed.

Every recall returns ``compiled_context`` — the exact token-budgeted prompt text and
per-section breakdown injected into the model, ensuring 100% UI-to-runtime transparency.
"""

from __future__ import annotations

import math
import time
from typing import Any, Literal, TYPE_CHECKING

from anima.core import textsearch
from anima.core.db import Database
from anima.core.errors import ModelGatewayError, NotFound
from anima.core.services.agents import AgentService, normalize_platform
from anima.core.services.characters import CharacterService
from anima.core.services.digest import DigestService
from anima.core.services.gateway import ModelGateway
from anima.core.services.knowledge import KnowledgeService
from anima.core.services.memories import DORMANT_THRESHOLD, MemoryService, memory_clarity_state
from anima.core.services.permissions import PermissionService
from anima.core.services.vectors import VectorService

if TYPE_CHECKING:
    from anima.core.services.souls import SoulService

RecallMode = Literal["eco", "fast", "deep"]

ECO_TOKEN_BUDGET = 750
DEEP_TOKEN_BUDGET = 3200


def estimate_tokens(text: str) -> int:
    """Transparent CJK + ASCII token estimate (approx. 1.6 CJK chars or 4 ASCII chars per token)."""
    if not text:
        return 0
    ascii_chars = sum(1 for ch in text if ord(ch) < 128)
    non_ascii = len(text) - ascii_chars
    return max(1, int(math.ceil(non_ascii / 1.6 + ascii_chars / 4.0)))


def _truncate_to_tokens(text: str, max_tokens: int) -> str:
    if max_tokens <= 0 or not text:
        return ""
    if estimate_tokens(text) <= max_tokens:
        return text
    # Proportionally trim cleanly on line/char boundary
    ratio = max_tokens / max(1, estimate_tokens(text))
    cut = max(24, int(len(text) * ratio * 0.92))
    return text[:cut].rstrip() + "…"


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
        souls: "SoulService | None" = None,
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
        self.souls = souls

    def recall(
        self,
        principal_id: str,
        query: str,
        *,
        mode: RecallMode = "eco",
        limit: int = 10,
        include_knowledge: bool = True,
        include_history: bool = True,
        knowledge_limit: int = 6,
        history_limit: int = 4,
        rehearse: bool = False,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        use_deep = mode == "deep"
        runtime_mode: Literal["eco", "deep"] = "deep" if use_deep else "eco"
        budget_tokens = DEEP_TOKEN_BUDGET if use_deep else ECO_TOKEN_BUDGET
        clean_q = (query or "").strip()
        notes: list[str] = []

        # 0. Soul state (affect, impression, bound channels)
        soul_info: dict[str, Any] | None = None
        if self.souls and principal_id != self.owner_id:
            try:
                soul_info = self.souls.get_soul(principal_id, include_history=False)
            except NotFound:
                soul_info = None

        # 1. Optional query embedding in Deep mode
        query_vec = None
        emb_cfg = self.gateway.get_role("embedding")
        if use_deep and clean_q:
            if emb_cfg:
                query_vec = self.vectors.embed_query(clean_q)
                if query_vec is None:
                    notes.append("嵌入模型调用失败，已回退本地词法检索")
            else:
                notes.append("未配置 Embedding 模型，深度思考本次未启用语义向量")

        # 2. L1: Subject summary + optional authorized personal base card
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

        # 3. L2: Structured memories (Eco skips dormant; Deep wakes dormant + semantic vector)
        mem_pool_limit = max(limit * 3, 24) if use_deep else max(limit * 2, 16)
        if clean_q:
            raw_mem_hits = self._search_memories(principal_id, clean_q, limit=mem_pool_limit, query_vec=query_vec)
        else:
            raw_mem_hits = self._standing_memories(principal_id, limit=mem_pool_limit, include_dormant=use_deep)

        dormant_skipped = 0
        mem_hits: list[dict[str, Any]] = []
        woken_memory_ids: list[str] = []
        for h in raw_mem_hits:
            state = memory_clarity_state(h)
            h["clarity_state"] = state
            if state == "dormant":
                if not use_deep:
                    dormant_skipped += 1
                    continue
                h["woken_from_dormant"] = True
                woken_memory_ids.append(h["id"])
            else:
                h["woken_from_dormant"] = False
            mem_hits.append(h)

        if dormant_skipped > 0 and not use_deep:
            notes.append(f"节能模式跳过了 {dormant_skipped} 条已沉睡记忆，切换至「深度思考模式」可将其重新唤醒")

        # 4. L3: Authorized knowledge base chunks
        kb_hits: list[dict[str, Any]] = []
        if include_knowledge and clean_q:
            kb_pool_limit = max(knowledge_limit * 3, 18) if use_deep else min(knowledge_limit, 3)
            kb_hits = self.knowledge.search_chunks(principal_id, clean_q, limit=kb_pool_limit, query_vec=query_vec)

        # 5. L4: Cross-group / cross-platform raw history snippets for THIS Soul (strictly isolated)
        hist_hits: list[dict[str, Any]] = []
        if include_history and clean_q:
            hist_pool_limit = max(history_limit * 3, 12) if use_deep else min(history_limit, 2)
            hist_hits = self.search_history(principal_id, clean_q, limit=hist_pool_limit)

        # 6. Deep mode Rerank API across memories + knowledge + history
        rerank_cfg = self.gateway.get_role("rerank")
        rerank_used = False
        if use_deep and clean_q:
            if rerank_cfg:
                try:
                    mem_hits, kb_hits, hist_hits = self._rerank_all(clean_q, mem_hits, kb_hits, hist_hits)
                    rerank_used = True
                except ModelGatewayError as exc:
                    notes.append(f"重排序模型调用失败（{exc}），已保留混合打分顺序")
            else:
                notes.append("未配置重排序（Rerank）模型，深度思考按混合相关度排序")

        effective_mem_limit = limit if use_deep else min(limit, 6)
        effective_kb_limit = knowledge_limit if use_deep else min(knowledge_limit, 2)
        effective_hist_limit = history_limit if use_deep else min(history_limit, 2)

        mem_hits = mem_hits[:effective_mem_limit]
        kb_hits = kb_hits[:effective_kb_limit]
        hist_hits = hist_hits[:effective_hist_limit]
        woken_memory_ids = [h["id"] for h in mem_hits if h.get("woken_from_dormant")]

        # Optional real rehearsal when an actual conversational recall occurs
        if rehearse and self.souls and clean_q:
            for h in mem_hits[:5]:
                try:
                    r_info = self.souls.rehearse_memory(h["id"])
                    h["activation"] = r_info["activation"]
                    h["recall_count"] = r_info["recall_count"]
                    h["clarity_state"] = r_info["clarity_state"]
                except NotFound:
                    pass

        about_me = [h for h in mem_hits if h.get("namespace_kind") == "global"]
        self_lore = [h for h in mem_hits if h.get("namespace_kind") == "character_self"]
        own_mems = [h for h in mem_hits if h.get("namespace_kind") not in ("global", "character_self")]

        compiled = self._compile_context(
            runtime_mode=runtime_mode,
            budget_tokens=budget_tokens,
            soul_info=soul_info,
            summaries=summaries,
            mem_hits=mem_hits,
            kb_hits=kb_hits,
            hist_hits=hist_hits,
            woken_ids=woken_memory_ids,
            dormant_skipped=dormant_skipped,
        )

        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "mode": mode,
            "runtime_mode": runtime_mode,
            "as_principal_id": principal_id,
            "query": clean_q,
            "readable_namespaces": self.permissions.readable_namespaces(principal_id),
            "readable_collections": self.permissions.readable_collections(principal_id),
            "soul": soul_info,
            "summaries": summaries,
            "memories": mem_hits,
            "about_me": about_me,
            "own_memories": own_mems,
            "self_lore": self_lore,
            "knowledge": kb_hits,
            "history": hist_hits,
            "compiled_context": compiled,
            # Keep ``hits`` for backward compatibility with existing REST clients & tests.
            "hits": mem_hits,
            "meta": {
                "mode": mode,
                "runtime_mode": runtime_mode,
                "budget_tokens": budget_tokens,
                "estimated_tokens": compiled["estimated_tokens"],
                "latency_ms": latency_ms,
                "embedding_used": query_vec is not None,
                "embedding_model": emb_cfg["model"] if emb_cfg else None,
                "rerank_used": rerank_used,
                "rerank_model": rerank_cfg["model"] if rerank_cfg else None,
                "dormant_skipped": dormant_skipped,
                "woken_count": len(woken_memory_ids),
                "notes": notes,
            },
        }

    # ------------------------------------------------------------------ context compiler

    def _compile_context(
        self,
        *,
        runtime_mode: Literal["eco", "deep"],
        budget_tokens: int,
        soul_info: dict[str, Any] | None,
        summaries: dict[str, Any],
        mem_hits: list[dict[str, Any]],
        kb_hits: list[dict[str, Any]],
        hist_hits: list[dict[str, Any]],
        woken_ids: list[str],
        dormant_skipped: int,
    ) -> dict[str, Any]:
        is_deep = runtime_mode == "deep"
        sections: list[dict[str, Any]] = []
        used = 0

        def push(sec_id: str, label: str, body: str, count: int) -> None:
            nonlocal used
            text = body.strip()
            if not text:
                return
            rem = budget_tokens - used
            if rem <= 24:
                return
            block = f"## {label}\n{text}"
            tok = estimate_tokens(block)
            if tok > rem:
                block = _truncate_to_tokens(block, rem)
                tok = estimate_tokens(block)
            sections.append({"id": sec_id, "label": label, "count": count, "tokens": tok, "text": block})
            used += tok

        # 1. Soul Affect & Impression (only for this Soul!)
        if soul_info:
            aff = soul_info.get("affect") or {}
            lines: list[str] = []
            if soul_info.get("affect_enabled"):
                lines.append(
                    f"当前心境：{aff.get('mood', '平静')}（亲近 {int(round(aff.get('warmth', 0.5) * 100))}% · "
                    f"信任 {int(round(aff.get('trust', 0.5) * 100))}%）"
                    + (f" — {aff['mood_note']}" if aff.get("mood_note") else "")
                )
            imp = aff.get("impression") or (summaries.get("own", {}) or {}).get("summary", "")
            if imp:
                lines.append(f"你眼中的用户：{imp if is_deep else imp[:140]}")
            if is_deep and soul_info.get("channels"):
                ch_labels = [c["label"] for c in soul_info["channels"][:4]]
                lines.append(f"已连通渠道：{'、'.join(ch_labels)}")
            push("soul_state", f"{soul_info['name']} · 心境与印象", "\n".join(lines), len(lines))
        elif summaries.get("own", {}).get("summary"):
            push("soul_state", "灵魂印象摘要", summaries["own"]["summary"], 1)

        # 2. Vivid / Pinned / Fading Memories
        normal_mems = [m for m in mem_hits if not m.get("woken_from_dormant")]
        if normal_mems:
            max_items = 10 if is_deep else 5
            lines = []
            for m in normal_mems[:max_items]:
                tags = []
                if m.get("pinned"):
                    tags.append("铭刻")
                if m.get("emotion_tag"):
                    tags.append(m["emotion_tag"])
                if m.get("source_channel"):
                    tags.append(m["source_channel"])
                elif m.get("source_platform"):
                    tags.append(m["source_platform"])
                prefix = f"[{' · '.join(tags)}] " if tags else ""
                lines.append(f"- {prefix}{m['content']}")
            push("vivid_memories", "鲜活与铭刻记忆", "\n".join(lines), len(lines))

        # 3. Woken Dormant Memories (Deep Thinking exclusive!)
        woken_mems = [m for m in mem_hits if m.get("woken_from_dormant")]
        if is_deep and woken_mems:
            lines = [f"- [深度唤醒] {m['content']}" for m in woken_mems[:6]]
            push("woken_memories", "重新唤醒的沉睡记忆", "\n".join(lines), len(lines))

        # 4. Optional Authorized Personal Card (only if user explicitly granted)
        if summaries.get("global", {}).get("summary") and (is_deep or not normal_mems):
            gsum = summaries["global"]["summary"]
            push("personal_card", "用户主动递交的基础名片", gsum if is_deep else gsum[:120], 1)

        # 5. Authorized Knowledge Base
        if kb_hits:
            max_kb = 5 if is_deep else 1
            lines = []
            for k in kb_hits[:max_kb]:
                excerpt = k["content"] if is_deep else k["content"][:110]
                lines.append(f"- 《{k['document_title']}》：{excerpt}")
            push("knowledge", "授权知识库参考", "\n".join(lines), len(lines))

        # 6. Cross-group / Cross-platform Raw History (Deep Thinking prioritized)
        if hist_hits and is_deep:
            lines = []
            for h in hist_hits[:4]:
                ch_tag = h.get("channel_label") or h.get("source_platform") or "历史对话"
                lines.append(f"[{ch_tag} · {h['session_title']}]\n{h['snippet']}")
            push("history", "跨群/跨平台历史原文回溯", "\n\n".join(lines), len(lines))

        full_text = "\n\n".join(s["text"] for s in sections)
        return {
            "mode": runtime_mode,
            "budget_tokens": budget_tokens,
            "estimated_tokens": estimate_tokens(full_text) if full_text else 0,
            "sections": sections,
            "text": full_text,
            "woken_memory_ids": woken_ids,
            "dormant_skipped": dormant_skipped,
        }

    # ------------------------------------------------------------------ internals

    def _standing_memories(self, principal_id: str, *, limit: int, include_dormant: bool) -> list[dict[str, Any]]:
        readable = self.permissions.readable_namespaces(principal_id)
        if not readable:
            return []
        marks = ",".join("?" * len(readable))
        cond = "" if include_dormant else f" AND (m.pinned=1 OR m.activation >= {DORMANT_THRESHOLD})"
        rows = self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE m.namespace_id IN ({marks}) AND m.deleted_at IS NULL AND m.temporal != 'expired'{cond}"
            " ORDER BY m.pinned DESC, (m.importance * 0.55 + m.activation * 0.45) DESC, m.updated_at DESC"
            " LIMIT ?",
            [*readable, limit],
        )
        out = []
        for r in rows:
            d = dict(r)
            d["score"] = round(float(d["importance"]) * 0.55 + float(d["activation"]) * 0.45, 4)
            d["explanation"] = {
                "namespace": d["namespace_title"],
                "namespace_kind": d["namespace_kind"],
                "importance": d["importance"],
                "activation": d["activation"],
                "status": f"{d['realm']} / {d['epistemic']} / {d['temporal']}",
            }
            out.append(d)
        return out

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
        """Permission-scoped cross-group / cross-platform search over ``raw_events_fts`` with ±1 turn context."""
        session_ids = self._readable_session_ids(principal_id)
        if not session_ids:
            return []
        marks = ",".join("?" * len(session_ids))
        candidates: dict[str, dict[str, Any]] = {}

        expr = textsearch.trigram_match_expr(query)
        if expr:
            for r in self.db.query(
                "SELECT e.rowid AS _rowid, e.id, e.session_id, e.role, e.content, e.occurred_at,"
                " s.title AS session_title, s.platform, s.character_id, s.channel_label"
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
                " s.title AS session_title, s.platform, s.character_id, s.channel_label"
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
                "channel_label": item.get("channel_label") or "",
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
        # Character sees ONLY its own sessions (across all its bound groups/platforms) + explicitly shared sessions.
        if self.db.query_one("SELECT 1 FROM characters WHERE id=?", (principal_id,)):
            rows = self.db.query(
                "SELECT id FROM sessions WHERE character_id=? OR soul_id=? OR share_cross_chat=1",
                (principal_id, principal_id),
            )
            return [r["id"] for r in rows]
        # Assistant/Agent sees ONLY sessions in its own namespace / soul_id + explicitly shared sessions.
        ag = self.db.query_one("SELECT namespace_id FROM agents WHERE id=?", (principal_id,))
        if ag:
            rows = self.db.query(
                "SELECT id FROM sessions WHERE namespace_id=? OR soul_id=? OR share_cross_chat=1",
                (ag["namespace_id"], principal_id),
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
        refs: list[tuple[str, int, str]] = []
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
