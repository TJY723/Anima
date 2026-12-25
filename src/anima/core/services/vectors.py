"""Lightweight local vector index stored in SQLite (zero extra dependencies, ADR-0007).

Vectors are L2-normalized and packed as ``float32`` arrays via Python stdlib ``array('f')``.
Cosine similarity uses C-accelerated ``math.sumprod`` on Python 3.12+ (with a clean fallback
on 3.11). Permission filtering always happens *before* vector scoring so unauthorized rows
are never even decoded.
"""

from __future__ import annotations

import hashlib
import logging
import math
import time
from array import array
from typing import Any, Iterable, Literal

from anima.core.db import Database, utcnow
from anima.core.errors import AnimaError, ModelGatewayError
from anima.core.services.gateway import ModelGateway

TargetKind = Literal["memory", "chunk", "event"]
log = logging.getLogger("anima.vectors")
_SUMPROD = getattr(math, "sumprod", None)


def _content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def pack_unit_vector(values: list[float]) -> bytes:
    norm = math.sqrt(sum(v * v for v in values))
    if norm > 0:
        arr = array("f", (v / norm for v in values))
    else:
        arr = array("f", values)
    return arr.tobytes()


def unpack_vector(blob: bytes) -> array:
    arr = array("f")
    arr.frombytes(blob)
    return arr


def dot(a: array, b: array) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    if _SUMPROD is not None:
        return float(_SUMPROD(a, b))
    return float(sum(x * y for x, y in zip(a, b, strict=True)))


class VectorService:
    def __init__(self, db: Database, gateway: ModelGateway) -> None:
        self.db = db
        self.gateway = gateway
        self._retry = 0.0

    def stats(self) -> dict[str, Any]:
        mk = self.gateway.embedding_model_key()
        total_mems = self.db.query_one("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL")[0]
        total_chunks = self.db.query_one(
            "SELECT COUNT(*) FROM chunks c JOIN document_versions v ON v.id=c.document_version_id"
            " JOIN documents d ON d.id=v.document_id"
            " WHERE d.deleted_at IS NULL AND v.version=d.current_version"
        )[0]
        emb_mems = emb_chunks = 0
        if mk:
            emb_mems = self.db.query_one(
                "SELECT COUNT(*) FROM embeddings e JOIN memories m ON m.id=e.target_id"
                " WHERE e.target_kind='memory' AND e.model_key=? AND m.deleted_at IS NULL",
                (mk,),
            )[0]
            emb_chunks = self.db.query_one(
                "SELECT COUNT(*) FROM embeddings e JOIN chunks c ON c.id=e.target_id"
                " JOIN document_versions v ON v.id=c.document_version_id"
                " JOIN documents d ON d.id=v.document_id"
                " WHERE e.target_kind='chunk' AND e.model_key=? AND d.deleted_at IS NULL"
                " AND v.version=d.current_version",
                (mk,),
            )[0]
        return {
            "configured": mk is not None,
            "model_key": mk,
            "total_memories": int(total_mems),
            "embedded_memories": int(emb_mems),
            "total_chunks": int(total_chunks),
            "embedded_chunks": int(emb_chunks),
        }

    def index_items(self, target_kind: TargetKind, items: list[tuple[str, str]], *,
                    batch_size: int = 32) -> dict[str, int]:
        """Incrementally embed ``(target_id, text)`` pairs for the currently configured embedding model."""
        mk = self.gateway.embedding_model_key()
        if not mk or not items:
            return {"indexed": 0, "skipped": len(items)}

        existing = {
            r["target_id"]: r["content_hash"]
            for r in self.db.query(
                "SELECT target_id, content_hash FROM embeddings WHERE target_kind=? AND model_key=?",
                (target_kind, mk),
            )
        }
        todo: list[tuple[str, str, str]] = []
        skipped = 0
        for tid, text in items:
            clean = text.strip()
            if not clean:
                skipped += 1
                continue
            ch = _content_hash(clean)
            if existing.get(tid) == ch:
                skipped += 1
                continue
            todo.append((tid, clean, ch))

        indexed = 0
        for i in range(0, len(todo), batch_size):
            batch = todo[i:i + batch_size]
            vectors, used_mk = self.gateway.embed(
                [t for _, t, _ in batch],
                purpose=f"embed_{target_kind}",
                item_refs=[tid for tid, _, _ in batch],
            )
            now = utcnow()
            with self.db.tx() as c:
                for (tid, _, ch), vec in zip(batch, vectors, strict=True):
                    live_query = {
                        "memory": "SELECT content FROM memories WHERE id=? AND deleted_at IS NULL",
                        "chunk": ("SELECT c.content FROM chunks c JOIN document_versions v ON v.id=c.document_version_id"
                                  " JOIN documents d ON d.id=v.document_id WHERE c.id=? AND d.deleted_at IS NULL"
                                  " AND d.current_version=v.version"),
                        "event": "SELECT content FROM raw_events WHERE id=?",
                    }[target_kind]
                    latest = c.execute(live_query, (tid,)).fetchone()
                    if not latest or _content_hash(latest[0].strip()) != ch:
                        skipped += 1
                        continue
                    c.execute(
                        "INSERT INTO embeddings(target_kind, target_id, model_key, dims, vector_blob,"
                        " content_hash, updated_at) VALUES (?,?,?,?,?,?,?)"
                        " ON CONFLICT(target_kind, target_id, model_key) DO UPDATE SET"
                        " dims=excluded.dims, vector_blob=excluded.vector_blob,"
                        " content_hash=excluded.content_hash, updated_at=excluded.updated_at",
                        (target_kind, tid, used_mk, len(vec), pack_unit_vector(vec), ch, now),
                    )
                    indexed += 1
        return {"indexed": indexed, "skipped": skipped}

    def tick(self, stop: Any = None) -> None:
        """Once the owner has built the index, new and changed memories join it by themselves."""
        mk = self.gateway.embedding_model_key()
        if not mk or time.monotonic() < self._retry or stop and stop.is_set():
            return
        if not self.db.query_one("SELECT 1 FROM embeddings WHERE model_key=? LIMIT 1", (mk,)):
            return
        now = utcnow()
        rows = self.db.query(
            "SELECT m.id,m.content FROM memories m LEFT JOIN embeddings e ON e.target_kind='memory' AND e.target_id=m.id"
            " AND e.model_key=? WHERE m.deleted_at IS NULL AND trim(m.content)!='' AND (e.target_id IS NULL OR m.updated_at>e.updated_at)"
            " ORDER BY m.updated_at DESC LIMIT 32", (mk,))
        if not rows:
            return
        try:
            self.index_items("memory", [(r["id"], r["content"]) for r in rows])
        except AnimaError as exc:
            log.info("New memories could not be indexed (%s)", type(exc).__name__)
            self._retry = time.monotonic() + 600
            return
        with self.db.tx() as c:  # Those whose words had not changed need no second look.
            c.executemany("UPDATE embeddings SET updated_at=? WHERE target_kind='memory' AND model_key=? AND target_id=?",
                          [(now, mk, r["id"]) for r in rows])

    def reindex_all(self) -> dict[str, Any]:
        mk = self.gateway.embedding_model_key()
        if not mk:
            return {"configured": False, "memories_indexed": 0, "chunks_indexed": 0, "skipped": 0}
        mem_rows = self.db.query("SELECT id, content FROM memories WHERE deleted_at IS NULL")
        chunk_rows = self.db.query(
            "SELECT c.id, c.content FROM chunks c"
            " JOIN document_versions v ON v.id=c.document_version_id"
            " JOIN documents d ON d.id=v.document_id"
            " WHERE d.deleted_at IS NULL AND v.version=d.current_version"
        )
        m_res = self.index_items("memory", [(r["id"], r["content"]) for r in mem_rows])
        c_res = self.index_items("chunk", [(r["id"], r["content"]) for r in chunk_rows])
        if c_res["indexed"] > 0:
            with self.db.tx() as c:
                c.execute(
                    "UPDATE document_versions SET index_state='embedded'"
                    " WHERE id IN (SELECT v.id FROM document_versions v JOIN documents d ON d.id=v.document_id"
                    " WHERE d.deleted_at IS NULL AND v.version=d.current_version)"
                )
        return {
            "configured": True,
            "model_key": mk,
            "memories_indexed": m_res["indexed"],
            "chunks_indexed": c_res["indexed"],
            "skipped": m_res["skipped"] + c_res["skipped"],
        }

    def embed_query(self, query: str) -> tuple[array, str] | None:
        if not self.gateway.is_configured("embedding"):
            return None
        try:
            vecs, mk = self.gateway.embed([query], purpose="query_embed")
            if not vecs:
                return None
            return unpack_vector(pack_unit_vector(vecs[0])), mk
        except ModelGatewayError:
            return None

    def score_candidates(self, target_kind: TargetKind, query_vec: array, model_key: str,
                         allowed_ids: Iterable[str]) -> dict[str, float]:
        ids = list(dict.fromkeys(allowed_ids))
        if not ids:
            return {}
        # The database is authoritative. Decode only vectors for currently readable records.
        scores: dict[str, float] = {}
        for start in range(0, len(ids), 400):
            part = ids[start:start + 400]
            rows = self.db.query(
                "SELECT target_id,vector_blob FROM embeddings WHERE target_kind=? AND model_key=?"
                f" AND target_id IN ({','.join('?' * len(part))})", [target_kind, model_key, *part])
            for row in rows:
                sim = dot(query_vec, unpack_vector(row["vector_blob"]))
                if sim > 0:
                    scores[row["target_id"]] = round(sim, 4)
        return scores

    def delete_for(self, target_kind: TargetKind, target_ids: Iterable[str]) -> None:
        ids = list(target_ids)
        if not ids:
            return
        with self.db.tx() as c:
            for i in range(0, len(ids), 400):
                batch = ids[i:i + 400]
                marks = ",".join("?" * len(batch))
                c.execute(f"DELETE FROM embeddings WHERE target_kind=? AND target_id IN ({marks})",
                          [target_kind, *batch])
