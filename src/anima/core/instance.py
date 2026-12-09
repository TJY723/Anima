"""The Anima instance: the single entry object every host (standalone, server, AstrBot) creates.

No web framework imports here and no module-level mutable state (ADR-0007), so the
same core runs inside AstrBot's process, under uvicorn, or in tests, and survives
plugin hot reloads.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Iterable

import httpx

from anima.core.db import Database, utcnow
from anima.core.errors import NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.lock import DirectoryLock
from anima.core.secrets import SecretStore, default_secret_store
from anima.core.services.agents import AgentService, normalize_platform
from anima.core.services.characters import CharacterService
from anima.core.services.digest import DigestService
from anima.core.services.dreaming import DreamingService, _norm_text
from anima.core.services.events import EventIn, EventService
from anima.core.services.gateway import ModelGateway
from anima.core.services.imports import ImportService
from anima.core.services.knowledge import KnowledgeService
from anima.core.services.memories import MemoryService
from anima.core.services.permissions import PermissionService
from anima.core.services.recall import RecallMode, RecallService
from anima.core.services.souls import SoulService
from anima.core.services.vectors import VectorService
from anima.core.services.vessels import VesselService


class Anima:
    def __init__(self, data_dir: Path, db: Database, lock: DirectoryLock, *,
                 secret_store: SecretStore | None = None,
                 transport: httpx.BaseTransport | None = None) -> None:
        self.data_dir = data_dir
        self.db = db
        self._lock = lock
        self.instance_id, self.owner_id, self.global_namespace_id = self._bootstrap()
        self.secrets = secret_store or default_secret_store(data_dir, self.instance_id)
        self.permissions = PermissionService(db, self.owner_id)
        self.characters = CharacterService(db, self.permissions, self.global_namespace_id)
        self.agents = AgentService(db, self.permissions, self.global_namespace_id)
        self.memories = MemoryService(db, self.permissions)
        self.events = EventService(db)
        self.gateway = ModelGateway(db, self.secrets, transport=transport)
        self.vectors = VectorService(db, self.gateway)
        self.knowledge = KnowledgeService(data_dir, db, self.permissions, self.vectors, self.owner_id)
        self.digests = DigestService(db, self.gateway, self.global_namespace_id)
        self.souls = SoulService(
            db, self.permissions, self.characters, self.agents, self.digests,
            self.gateway, self.owner_id, self.global_namespace_id,
        )
        self.vessels = VesselService(db, self.agents, self.digests, self.permissions, self.owner_id, self.global_namespace_id)
        self.recall = RecallService(
            db, self.owner_id, self.global_namespace_id, self.permissions, self.memories,
            self.knowledge, self.vectors, self.gateway, self.digests, self.characters, self.agents,
            souls=self.souls,
        )
        self.dreaming = DreamingService(
            db, self.gateway, self.memories, self.characters, self.owner_id, self.global_namespace_id,
            agents=self.agents, digests=self.digests, souls=self.souls,
        )
        self.imports = ImportService(
            db, self.events, self.characters, self.owner_id,
            on_ingested=lambda sids: self.dreaming.enqueue_sessions(sids, reason="import"),
        )

    @classmethod
    def open(cls, data_dir: str | Path, *, secret_store: SecretStore | None = None,
             transport: httpx.BaseTransport | None = None) -> "Anima":
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        lock = DirectoryLock(data_dir)
        lock.acquire()
        try:
            db = Database(data_dir / "anima.db")
        except Exception:
            lock.release()
            raise
        return cls(data_dir, db, lock, secret_store=secret_store, transport=transport)

    def close(self) -> None:
        try:
            self.db.close()
        finally:
            self._lock.release()

    def __enter__(self) -> "Anima":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def stats(self) -> dict[str, int]:
        q = lambda sql: self.db.query_one(sql)[0]  # noqa: E731
        pending = self.dreaming.pending_event_stats()
        return {
            "characters": q("SELECT COUNT(*) FROM principals WHERE kind='character' AND archived_at IS NULL"),
            "agents": q("SELECT COUNT(*) FROM agents a JOIN principals p ON p.id=a.id WHERE p.archived_at IS NULL"),
            "souls": q("SELECT COUNT(*) FROM principals WHERE kind IN ('character','agent','app') AND archived_at IS NULL"),
            "memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL"),
            "pinned_memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL AND pinned=1"),
            "fading_memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL AND pinned=0 AND activation >= 0.25 AND activation < 0.65"),
            "dormant_memories": q("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL AND pinned=0 AND activation < 0.25"),
            "documents": q("SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL"),
            "collections": q("SELECT COUNT(*) FROM collections"),
            "sessions": q("SELECT COUNT(*) FROM sessions"),
            "events": q("SELECT COUNT(*) FROM raw_events"),
            "import_batches": q("SELECT COUNT(*) FROM import_batches WHERE reverted_at IS NULL"),
            "pending_candidates": q("SELECT COUNT(*) FROM memory_candidates WHERE status='pending'"),
            "conflict_candidates": q("SELECT COUNT(*) FROM memory_candidates WHERE status='pending' AND conflict_memory_id IS NOT NULL"),
            "unread_events": pending["unread_events"],
            "unread_sessions": pending["unread_sessions"],
        }

    # ------------------------------------------------------------------ unified real-time facade (REST + MCP)

    def remember_from_principal(
        self,
        principal_id: str,
        content: str,
        *,
        scope: str = "agent",
        platform: str = "mcp",
        kind: str = "fact",
        temporal: str = "timeless",
        importance: float = 0.6,
        epistemic: str = "user_stated",
        occurred_at: str | None = None,
        reason: str = "",
        emotion_tag: str = "",
        emotion_intensity: float = 0.0,
        source_channel: str = "",
    ) -> dict[str, Any]:
        """Write a real-time memory from an agent, plugin, or character, with dedupe & auto-digest."""
        clean_platform = normalize_platform(platform)
        ns_id, realm, actor = self._resolve_write_target(principal_id, scope)

        # Deduplicate exact normalized matches in the target namespace so repeated MCP calls stay clean.
        norm = _norm_text(content)
        for existing in self.db.query(
            "SELECT id, content FROM memories WHERE namespace_id=? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 150",
            (ns_id,),
        ):
            if _norm_text(existing["content"]) == norm:
                self.souls.rehearse_memory(existing["id"], boost=0.18)
                return {**self.memories.get(self.owner_id, existing["id"]), "deduplicated": True}

        if epistemic == "user_confirmed" and principal_id != self.owner_id:
            epistemic = "user_stated"
        mid = self.memories.add(
            actor,
            ns_id,
            content,
            kind=kind,
            realm=realm,
            epistemic=epistemic,
            temporal=temporal,
            importance=max(0.0, min(1.0, float(importance))),
            occurred_at=occurred_at,
            sources=[("manual", principal_id)],
            reason=reason or f"实时写入（{clean_platform}）",
            source_platform=clean_platform,
            source_agent_id=principal_id if principal_id != self.owner_id else None,
            emotion_tag=emotion_tag,
            emotion_intensity=emotion_intensity,
            source_channel=source_channel,
        )
        self.digests.refresh_for_namespace(ns_id, use_llm=False)
        return {**self.memories.get(self.owner_id, mid), "deduplicated": False}

    def recall_grouped(self, principal_id: str, query: str, *, limit: int = 10,
                       mode: RecallMode | None = None, include_knowledge: bool = True,
                       include_history: bool = True, rehearse: bool = False) -> dict[str, Any]:
        """Unified Eco/Deep recall strictly within ``principal_id``'s grants."""
        effective_mode: RecallMode = mode or "eco"
        if mode is None and principal_id != self.owner_id:
            try:
                effective_mode = self.souls.ensure_profile(principal_id)["default_mode"]
            except NotFound:
                effective_mode = "eco"
        res = self.recall.recall(
            principal_id,
            query,
            mode=effective_mode,
            limit=limit,
            include_knowledge=include_knowledge,
            include_history=include_history,
            rehearse=rehearse,
        )
        res["digests"] = {
            **({"about_me": res["summaries"]["global"]} if "global" in res["summaries"] else {}),
            **({"own": res["summaries"]["own"]} if "own" in res["summaries"] else {}),
        }
        return res

    def log_realtime_events(
        self,
        *,
        platform: str,
        external_session_id: str,
        events: Iterable[EventIn],
        principal_id: str | None = None,
        character_id: str | None = None,
        title: str = "",
        channel_key: str = "",
        channel_label: str = "",
    ) -> dict[str, Any]:
        """Ingest real-time conversation turns from any channel/group/plugin and route to ONE Soul."""
        clean_plat = normalize_platform(platform)
        event_list = list(events)

        # Cross-group / cross-platform channel routing: resolve soul by bound channel if not explicitly passed.
        soul_id: str | None = character_id or principal_id
        if not soul_id and channel_key.strip():
            soul_id = self.souls.resolve_channel(clean_plat, channel_key)

        ns_id: str | None = None
        if soul_id and not character_id:
            try:
                ag = self.agents.get(soul_id)
                ns_id = ag["namespace_id"]
                self.agents.touch(ag["id"])
            except NotFound:
                try:
                    self.characters.get(soul_id)
                    character_id = soul_id
                except NotFound:
                    soul_id = None

        sid = self.events.ensure_session(clean_plat, external_session_id, character_id=character_id,
                                         namespace_id=ns_id, title=title)
        if soul_id or channel_label.strip():
            with self.db.tx() as c:
                c.execute(
                    "UPDATE sessions SET soul_id=COALESCE(?, soul_id), channel_label=CASE WHEN ?!='' THEN ? ELSE channel_label END WHERE id=?",
                    (soul_id, channel_label.strip(), channel_label.strip(), sid),
                )
        res = self.events.ingest(clean_plat, external_session_id, event_list, character_id=character_id, title=title)
        if soul_id and channel_key.strip():
            self.souls.bind_channel(
                soul_id, clean_plat, channel_key, channel_label or title or f"{clean_plat} · {channel_key}",
                increment_messages=res.inserted,
            )
        job_ids = self.dreaming.enqueue_sessions([sid], reason="realtime") if res.inserted > 0 else []
        return {
            "session_id": sid,
            "soul_id": soul_id,
            "inserted": res.inserted,
            "duplicates": res.duplicates,
            "queued_jobs": job_ids,
        }

    def _resolve_write_target(self, principal_id: str, scope: str) -> tuple[str, str, str]:
        if scope in ("about_me", "global"):
            # Agents default to read+propose on global; allow owner or explicitly authorized writers,
            # and for convenience allow auto-registered agents to propose/write reality facts via owner policy
            # only if they have write OR propose grant on global.
            if self.permissions.can(principal_id, self.global_namespace_id, "write"):
                return self.global_namespace_id, "reality", principal_id
            if self.permissions.can(principal_id, self.global_namespace_id, "propose"):
                return self.global_namespace_id, "reality", self.owner_id
            raise PolicyViolation("当前工具/角色未获授权写入「关于我（公用记忆）」")

        try:
            ag = self.agents.get(principal_id)
            return ag["namespace_id"], "reality", ag["id"]
        except NotFound:
            pass
        try:
            ch = self.characters.get(principal_id)
            if scope == "character_self":
                return ch["self_namespace_id"], "character_self", ch["id"]
            return ch["character_namespace_id"], "reality", ch["id"]
        except NotFound:
            pass
        if principal_id == self.owner_id:
            return self.global_namespace_id, "reality", self.owner_id
        raise NotFound(principal_id)

    def _bootstrap(self) -> tuple[str, str, str]:
        meta = {r["key"]: r["value"] for r in self.db.query("SELECT key, value FROM instance_meta")}
        if "owner_id" in meta:
            return meta["instance_id"], meta["owner_id"], meta["global_namespace_id"]
        now = utcnow()
        instance_id, owner_id, global_ns = new_id("app"), new_id("user"), new_id("namespace")
        with self.db.tx() as c:
            c.execute("INSERT INTO principals(id, kind, display_name, created_at) VALUES (?,?,?,?)",
                      (owner_id, "user", "我", now))
            c.execute("INSERT INTO namespaces(id, kind, owner_principal_id, title, created_at) VALUES (?,?,?,?,?)",
                      (global_ns, "global", owner_id, "公用记忆", now))
            for key, value in (("instance_id", instance_id), ("owner_id", owner_id),
                               ("global_namespace_id", global_ns), ("created_at", now)):
                c.execute("INSERT INTO instance_meta(key, value) VALUES (?,?)", (key, value))
        return instance_id, owner_id, global_ns
