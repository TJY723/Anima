"""Unified Knowledge Base: SHA-256 deduplicated file vault, smart chunking, collections,
character/agent grants, and hybrid FTS5 + vector retrieval.
"""

from __future__ import annotations

import hashlib
import mimetypes
import re
from array import array
from pathlib import Path
from typing import Any, Iterable

from anima.core import textsearch
from anima.core.db import Database, utcnow
from anima.core.errors import ModelGatewayError, NotFound, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.permissions import PermissionService
from anima.core.services.vectors import VectorService

DEFAULT_CHUNK_CHARS = 700
CHUNK_OVERLAP = 80
_TEXT_EXTS = {
    ".md", ".markdown", ".txt", ".json", ".jsonl", ".csv", ".tsv", ".yaml", ".yml",
    ".toml", ".ini", ".cfg", ".py", ".ts", ".tsx", ".js", ".jsx", ".html", ".htm",
    ".xml", ".sql", ".sh", ".bat", ".ps1", ".log", ".rst", ".tex",
}


def _decode_document(data: bytes, filename: str) -> str:
    ext = Path(filename).suffix.lower() if filename else ""
    if ext == ".pdf":
        try:
            import io

            from pypdf import PdfReader  # type: ignore[import-not-found]
            reader = PdfReader(io.BytesIO(data))
            text = "\n\n".join((p.extract_text() or "").strip() for p in reader.pages)
            if text.strip():
                return text
        except ImportError as exc:
            raise PolicyViolation("当前环境未安装 PDF 解析库（pypdf），请先转为 Markdown / TXT 再上传") from exc
        raise PolicyViolation("未能从该 PDF 提取出文本内容（可能是扫描图片）")
    if ext and ext not in _TEXT_EXTS and b"\x00" in data[:4096]:
        raise PolicyViolation(f"暂不支持解析二进制文件类型：{ext}（目前支持 Markdown / TXT / JSON / 代码等文本格式）")
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise PolicyViolation("无法解码该文件为文本（请确认为 UTF-8 或 GB18030 文本文件）")


def _estimate_tokens(text: str) -> int:
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = max(0, len(text) - cjk)
    return max(1, cjk + (other + 3) // 4)


def chunk_text(text: str, *, title: str = "", max_chars: int = DEFAULT_CHUNK_CHARS,
               overlap: int = CHUNK_OVERLAP) -> list[str]:
    """Heading-aware Markdown & paragraph chunker that preserves section breadcrumbs."""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return []

    sections: list[tuple[str, str]] = []
    heading_stack: list[tuple[int, str]] = []
    buf: list[str] = []

    def flush() -> None:
        body = "\n".join(buf).strip()
        buf.clear()
        if not body:
            return
        crumb = " > ".join([t for _, t in heading_stack])
        prefix = f"[{title} · {crumb}]\n" if (title and crumb) else (f"[{crumb}]\n" if crumb else "")
        sections.append((prefix, body))

    for line in normalized.split("\n"):
        m = re.match(r"^(#{1,4})\s+(.+?)\s*$", line)
        if m:
            flush()
            level = len(m.group(1))
            htext = m.group(2).strip("# ").strip()
            heading_stack = [(lv, h) for lv, h in heading_stack if lv < level]
            heading_stack.append((level, htext))
        else:
            buf.append(line)
    flush()

    chunks: list[str] = []
    for prefix, body in sections:
        paras = [p.strip() for p in re.split(r"\n{2,}", body) if p.strip()]
        cur = ""
        for p in paras:
            if len(p) > max_chars:
                if cur:
                    chunks.append((prefix + cur).strip())
                    cur = ""
                step = max(120, max_chars - overlap)
                for i in range(0, len(p), step):
                    part = p[i:i + max_chars].strip()
                    if part:
                        chunks.append((prefix + part).strip())
                continue
            cand = f"{cur}\n\n{p}" if cur else p
            if len(prefix) + len(cand) <= max_chars:
                cur = cand
            else:
                if cur:
                    chunks.append((prefix + cur).strip())
                tail = cur[-overlap:].strip() if (cur and overlap > 0) else ""
                cur = f"{tail}\n{p}".strip() if tail and len(prefix) + len(tail) + len(p) + 1 <= max_chars else p
        if cur:
            chunks.append((prefix + cur).strip())
    return chunks


class KnowledgeService:
    def __init__(self, data_dir: Path, db: Database, permissions: PermissionService,
                 vectors: VectorService, owner_id: str) -> None:
        self.data_dir = Path(data_dir)
        self.files_dir = self.data_dir / "files"
        self.db = db
        self.permissions = permissions
        self.vectors = vectors
        self.owner_id = owner_id

    # ------------------------------------------------------------------ collections

    def ensure_default_collection(self) -> dict[str, Any]:
        row = self.db.query_one("SELECT id FROM collections ORDER BY created_at LIMIT 1")
        if row:
            return self.get_collection(row["id"])
        return self.create_collection("通用资料馆", description="共享的个人参考文档与笔记")

    def create_collection(self, title: str, *, kind: str = "library", description: str = "") -> dict[str, Any]:
        clean = title.strip()
        if not clean:
            raise PolicyViolation("文集名称不能为空")
        cid = new_id("collection")
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO collections(id, kind, title, owner_principal_id, created_at, description)"
                " VALUES (?,?,?,?,?,?)",
                (cid, kind, clean, self.owner_id, utcnow(), description.strip()),
            )
        return self.get_collection(cid)

    def list_collections(self) -> list[dict[str, Any]]:
        rows = self.db.query(
            "SELECT col.*,"
            " (SELECT COUNT(*) FROM collection_documents cd JOIN documents d ON d.id=cd.document_id"
            "  WHERE cd.collection_id=col.id AND d.deleted_at IS NULL) AS document_count"
            " FROM collections col ORDER BY col.created_at"
        )
        out = []
        for r in rows:
            d = dict(r)
            d["grants"] = self.permissions.collection_grants(collection_id=d["id"])
            out.append(d)
        return out

    def get_collection(self, collection_id: str) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT col.*,"
            " (SELECT COUNT(*) FROM collection_documents cd JOIN documents d ON d.id=cd.document_id"
            "  WHERE cd.collection_id=col.id AND d.deleted_at IS NULL) AS document_count"
            " FROM collections col WHERE col.id=?",
            (collection_id,),
        )
        if not row:
            raise NotFound(collection_id)
        d = dict(row)
        d["grants"] = self.permissions.collection_grants(collection_id=collection_id)
        return d

    def delete_collection(self, collection_id: str) -> None:
        self.get_collection(collection_id)
        with self.db.tx() as c:
            c.execute("DELETE FROM collection_documents WHERE collection_id=?", (collection_id,))
            c.execute("UPDATE grants SET revoked_at=? WHERE target_kind='collection' AND target_id=? AND revoked_at IS NULL",
                      (utcnow(), collection_id))
            c.execute("DELETE FROM collections WHERE id=?", (collection_id,))

    # ------------------------------------------------------------------ files & documents

    def _store_file(self, data: bytes, filename: str, mime: str = "") -> str:
        digest = hashlib.sha256(data).hexdigest()
        existing = self.db.query_one("SELECT id FROM files WHERE sha256=?", (digest,))
        if existing:
            return existing["id"]
        rel = Path("files") / digest[:2] / digest
        full = self.data_dir / rel
        full.parent.mkdir(parents=True, exist_ok=True)
        full.write_bytes(data)
        guessed = mime or mimetypes.guess_type(filename)[0] or "text/plain; charset=utf-8"
        fid = new_id("file")
        with self.db.tx() as c:
            c.execute(
                "INSERT INTO files(id, sha256, size, mime, stored_path, created_at) VALUES (?,?,?,?,?,?)",
                (fid, digest, len(data), guessed, str(rel).replace("\\", "/"), utcnow()),
            )
        return fid

    def ingest_bytes(
        self,
        title: str,
        data: bytes,
        *,
        filename: str = "",
        mime: str = "",
        collection_ids: Iterable[str] = (),
        source_kind: str = "upload",
        source_uri: str | None = None,
        auto_embed: bool = True,
    ) -> dict[str, Any]:
        clean_title = (title or Path(filename).stem or "未命名文档").strip()
        if not clean_title:
            raise PolicyViolation("文档标题不能为空")
        text = _decode_document(data, filename)
        parts = chunk_text(text, title=clean_title)
        if not parts:
            raise PolicyViolation("文档内容为空，无法建立索引")

        col_ids = list(dict.fromkeys(c for c in collection_ids if c))
        if not col_ids:
            col_ids = [self.ensure_default_collection()["id"]]
        for cid in col_ids:
            self.get_collection(cid)  # validate exists

        file_id = self._store_file(data, filename, mime)
        doc_id = new_id("document")
        ver_id = new_id("document_version")
        now = utcnow()
        chunk_pairs: list[tuple[str, str]] = []

        with self.db.tx() as c:
            c.execute(
                "INSERT INTO documents(id, title, source_kind, source_uri, current_version, created_at)"
                " VALUES (?,?,?,?,1,?)",
                (doc_id, clean_title, source_kind, source_uri, now),
            )
            c.execute(
                "INSERT INTO document_versions(id, document_id, version, file_id, parsed_at, index_state)"
                " VALUES (?,?,1,?,?,'indexed')",
                (ver_id, doc_id, file_id, now),
            )
            for cid in col_ids:
                c.execute("INSERT OR IGNORE INTO collection_documents(collection_id, document_id) VALUES (?,?)",
                          (cid, doc_id))
            for ordinal, body in enumerate(parts):
                chk_id = new_id("chunk")
                c.execute(
                    "INSERT INTO chunks(id, document_version_id, ordinal, content, token_count) VALUES (?,?,?,?,?)",
                    (chk_id, ver_id, ordinal, body, _estimate_tokens(body)),
                )
                chunk_pairs.append((chk_id, body))

        embedded = 0
        if auto_embed and self.vectors.gateway.is_configured("embedding"):
            try:
                res = self.vectors.index_items("chunk", chunk_pairs)
                embedded = res["indexed"]
                if embedded == len(chunk_pairs):
                    with self.db.tx() as c:
                        c.execute("UPDATE document_versions SET index_state='embedded' WHERE id=?", (ver_id,))
            except ModelGatewayError:
                pass

        doc = self.get_document(doc_id)
        doc["embedded_chunks"] = embedded
        return doc

    def list_documents(self, *, collection_id: str | None = None) -> list[dict[str, Any]]:
        if collection_id:
            rows = self.db.query(
                "SELECT d.*, v.id AS version_id, v.index_state, f.size, f.sha256, f.mime,"
                " (SELECT COUNT(*) FROM chunks c WHERE c.document_version_id=v.id) AS chunk_count"
                " FROM documents d"
                " JOIN collection_documents cd ON cd.document_id=d.id"
                " JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version"
                " JOIN files f ON f.id=v.file_id"
                " WHERE d.deleted_at IS NULL AND cd.collection_id=?"
                " ORDER BY d.created_at DESC",
                (collection_id,),
            )
        else:
            rows = self.db.query(
                "SELECT d.*, v.id AS version_id, v.index_state, f.size, f.sha256, f.mime,"
                " (SELECT COUNT(*) FROM chunks c WHERE c.document_version_id=v.id) AS chunk_count"
                " FROM documents d"
                " JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version"
                " JOIN files f ON f.id=v.file_id"
                " WHERE d.deleted_at IS NULL"
                " ORDER BY d.created_at DESC"
            )
        out = []
        mk = self.vectors.gateway.embedding_model_key()
        for r in rows:
            d = dict(r)
            d["collection_ids"] = [
                cr["collection_id"]
                for cr in self.db.query("SELECT collection_id FROM collection_documents WHERE document_id=?", (d["id"],))
            ]
            if mk:
                d["embedded_chunks"] = int(self.db.query_one(
                    "SELECT COUNT(*) FROM embeddings e JOIN chunks c ON c.id=e.target_id"
                    " WHERE e.target_kind='chunk' AND e.model_key=? AND c.document_version_id=?",
                    (mk, d["version_id"]),
                )[0])
            else:
                d["embedded_chunks"] = 0
            out.append(d)
        return out

    def get_document(self, doc_id: str) -> dict[str, Any]:
        row = self.db.query_one(
            "SELECT d.*, v.id AS version_id, v.index_state, f.size, f.sha256, f.mime"
            " FROM documents d"
            " JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version"
            " JOIN files f ON f.id=v.file_id"
            " WHERE d.id=? AND d.deleted_at IS NULL",
            (doc_id,),
        )
        if not row:
            raise NotFound(doc_id)
        d = dict(row)
        d["collection_ids"] = [
            cr["collection_id"]
            for cr in self.db.query("SELECT collection_id FROM collection_documents WHERE document_id=?", (doc_id,))
        ]
        d["chunks"] = [
            dict(cr)
            for cr in self.db.query(
                "SELECT id, ordinal, content, token_count FROM chunks WHERE document_version_id=? ORDER BY ordinal",
                (d["version_id"],),
            )
        ]
        d["chunk_count"] = len(d["chunks"])
        return d

    def delete_document(self, doc_id: str) -> None:
        doc = self.get_document(doc_id)
        chk_ids = [c["id"] for c in doc["chunks"]]
        self.vectors.delete_for("chunk", chk_ids)
        with self.db.tx() as c:
            c.execute("UPDATE documents SET deleted_at=? WHERE id=?", (utcnow(), doc_id))
            c.execute("DELETE FROM collection_documents WHERE document_id=?", (doc_id,))
            c.execute("DELETE FROM chunks WHERE document_version_id IN (SELECT id FROM document_versions WHERE document_id=?)",
                      (doc_id,))

    # ------------------------------------------------------------------ hybrid search

    def search_chunks(
        self,
        reader_id: str,
        query: str,
        *,
        limit: int = 10,
        collection_ids: list[str] | None = None,
        query_vec: tuple[array, str] | None = None,
    ) -> list[dict[str, Any]]:
        """Permission-scoped hybrid search (FTS5 + LIKE fallback + optional vector cosine)."""
        readable = set(self.permissions.readable_collections(reader_id))
        scope = [c for c in (collection_ids or readable) if c in readable]
        if not scope:
            return []
        marks = ",".join("?" * len(scope))
        base_join = (
            " JOIN document_versions v ON v.id=c.document_version_id"
            " JOIN documents d ON d.id=v.document_id"
            " JOIN collection_documents cd ON cd.document_id=d.id"
            " JOIN collections col ON col.id=cd.collection_id"
        )
        base_where = f"d.deleted_at IS NULL AND v.version=d.current_version AND cd.collection_id IN ({marks})"

        candidates: dict[str, dict[str, Any]] = {}
        expr = textsearch.trigram_match_expr(query)
        if expr:
            for r in self.db.query(
                "SELECT c.id, c.ordinal, c.content, c.token_count, d.id AS document_id, d.title AS document_title,"
                " col.id AS collection_id, col.title AS collection_title"
                f" FROM chunks_fts f JOIN chunks c ON c.rowid=f.rowid {base_join}"
                f" WHERE chunks_fts MATCH ? AND {base_where} ORDER BY f.rank LIMIT 300",
                [expr, *scope],
            ):
                candidates.setdefault(r["id"], dict(r))

        for words in textsearch.short_matches(query, candidates, max_terms=16):
            condition = " AND ".join("instr(lower(c.content),?)>0" if word.isascii() else
                                     "instr(c.content,?)>0" for word in words)
            for r in self.db.query(
                "SELECT c.id, c.ordinal, c.content, c.token_count, d.id AS document_id, d.title AS document_title,"
                " col.id AS collection_id, col.title AS collection_title"
                f" FROM chunks c {base_join}"
                f" WHERE {condition} AND {base_where} LIMIT 150",
                [*words, *scope],
            ):
                candidates.setdefault(r["id"], dict(r))

        # Vector semantic recall over ALL chunks inside readable collections!
        sem_scores: dict[str, float] = {}
        if query_vec is not None:
            q_arr, mk = query_vec
            allowed = self.db.query(
                f"SELECT DISTINCT c.id FROM chunks c {base_join}"
                " JOIN embeddings e ON e.target_kind='chunk' AND e.target_id=c.id"
                f" WHERE e.model_key=? AND {base_where}", [mk, *scope])
            sem_scores = self.vectors.score_candidates("chunk", q_arr, mk, (r["id"] for r in allowed))
            best = [cid for cid, sim in sorted(sem_scores.items(), key=lambda kv: -kv[1])
                    if sim >= 0.25][:max(limit * 3, 25)]
            if best:
                for row in self.db.query(
                    "SELECT c.id, c.ordinal, c.content, c.token_count, d.id AS document_id,"
                    " d.title AS document_title, col.id AS collection_id, col.title AS collection_title"
                    f" FROM chunks c {base_join} WHERE {base_where} AND c.id IN ({','.join('?' * len(best))})",
                    [*scope, *best],
                ):
                    candidates.setdefault(row["id"], dict(row))

        hits: list[dict[str, Any]] = []
        for cid, row in candidates.items():
            lex = textsearch.overlap_score(query, row["content"])
            sem = sem_scores.get(cid, 0.0)
            if lex <= 0 and sem < 0.25:
                continue
            score = max(lex, sem) * 0.7 + (lex + sem) * 0.15 if sem > 0 else lex
            row["score"] = round(score, 4)
            row["lexical_score"] = round(lex, 4)
            row["semantic_score"] = round(sem, 4)
            hits.append(row)

        hits.sort(key=lambda h: h["score"], reverse=True)
        return hits[:limit]
