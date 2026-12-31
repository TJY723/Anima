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
from collections.abc import Iterable
from datetime import timedelta
from typing import TYPE_CHECKING, Any, Literal

from anima.core import textsearch
from anima.core.db import Database
from anima.core.errors import ModelGatewayError, NotFound, PolicyViolation
from anima.core.services import corrections
from anima.core.services.agents import AgentService, normalize_platform
from anima.core.services.characters import CharacterService
from anima.core.services.chat_scope import whose
from anima.core.services.digest import DigestService
from anima.core.services.events import EventService
from anima.core.services.gateway import ModelGateway
from anima.core.services.knowledge import KnowledgeService
from anima.core.services.memories import DORMANT_THRESHOLD, MemoryService, memory_clarity_state
from anima.core.services.pen import moment
from anima.core.services.people import PeopleService
from anima.core.services.permissions import PermissionService
from anima.core.services.relationship_signals import read_turn
from anima.core.services.relationships import RelationshipService
from anima.core.services.remembering import Asked, asks, for_app, looked_up, told
from anima.core.services.vectors import VectorService

if TYPE_CHECKING:
    from anima.core.services.circle import CircleService
    from anima.core.services.dates import DateService
    from anima.core.services.life import LifeService
    from anima.core.services.manner import MannerService
    from anima.core.services.souls import SoulService
    from anima.core.services.together import Together
    from anima.core.services.world import WorldService

RecallMode = Literal["auto", "eco", "fast", "deep"]
Audience = Literal["dm", "group", "public"]

ECO_TOKEN_BUDGET = 750
DEEP_TOKEN_BUDGET = 3200
_DEEP_CUES = ("上次", "记得", "之前", "那次", "以前", "曾经", "文档", "资料", "记录", "原文", "约定", "为什么", "目标")


def _allowed_visibilities(audience: Audience) -> tuple[str, ...] | None:
    if audience == "group":
        return ("shareable", "public")
    if audience == "public":
        return ("public",)
    if audience != "dm":
        raise PolicyViolation("未知的对话场合")
    return None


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
        people: PeopleService | None = None,
        relationships: RelationshipService | None = None,
        world: "WorldService | None" = None,
        dates: "DateService | None" = None,
        life: "LifeService | None" = None,
        manner: "MannerService | None" = None,
        circle: "CircleService | None" = None,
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
        self.people = people
        self.relationships = relationships
        self.world = world
        self.together: Together | None = None  # Needs this service itself, so it is set afterwards.
        self.dates = dates
        self.life = life
        self.manner = manner
        self.circle = circle

    def recall(
        self,
        principal_id: str,
        query: str,
        *,
        mode: RecallMode = "eco",
        audience: Audience = "dm",
        sender_platform: str | None = None,
        sender_external_id: str | None = None,
        limit: int = 10,
        include_knowledge: bool = True,
        include_history: bool = True,
        include_relationship: bool = True,
        knowledge_limit: int = 6,
        history_limit: int = 4,
        rehearse: bool = False,
        local_only: bool = False,
        log_access: bool = True,
        skip_events: frozenset[str] = frozenset(),
        include_manner: bool = True,
        lookup: bool = False,
        conversation: bool = False,
        only_memories: frozenset[str] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        clean_q = (query or "").strip()
        # ``lookup`` marks a search made by an application, which is a question about the past in any wording.
        asked = looked_up(clean_q) if lookup else asks(clean_q)
        notes: list[str] = []
        allowed_vis = _allowed_visibilities(audience)
        address = None
        other_sender = False
        person = self.owner_id
        if sender_platform is not None or sender_external_id is not None:
            if not self.people or not sender_platform or not sender_external_id:
                raise PolicyViolation("识别人物需要同时提供平台与账号 ID")
            person = self.people.resolve(sender_platform, sender_external_id)
            address = self.people.address(person, principal_id, audience)
            other_sender = person != self.owner_id
            # An unknown or different sender in a DM must not inherit the owner's private context.
            if other_sender and audience == "dm":
                allowed_vis = ("public",)
        personal = audience == "dm" and not other_sender
        # A one-answer exclusion is an allowlist, including the empty set. Search locally, then
        # intersect it with current grants before rehearsal, ranking, logging and prompt assembly.
        # Summaries, relationship hints and old dialogue can repeat a fact without its source ID.
        if only_memories is not None:
            local_only = True
            include_history = include_relationship = include_knowledge = False
        personal_context = personal and only_memories is None

        # 0. Soul state (modules, values, will, affect, channels)
        soul_info: dict[str, Any] | None = None
        own_readable = self.permissions.may_use_personal_space(principal_id)
        if self.souls and principal_id != self.owner_id and own_readable:
            try:
                soul_info = self.souls.get_soul(principal_id, include_history=False)
                soul_info.pop("appearance", None)
            except NotFound:
                soul_info = None

        mods = (soul_info or {}).get("modules") or {
            "memory": True, "forgetting": True, "knowledge": True,
            "persona_facets": True, "affect": True, "values_self": True,
            "will": False, "deliberation": True,
        }
        forgetting_on = bool(mods.get("forgetting", True))
        # A collection grant does not authorize relaying the documents to a shared audience.
        knowledge_on = bool(mods.get("knowledge", True)) and include_knowledge and personal

        # Profiles, long-term goals and cached digests can mix private and public
        # sources. Only pass explicitly shareable fields to a shared audience.
        if not personal and soul_info:
            soul_info = {k: soul_info[k] for k in ("id", "name", "soul_type", "modules", "preset")}

        # 0b. Hybrid Sentinel: auto escalation (Eco <-> Deep) + budget fallback
        auto_escalated = False
        escalation_reason = ""
        if mode == "auto":
            if mods.get("deliberation", True):
                if clean_q and (asked or any(cue in clean_q for cue in _DEEP_CUES)):
                    runtime_mode: Literal["eco", "deep"] = "deep"
                    auto_escalated = True
                    escalation_reason = "检测到历史/文档精确回溯意图，自动升档为深度思考"
                elif clean_q and forgetting_on and only_memories is None:
                    # Quick local probe: would an exact match hit a dormant memory?
                    probe = self.memories.search(
                        principal_id, clean_q, limit=6, allowed_visibilities=allowed_vis, log_access=False
                    )
                    if any(memory_clarity_state(p) == "dormant" for p in probe):
                        runtime_mode = "deep"
                        auto_escalated = True
                        escalation_reason = "检测到沉睡记忆命中候选，自动升档唤醒"
                    else:
                        runtime_mode = "eco"
                else:
                    runtime_mode = "eco"
            else:
                runtime_mode = "eco"
        elif mode == "deep":
            runtime_mode = "deep"
        else:
            runtime_mode = "eco"

        use_deep = runtime_mode == "deep"
        if use_deep and not local_only:
            policy = self.gateway.get_policy()
            budget = int(policy.get("daily_token_budget") or 0)
            if budget > 0 and self.gateway.tokens_used_today()["total_tokens"] >= budget:
                if policy.get("fallback_to_eco_on_budget", True):
                    use_deep = False
                    runtime_mode = "eco"
                    auto_escalated = False
                    notes.append("今天的模型用量已到上限，这次改用本机快速查找")

        budget_tokens = DEEP_TOKEN_BUDGET if use_deep else ECO_TOKEN_BUDGET

        # 1. Optional query embedding in Deep mode
        query_vec = None
        emb_cfg = None if local_only else self.gateway.get_role("embedding")
        if use_deep and clean_q and not local_only:
            if emb_cfg:
                query_vec = self.vectors.embed_query(clean_q)
                if query_vec is None:
                    notes.append("语义查找暂时不可用，这次按关键词查找")
            else:
                notes.append("还没有配置语义查找模型，这次按关键词查找")

        # 2. L1: Subject summary + optional authorized personal base card (O(1) cached read)
        summaries: dict[str, Any] = {}
        if personal_context and self.permissions.can(principal_id, self.global_namespace_id, "read"):
            summaries["global"] = self.digests.get_or_local("global", "global")
        if only_memories is not None and soul_info:
            soul_info = {k: v for k, v in soul_info.items() if k in ("id", "name", "soul_type", "modules", "preset", "persona")}
        elif soul_info and soul_info.get("digest"):
            summaries["own"] = soul_info["digest"]
        elif personal_context and principal_id != self.owner_id and own_readable:
            try:
                ag = self.agents.get(principal_id)
                summaries["own"] = self.digests.get_or_local("agent", ag["id"])
            except NotFound:
                try:
                    ch = self.characters.get(principal_id)
                    summaries["own"] = self.digests.get_or_local("character", ch["id"])
                except NotFound:
                    pass

        # 3. L2: Structured memories (Audience Gate + Eco skips dormant; Deep wakes dormant + semantic vector)
        mem_pool_limit = max(limit * 3, 24) if use_deep else max(limit * 2, 16)
        if only_memories is not None:
            # An edit can remove every search term. Select the surviving receipt IDs directly
            # under the same visibility, expiry and namespace checks as an ordinary lookup.
            raw_mem_hits = self._standing_memories(
                principal_id, limit=mem_pool_limit, include_dormant=use_deep or not forgetting_on,
                allowed_visibilities=allowed_vis, only_memories=only_memories,
            )
        elif clean_q:
            raw_mem_hits = self._search_memories(
                principal_id, clean_q, limit=mem_pool_limit, query_vec=query_vec, allowed_visibilities=allowed_vis
            )
        else:
            raw_mem_hits = self._standing_memories(
                principal_id,
                limit=mem_pool_limit,
                include_dormant=(use_deep or not forgetting_on),
                allowed_visibilities=allowed_vis,
            )

        if only_memories is None and asked and (asked.units or asked.me) and not any(asked.answers(h) for h in raw_mem_hits):
            # Only the owner's own chat also gets what merely might answer it. Elsewhere that would spill unrelated notes.
            seen = {h["id"] for h in raw_mem_hits}
            raw_mem_hits += [h for h in self.memories.wider(
                principal_id, self.permissions.readable_namespaces(principal_id), asked.touches, limit=limit,
                more=limit if personal and use_deep and soul_info and not lookup and query_vec is None else 0,
                allowed_visibilities=allowed_vis) if h["id"] not in seen]

        updates = corrections.pending(self.db, principal_id) if soul_info else {}
        blocked = corrections.superseded(self.db, principal_id, updates) if personal and soul_info else corrections.Superseded(())
        recent_plan = None
        if conversation and personal_context and not lookup:
            raw_mem_hits = corrections.for_chat(self.db, updates, self.owner_id, clean_q, raw_mem_hits)
            recent_plan = corrections.recent(updates, clean_q)
        else:
            raw_mem_hits = [h for h in raw_mem_hits if h["id"] not in updates]
        if blocked.old:
            summaries.pop("own", None)
            if blocked((soul_info.get("affect") or {}).get("impression") or ""):
                soul_info = {**soul_info, "affect": {**soul_info["affect"], "impression": ""}}
        blocked_private_count = self._count_shielded_memories(principal_id, allowed_vis)

        dormant_skipped = 0
        mem_hits: list[dict[str, Any]] = []
        woken_memory_ids: list[str] = []
        for h in raw_mem_hits:
            if h.get("owner_kind") == "user" and (not personal or principal_id != self.owner_id):
                h.pop("owner_name", None)
            state = memory_clarity_state(h) if forgetting_on else ("pinned" if h.get("pinned") else "vivid")
            h["clarity_state"] = state
            if forgetting_on and state == "dormant" and not h.get("cue"):
                if not use_deep:
                    dormant_skipped += 1
                    continue
                h["woken_from_dormant"] = True
                woken_memory_ids.append(h["id"])
            else:
                h["woken_from_dormant"] = False
            mem_hits.append(h)

        if dormant_skipped > 0 and not use_deep:
            notes.append(f"有 {dormant_skipped} 条沉睡的记忆没有参与，切换到「深度」可以重新想起")
        if blocked_private_count > 0:
            notes.append(f"这个场合不能提起的私密内容有 {blocked_private_count} 条，已拦下")

        # 4. L3: Authorized knowledge base chunks
        kb_hits: list[dict[str, Any]] = []
        if knowledge_on and clean_q:
            kb_pool_limit = max(knowledge_limit * 3, 18) if use_deep else min(knowledge_limit, 3)
            kb_hits = self.knowledge.search_chunks(principal_id, clean_q, limit=kb_pool_limit, query_vec=query_vec)

        # Raw events lack a reliable audience label. Never infer that they are safe for groups.
        hist_hits: list[dict[str, Any]] = []
        if include_history and clean_q and personal:
            hist_pool_limit = max(history_limit * 3, 12) if use_deep else min(history_limit, 2)
            hist_hits = self.search_history(principal_id, clean_q, limit=hist_pool_limit,
                                            local_names=local_only or not use_deep, skip=skip_events)
            hist_hits = [h for h in hist_hits if not any(blocked(t["content"]) for t in h["turns"])]

        # 6. Deep mode Rerank API across memories + knowledge + history
        rerank_cfg = None if local_only else self.gateway.get_role("rerank")
        rerank_used = False
        if use_deep and clean_q and not local_only:
            if rerank_cfg:
                try:
                    mem_hits, kb_hits, hist_hits = self._rerank_all(clean_q, mem_hits, kb_hits, hist_hits)
                    rerank_used = True
                except ModelGatewayError as exc:
                    notes.append(f"结果排序模型调用失败（{exc}），已使用默认排序")
            else:
                notes.append("还没有配置结果排序模型，使用默认排序")

        # Words the owner tied to a memory outweigh every guess at what fits.
        mem_hits.sort(key=lambda h: 0 if h.get("cue") else 1 if asked and asked.answers(h) else 2)
        count = int(self.gateway.get_policy()["recall_count"])
        if rehearse:
            limit = max(limit, count)
        effective_mem_limit = limit if use_deep else min(limit, max(6, count))
        effective_kb_limit = knowledge_limit if use_deep else min(knowledge_limit, 2)
        effective_hist_limit = history_limit if use_deep else min(history_limit, 2)

        mem_hits = mem_hits[:effective_mem_limit]
        if asked:  # What answers the question is read first, before what is always in mind.
            mem_hits.sort(key=lambda h: not asked.answers(h))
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
                    h["clarity_state"] = r_info["clarity_state"] if forgetting_on else ("pinned" if h.get("pinned") else "vivid")
                except NotFound:
                    pass

        for hit in mem_hits:
            if hit.get("namespace_kind") == "project" and hit.get("owner_kind") == "user":
                hit["project_title"] = hit.get("namespace_title") or hit.get("namespace")
        about_me = [h for h in mem_hits if h.get("namespace_kind") == "global"]
        self_lore = [h for h in mem_hits if h.get("namespace_kind") == "character_self"]
        projects = [
            h for h in mem_hits if h.get("namespace_kind") == "project" and h.get("owner_kind") == "user"
        ]
        own_mems = [h for h in mem_hits if h.get("namespace_kind") not in ("global", "character_self") and h not in projects]

        that_day = ()
        if asked and include_history and personal and soul_info:
            that_day = tuple((eid, line) for eid, line in self._that_day(principal_id, asked, skip_events) if not blocked(line))
        hint = None
        if include_relationship and self.relationships and person and soul_info and audience == "dm":
            hint = self.relationships.for_turn(person, principal_id, clean_q, blocked=blocked)
        compiled = self._compile_context(
            address="" if hint and hint.neutral_address else address,
            relationship=hint.text if hint else "",
            hold_style=hint.hold_style if hint else read_turn(clean_q).no_phrases,
            hold_mood=hint.hold_mood if hint else True,
            runtime_mode=runtime_mode,
            audience=audience,
            budget_tokens=budget_tokens + 90 * max(0, count - 5),
            recall_count=count,
            soul_info=soul_info,
            summaries=summaries,
            mem_hits=mem_hits,
            kb_hits=kb_hits,
            hist_hits=hist_hits,
            woken_ids=woken_memory_ids,
            dormant_skipped=dormant_skipped,
            asked=asked,
            lookup=lookup,
            that_day=that_day,
            recent_plan=recent_plan,
            world=self.world.for_turn(principal_id, clean_q) if self.world and personal_context and soul_info else "",
            together=self.together.for_turn(principal_id, clean_q) if self.together and personal_context and soul_info else "",
            dates=self.dates.for_turn(principal_id, clean_q) if self.dates and personal_context and soul_info else "",
            life=self.life.for_turn(principal_id, clean_q) if self.life and personal_context and soul_info else "",
            outside=self.life.around(principal_id, clean_q) if self.life and personal_context and soul_info else "",
            circle=self._circle(principal_id, person, clean_q, personal) if audience == "dm" and soul_info and only_memories is None else "",
            manner=self.manner.hint(principal_id, clean_q, audience=audience, to_owner=not other_sender, through="app:mcp")
            if include_manner and self.manner and soul_info and mods.get("persona_facets") else "",
        )

        if log_access:
            self.memories.log_recall(principal_id, mem_hits)
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "mode": mode,
            "runtime_mode": runtime_mode,
            "audience": audience,
            "as_principal_id": principal_id,
            "query": clean_q,
            "readable_namespaces": self.permissions.readable_namespaces(principal_id),
            "readable_collections": self.permissions.readable_collections(principal_id),
            "soul": soul_info,
            "summaries": summaries,
            "memories": mem_hits,
            "about_me": about_me,
            "own_memories": own_mems,
            "project_memories": projects,
            "self_lore": self_lore,
            "knowledge": kb_hits,
            "history": hist_hits,
            "compiled_context": compiled,
            "asked": compiled["asked"],
            # Keep ``hits`` for backward compatibility with existing REST clients & tests.
            "hits": mem_hits,
            "meta": {
                "mode": mode,
                "runtime_mode": runtime_mode,
                "audience": audience,
                "auto_escalated": auto_escalated,
                "escalation_reason": escalation_reason,
                "blocked_private_count": blocked_private_count,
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

    def compare_for_owner(self, principal_id: str, query: str) -> list[dict[str, str]]:
        """Separate, local-only UI view. Do not add these records to any reader or model input."""
        if principal_id == self.owner_id or not query.strip():
            return []
        with self.db.tx():
            if not self.db.query_one(
                "SELECT 1 FROM principals WHERE id=? AND kind IN ('character','agent','app') AND archived_at IS NULL",
                (principal_id,),
            ):
                raise NotFound("未找到要对比的角色或应用")
            allowed = set(self.permissions.readable_namespaces(principal_id))
            other = [ns for ns in self.permissions.readable_namespaces(self.owner_id) if ns not in allowed]
            rows = self.memories.search(self.owner_id, query, namespaces=other, limit=8, log_access=False)
            return [{k: row[k] for k in ("id", "content", "namespace_id", "namespace_title")} for row in rows]

    # ------------------------------------------------------------------ context compiler

    def _circle(self, soul: str, person: str | None, message: str, to_owner: bool) -> str:
        """With somebody else, what is known about them. With the owner, only who a name belongs to."""
        if not self.circle or not person:
            return ""
        return self.circle.mentioned(soul, message) if to_owner else self.circle.for_turn(soul, person, message)

    def _compile_context(
        self,
        *,
        address: str | None,
        relationship: str,
        hold_style: bool,
        hold_mood: bool,
        runtime_mode: Literal["eco", "deep"],
        audience: Audience,
        budget_tokens: int,
        soul_info: dict[str, Any] | None,
        summaries: dict[str, Any],
        mem_hits: list[dict[str, Any]],
        kb_hits: list[dict[str, Any]],
        hist_hits: list[dict[str, Any]],
        woken_ids: list[str],
        dormant_skipped: int,
        world: str = "",
        together: str = "",
        dates: str = "",
        life: str = "",
        outside: str = "",
        circle: str = "",
        manner: str = "",
        recall_count: int = 5,
        asked: Asked | None = None,
        lookup: bool = False,
        that_day: tuple[tuple[str, str], ...] = (),
        recent_plan: tuple[str, tuple[str, str]] | None = None,
    ) -> dict[str, Any]:
        is_deep = runtime_mode == "deep"
        mods = (soul_info or {}).get("modules") or {}
        sections: list[dict[str, Any]] = []
        used = 0

        def push(sec_id: str, label: str, body: str, count: int, refs: Iterable[tuple[str, str]] = ()) -> None:
            nonlocal used
            text = body.strip()
            if not text:
                return
            rem = budget_tokens - used
            if rem <= 24:
                return
            block = whole = f"## {label}\n{text}"
            tok = estimate_tokens(block)
            if tok > rem:
                block = _truncate_to_tokens(block, rem)
                tok = estimate_tokens(block)
            # Name only what really made it into the text: a full budget can cut the last entries.
            sections.append({"id": sec_id, "label": label, "count": count, "tokens": tok, "text": block,
                             "refs": [ref for ref, line in refs if 0 <= whole.find(line) < len(block)]})
            used += tok

        if address is not None:
            hint = f"可称呼对方为「{address}」。" if address else "没有已确认的称呼，使用中性表达，勿猜测姓名或使用账号。"
            push("address", "当前对话称呼", hint, 1)

        if relationship:
            push("relationship", "与当前对话者相处的参考（随情境调整，不复述）", relationship, 1)

        if recent_plan:
            text, sources = recent_plan
            push("plan_change", "本人在这段对话中更正的计划，尚未写成长期记忆", text, 1, [(eid, text) for eid in sources])

        # Treat the current version as a stylistic preference, not a fixed script.
        style = (soul_info or {}).get("persona", {}).get("speaking_style")
        if not hold_style and mods.get("persona_facets") and isinstance(style, str) and style.strip():
            push("speaking_style", "表达偏好（随语境自然调整）", style.strip()[:320], 1)

        personality = (soul_info or {}).get("persona", {}).get("personality")
        if mods.get("persona_facets") and isinstance(personality, str) and personality.strip():
            push("personality", "你的性格", personality.strip()[:320], 1)

        if manner:
            # Set by the owner for every reply, so it gets room of its own and never pushes a memory out.
            budget_tokens += estimate_tokens(manner) + 12
            push("manner", "你怎么说话（对方当下的明确要求优先）", manner, manner.count("\n") + 1)

        if dates:
            push("dates", "对方记下的日子（合适时自然提起，不必播报）", dates, dates.count("\n"))

        if outside:
            push("outside", "今天和外面（真实的）", outside, outside.count("\n") + 1)

        # Their own life among themselves, kept apart from everything known about the owner.
        if world:
            push("world", "小世界里的往事", world, world.count("\n"))
        if together:
            push("together", "大家一起聊过的话", together, together.count("\n"))
        if circle:
            push("circle", "你认识的人", circle, circle.count("\n") + 1)
        if life:
            push("life", "你今天的生活（想象）", life, life.count("\n"))

        # 1. Soul Affect & Impression (only if module enabled, strictly isolated!)
        if soul_info:
            aff = soul_info.get("affect") or {}
            lines: list[str] = []
            if aff and not hold_mood and mods.get("affect", soul_info.get("affect_enabled")):
                lines.append(
                    f"当前心境：{aff.get('mood', '平静')}"
                    + (f" — {aff['mood_note']}" if aff.get("mood_note") else "")
                )
            imp = aff.get("impression") or (summaries.get("own", {}) or {}).get("summary", "")
            if imp and not relationship and (mods.get("affect", True) or mods.get("persona_facets", True)):
                lines.append(f"你眼中的用户：{imp if is_deep else imp[:140]}")
            if is_deep and soul_info.get("channels"):
                ch_labels = [c["label"] for c in soul_info["channels"][:4]]
                lines.append(f"已连通渠道：{'、'.join(ch_labels)}")
            if audience != "dm":
                lines.append(f"当前场合：{audience}（受众隐私闸门开启，严禁泄露私密记忆）")
            if lines:
                push("soul_state", f"{soul_info['name']} · 状态与印象", "\n".join(lines), len(lines))
        elif summaries.get("own", {}).get("summary"):
            push("soul_state", "灵魂印象摘要", summaries["own"]["summary"], 1)

        # 1b. Core Values & Self Narrative (only if values_self module enabled)
        if soul_info and mods.get("values_self"):
            vlines: list[str] = []
            if soul_info.get("self_narrative"):
                vlines.append(f"自我认知：{soul_info['self_narrative']}")
            vals = soul_info.get("core_values") or []
            for v in vals[:5 if is_deep else 3]:
                rule = v.get("rule") if isinstance(v, dict) else str(v)
                if rule:
                    vlines.append(f"- 原则：{rule}")
            if vlines:
                push("values_self", "价值观与自我认知", "\n".join(vlines), len(vlines))

        # 1c. Will Module: Active Goals, Intentions & Preferences
        if soul_info and mods.get("will"):
            will = soul_info.get("will") or {}
            autonomy = will.get("autonomy", "suggest")
            active_goals = [g for g in (will.get("goals") or []) if g.get("status") == "active"]
            if active_goals:
                autonomy_zh = {"passive": "仅回应提及（被动）", "suggest": "适时温和建议", "proactive": "主动推进与提醒"}.get(autonomy, autonomy)
                wlines = [f"什么时候主动提起：{will['note']}" if will.get("note") else f"自主意愿档位：{autonomy_zh}"]
                for g in active_goals[:5 if is_deep else 3]:
                    wlines.append(f"- [{g.get('kind', 'goal')}] {g['title']}" + (f"（{g['detail']}）" if is_deep and g.get("detail") else ""))
                push("will_goals", "长期目标与主动意图（Will）", "\n".join(wlines), len(active_goals))

        # 2. Vivid / Pinned / Fading Memories
        normal_mems = [m for m in mem_hits if not m.get("woken_from_dormant")]
        if normal_mems:
            max_items = recall_count * 2 if is_deep else recall_count
            lines = []
            for m in normal_mems[:max_items]:
                tags = ["项目 · " + m["project_title"]] if m.get("project_title") else []
                if m.get("corrected"):
                    tags.append("对方刚更正，以此为准，长期记录待确认")
                if m.get("historical"):
                    tags.append("原先的安排，现已变更")
                if m.get("pinned"):
                    tags.append("铭刻")
                if m.get("emotion_tag") and mods.get("affect", True):
                    tags.append(m["emotion_tag"])
                if m.get("source_channel"):
                    tags.append(m["source_channel"])
                elif m.get("source_platform"):
                    tags.append(m["source_platform"])
                prefix = f"[{' · '.join(tags)}] " if tags else ""
                lines.append(f"- {prefix}{whose(m['content'], m.get('source_agent_id'))}" + (asked.note(m) if asked else ""))
            push("vivid_memories", "鲜活与铭刻记忆", "\n".join(lines), len(lines), zip([m["id"] for m in normal_mems], lines, strict=False))

        # 3. Woken Dormant Memories (Deep Thinking exclusive!)
        woken_mems = [m for m in mem_hits if m.get("woken_from_dormant")]
        if is_deep and woken_mems:
            lines = [f"- [深度唤醒 · {m.get('project_title') or '记忆'}] {m['content']}" + (asked.note(m) if asked else "")
                     for m in woken_mems[:6]]
            push("woken_memories", "重新唤醒的沉睡记忆", "\n".join(lines), len(lines), zip([m["id"] for m in woken_mems], lines, strict=False))

        # 4. Optional Authorized Personal Card (only if user explicitly granted)
        if summaries.get("global", {}).get("summary") and (is_deep or not normal_mems):
            gsum = summaries["global"]["summary"]
            push("personal_card", "用户主动递交的公共名片", gsum if is_deep else gsum[:120], 1)

        # 5. Authorized Knowledge Base
        if kb_hits:
            max_kb = 5 if is_deep else 1
            lines = []
            for k in kb_hits[:max_kb]:
                excerpt = k["content"] if is_deep else k["content"][:110]
                lines.append(f"- 《{k['document_title']}》：{excerpt}")
            push("knowledge", "授权知识库参考", "\n".join(lines), len(lines), zip([k["id"] for k in kb_hits], lines, strict=False))

        # 6. Cross-group / Cross-platform Raw History (Deep Thinking prioritized)
        if hist_hits and is_deep:
            lines = []
            for h in hist_hits[:4]:
                ch_tag = h.get("channel_label") or h.get("source_platform") or "历史对话"
                lines.append(f"[{ch_tag} · {h['session_title']}]\n{h['snippet']}")
            push("history", "跨群/跨平台历史原文回溯", "\n\n".join(lines), len(lines), zip([h["event_id"] for h in hist_hits], lines, strict=False))

        if that_day:
            transcript = "\n".join(line for _, line in that_day)
            budget_tokens += estimate_tokens(transcript) + 12
            push("that_day", "那天你们说过的话", transcript, len(that_day), that_day)

        level = None
        if asked:
            # Last, so that it can speak of everything above. Style and manner tell nothing about the past.
            level = asked.level(s["text"] for s in sections if s["id"] not in (
                "speaking_style", "personality", "manner", "vivid_memories", "woken_memories", "history", "that_day"))
            if level in ("none", "vague") and (recent_plan or that_day and asked.open
                                                or is_deep and any(asked.told_by(h["turns"]) for h in hist_hits[:4])):
                level = "clear"
            hint = for_app(level) if lookup else told(level, audience)
            budget_tokens += estimate_tokens(hint) + 40
            push("asked", "问到以前的事", hint, 1)

        full_text = "\n\n".join(s["text"] for s in sections)
        return {
            "mode": runtime_mode,
            "audience": audience,
            "budget_tokens": budget_tokens,
            "estimated_tokens": estimate_tokens(full_text) if full_text else 0,
            "sections": sections,
            "text": full_text,
            "asked": level,
            "woken_memory_ids": woken_ids,
            "dormant_skipped": dormant_skipped,
        }

    # ------------------------------------------------------------------ internals

    def _that_day(self, soul: str, asked: Asked, skip: frozenset[str]) -> list[tuple[str, str]]:
        """昨天聊了什么 names no subject to search for, only a day. So the words of that day are read again."""
        scope, args = self._history_scope(soul)
        if asked.day is None or asked.units or not scope or not self.life:
            return []
        here = self.life.here(soul)
        day = here.today - timedelta(days=asked.day)
        since, until = (here.end_of(d).isoformat(timespec="milliseconds") for d in (day - timedelta(days=1), day))
        rows = self.db.query(
            "SELECT e.id,e.role,e.content,e.occurred_at FROM raw_events e JOIN sessions s ON s.id=e.session_id"
            f" WHERE e.role IN ('user','assistant') AND e.occurred_at>? AND e.occurred_at<=? AND ({scope})"
            " AND e.sender_principal_id=CASE e.role WHEN 'user' THEN ? ELSE ? END"
            " ORDER BY e.occurred_at DESC,e.rowid DESC LIMIT 60", (since, until, *args, self.owner_id, soul))
        lines: list[tuple[str, str]] = []
        room = 900
        for r in rows:
            if r["id"] in skip:
                continue
            text = " ".join(r["content"].split())[:120]
            room -= len(text)
            if room < 0 or len(lines) == 16:
                break
            line = f"{here.local(moment(r['occurred_at'])):%H:%M} {'对方' if r['role'] == 'user' else '你'}：{text}"
            lines.insert(0, (r["id"], line))
        return lines

    def _count_shielded_memories(self, principal_id: str, allowed_visibilities: tuple[str, ...] | None) -> int:
        if not allowed_visibilities:
            return 0
        readable = self.permissions.readable_namespaces(principal_id)
        if not readable:
            return 0
        marks = ",".join("?" * len(readable))
        vmarks = ",".join("?" * len(allowed_visibilities))
        row = self.db.query_one(
            f"SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL AND temporal != 'expired'"
            f" AND namespace_id IN ({marks}) AND visibility NOT IN ({vmarks})",
            [*readable, *allowed_visibilities],
        )
        return int(row[0]) if row else 0

    def _standing_memories(self, principal_id: str, *, limit: int, include_dormant: bool,
                           allowed_visibilities: tuple[str, ...] | None = None,
                           only_memories: frozenset[str] | None = None) -> list[dict[str, Any]]:
        readable = self.permissions.readable_namespaces(principal_id)
        if not readable or only_memories == frozenset():
            return []
        marks = ",".join("?" * len(readable))
        cond = "" if include_dormant else f" AND (m.pinned=1 OR m.activation >= {DORMANT_THRESHOLD})"
        params: list[Any] = list(readable)
        if only_memories is not None:
            cond += f" AND m.id IN ({','.join('?' * len(only_memories))})"
            params.extend(sorted(only_memories))
        if allowed_visibilities:
            vmarks = ",".join("?" * len(allowed_visibilities))
            cond += f" AND m.visibility IN ({vmarks})"
            params.extend(allowed_visibilities)
        rows = self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE m.namespace_id IN ({marks}) AND m.deleted_at IS NULL AND m.temporal != 'expired'{cond}"
            " ORDER BY instr(char(10)||m.cues||char(10), char(10)||'*'||char(10))>0 DESC, m.pinned DESC, (m.importance * 0.55 + m.activation * 0.45) DESC, m.updated_at DESC"
            " LIMIT ?",
            [*params, limit],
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
                         query_vec, allowed_visibilities: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
        base_hits = self.memories.search(
            principal_id, query, limit=limit, allowed_visibilities=allowed_visibilities, log_access=False, cued=True
        )
        if query_vec is None:
            return base_hits

        q_arr, mk = query_vec
        readable = self.permissions.readable_namespaces(principal_id)
        if not readable:
            return base_hits
        marks = ",".join("?" * len(readable))
        params: list[Any] = list(readable)
        vis_cond = ""
        if allowed_visibilities:
            vmarks = ",".join("?" * len(allowed_visibilities))
            vis_cond = f" AND m.visibility IN ({vmarks})"
            params.extend(allowed_visibilities)
        where = f"m.namespace_id IN ({marks}) AND m.deleted_at IS NULL AND m.temporal != 'expired'{vis_cond}"
        allowed_ids = self.db.query(
            "SELECT m.id FROM memories m JOIN embeddings e ON e.target_kind='memory' AND e.target_id=m.id"
            f" WHERE e.model_key=? AND {where}", [mk, *params])
        sem_scores = self.vectors.score_candidates("memory", q_arr, mk, (r["id"] for r in allowed_ids))
        best = [(mid, sim) for mid, sim in sorted(sem_scores.items(), key=lambda kv: -kv[1])
                if sim >= 0.25][:max(limit * 2, 24)]
        if not best:
            return base_hits
        # Fetch text only for the top matches, checking visibility and deletion again.
        allowed_rows = self.db.query(
            "SELECT m.*, n.kind AS namespace_kind, n.title AS namespace_title,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE {where} AND m.id IN ({','.join('?' * len(best))})",
            [*params, *(mid for mid, _ in best)],
        )
        allowed_map = {r["id"]: dict(r) for r in allowed_rows}

        by_id: dict[str, dict[str, Any]] = {h["id"]: h for h in base_hits}
        for mid, sim in best:
            if mid not in allowed_map:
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
            if not row.get("cue"):
                row["score"] = round(hybrid, 4)

        merged = list(by_id.values())
        merged.sort(key=lambda h: float(h.get("score") or 0.0), reverse=True)
        return merged[:limit]

    def search_history(self, principal_id: str, query: str, *, limit: int = 5,
                       local_names: bool = True, skip: frozenset[str] = frozenset()) -> list[dict[str, Any]]:
        """Permission-scoped cross-group / cross-platform search over ``raw_events_fts`` with ±1 turn context."""
        # Filter on the joined session itself. Building one SQL parameter per session
        # eventually exceeded SQLite's variable limit on long-lived libraries.
        scope, args = self._history_scope(principal_id)
        if not scope:
            return []
        events = EventService(self.db)
        candidates: dict[str, dict[str, Any]] = {}

        expr = textsearch.trigram_match_expr(query)
        if expr:
            for r in self.db.query(
                "SELECT e.rowid AS _rowid, e.id, e.session_id, e.role, e.content, e.occurred_at,"
                " s.title AS session_title, s.platform, s.character_id, s.channel_label"
                " FROM raw_events_fts f JOIN raw_events e ON e.rowid=f.rowid"
                " JOIN sessions s ON s.id=e.session_id"
                f" WHERE raw_events_fts MATCH ? AND ({scope}) ORDER BY f.rank LIMIT 200",
                [expr, *args],
            ):
                candidates.setdefault(r["id"], dict(r))

        for words in textsearch.short_matches(query, candidates, max_terms=12):
            condition = " AND ".join("instr(lower(e.content),?)>0" if word.isascii() else
                                     "instr(e.content,?)>0" for word in words)
            for r in self.db.query(
                "SELECT e.rowid AS _rowid, e.id, e.session_id, e.role, e.content, e.occurred_at,"
                " s.title AS session_title, s.platform, s.character_id, s.channel_label"
                " FROM raw_events e JOIN sessions s ON s.id=e.session_id"
                f" WHERE {condition} AND ({scope}) LIMIT 100",
                [*words, *args],
            ):
                candidates.setdefault(r["id"], dict(r))

        scored: list[dict[str, Any]] = []
        for row in candidates.values():
            if row["id"] in skip:
                continue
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
            try:
                with self.db.tx():
                    if not self.db.query_one(f"SELECT 1 FROM sessions s WHERE s.id=? AND ({scope})", [sid, *args]):
                        continue
                    turns = events.window(sid, self.owner_id, anchor=item["id"], context=True)["events"]
            except NotFound:
                continue  # The source was withdrawn between search and opening the excerpt.
            window = [{key: turn[key] for key in ("id", "role", "content", "occurred_at")} for turn in turns]
            covered_event_ids.update(t["id"] for t in window)
            # Never add local contact names to client results or to a remote reranker.
            lines = []
            for t in turns:
                if t["role"] == "user":
                    speaker = t["speaker"] if local_names and principal_id == self.owner_id else (
                        "我" if t["mine"] else "其他发言人"
                    )
                else:
                    speaker = "对方" if t["role"] == "assistant" else "旁白"
                lines.append(f"{speaker}：{t['content']}")
            snippet = "\n".join(lines)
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

    def _history_scope(self, principal_id: str) -> tuple[str, tuple]:
        if principal_id == self.owner_id:
            return "1", ()
        if not self.permissions.may_use_personal_space(principal_id):
            return "", ()
        if self.db.query_one("SELECT 1 FROM characters WHERE id=?", (principal_id,)):
            return ("s.separate_senders=0 AND (s.character_id=? OR s.soul_id=? OR s.share_cross_chat=1)",
                    (principal_id, principal_id))
        ag = self.db.query_one("SELECT namespace_id FROM agents WHERE id=?", (principal_id,))
        if ag:
            return ("s.separate_senders=0 AND (s.namespace_id=? OR s.soul_id=? OR s.share_cross_chat=1)",
                    (ag["namespace_id"], principal_id))
        return "", ()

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
