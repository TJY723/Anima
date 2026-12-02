"""REST API + WebUI host. A thin layer: every rule lives in the core (ADR-0007).

Handlers are plain ``def`` so Starlette runs them in its thread pool; the core is
synchronous and thread-safe. The WebUI acts as the owner ("我"); ``/api/recall``
lets the owner see exactly what a character would recall.
"""

from __future__ import annotations

import asyncio
import json
import secrets
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

import jiurecall
from jiurecall.core.errors import JiuRecallError, NotFound, PermissionDenied, PolicyViolation
from jiurecall.core.instance import JiuRecall
from jiurecall.importers import FORMATS, ImportFormatError
from jiurecall.server.security import LocalOnlyGuard

MAX_UPLOAD = 512 * 1024 * 1024
UPLOAD_TTL = 24 * 3600


# ------------------------------------------------------------------ request models

class CharacterCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    persona: dict[str, Any] = {}
    share_global: bool = True


class PersonaUpdate(BaseModel):
    changes: dict[str, Any]
    reason: str = ""


class Rollback(BaseModel):
    version: int


class Locks(BaseModel):
    fields: list[str]


class GrantSet(BaseModel):
    principal_id: str
    namespace_id: str
    read: bool = False
    propose: bool = False
    write: bool = False


class MemoryCreate(BaseModel):
    namespace_id: str
    content: str = Field(min_length=1)
    kind: str = "fact"
    realm: str = "reality"
    epistemic: Literal["user_confirmed", "user_stated", "ai_inferred", "speculative"] = "user_confirmed"
    temporal: Literal["timeless", "planned", "ongoing", "completed", "expired"] = "timeless"
    importance: float = Field(0.5, ge=0, le=1)
    pinned: bool = False
    occurred_at: str | None = None
    supersedes_id: str | None = None
    reason: str = ""


class MemoryUpdate(BaseModel):
    changes: dict[str, Any]
    reason: str = ""


class LockFlag(BaseModel):
    locked: bool


class RecallQuery(BaseModel):
    as_principal_id: str
    query: str = Field(min_length=1)
    limit: int = Field(10, ge=1, le=50)


class ImportRequest(BaseModel):
    upload_id: str
    format: str | None = None
    character_id: str | None = None
    speaker_roles: dict[str, str] = {}


# ------------------------------------------------------------------ app

def create_app(jr: JiuRecall, *, static_dir: Path | None = None) -> FastAPI:
    # Interactive docs are off: they load scripts from a CDN, which the CSP (and offline use) forbids.
    app = FastAPI(title="JiuRecall", version=jiurecall.__version__, docs_url=None,
                  openapi_url="/api/openapi.json", redoc_url=None)
    app.add_middleware(LocalOnlyGuard)
    uploads = jr.data_dir / "tmp" / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    _sweep(uploads)

    @app.exception_handler(JiuRecallError)
    async def _core_error(_: Request, exc: JiuRecallError):
        status = {NotFound: 404, PermissionDenied: 403, PolicyViolation: 422}.get(type(exc), 400)
        return JSONResponse({"error": type(exc).__name__, "message": str(exc)}, status_code=status)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException):
        return JSONResponse({"error": f"http_{exc.status_code}", "message": str(exc.detail)},
                            status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(x) for x in first.get("loc", []) if x != "body")
        return JSONResponse({"error": "invalid_request", "message": f"{where}: {first.get('msg', '请求格式错误')}",
                             "details": jsonable_encoder(exc.errors())}, status_code=422)

    @app.exception_handler(ImportFormatError)
    async def _format_error(_: Request, exc: ImportFormatError):
        return JSONResponse({"error": "ImportFormatError", "message": str(exc)}, status_code=422)

    # ---------- overview

    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": jiurecall.__version__, "instance_id": jr.instance_id}

    @app.get("/api/overview")
    def overview():
        return {
            "stats": jr.stats(),
            "owner_id": jr.owner_id,
            "global_namespace_id": jr.global_namespace_id,
            "data_dir": str(jr.data_dir),
            "capabilities": {
                "import": {"available": True, "formats": list(FORMATS)},
                "extraction": {"available": False, "reason": "模型网关与自动提取尚未实现（P0 下一步）"},
                "dreaming": {"available": False, "reason": "后台整理尚未实现"},
                "knowledge": {"available": False, "reason": "知识库尚未实现"},
                "backup": {"available": False, "reason": "完整档案导出/恢复尚未实现"},
            },
            "recent_imports": jr.events.list_batches()[:5],
        }

    # ---------- namespaces & grants

    @app.get("/api/namespaces")
    def namespaces():
        rows = jr.db.query(
            "SELECT n.id, n.kind, n.title, n.owner_principal_id, p.display_name AS owner_name,"
            " (SELECT COUNT(*) FROM memories m WHERE m.namespace_id=n.id AND m.deleted_at IS NULL) AS memory_count"
            " FROM namespaces n LEFT JOIN principals p ON p.id=n.owner_principal_id"
            " WHERE p.archived_at IS NULL ORDER BY n.created_at")
        return [dict(r) for r in rows]

    @app.put("/api/grants")
    def set_grant(body: GrantSet):
        if body.principal_id == jr.owner_id:
            raise HTTPException(422, "主人默认拥有全部权限，无需授权")
        if not (body.read or body.propose or body.write):
            jr.permissions.revoke(body.principal_id, body.namespace_id)
        else:
            jr.permissions.grant(body.principal_id, body.namespace_id, read=body.read,
                                 propose=body.propose, write=body.write)
        return jr.permissions.active_grants(principal_id=body.principal_id)

    # ---------- characters

    @app.get("/api/characters")
    def list_characters():
        return jr.characters.list()

    @app.post("/api/characters", status_code=201)
    def create_character(body: CharacterCreate):
        cid = jr.characters.create(body.name.strip(), persona=body.persona, share_global=body.share_global)
        return jr.characters.get(cid)

    @app.get("/api/characters/{cid}")
    def get_character(cid: str):
        return {**jr.characters.get(cid), "grants": jr.permissions.active_grants(principal_id=cid),
                "history": jr.characters.persona_history(cid)}

    @app.patch("/api/characters/{cid}/persona")
    def update_persona(cid: str, body: PersonaUpdate):
        jr.characters.update_persona(cid, body.changes, author="user", reason=body.reason)
        return get_character(cid)

    @app.get("/api/characters/{cid}/persona/versions/{version}")
    def persona_version(cid: str, version: int):
        return jr.characters.persona_version(cid, version)

    @app.post("/api/characters/{cid}/persona/rollback")
    def rollback(cid: str, body: Rollback):
        jr.characters.rollback_persona(cid, body.version)
        return get_character(cid)

    @app.put("/api/characters/{cid}/persona/locks")
    def set_locks(cid: str, body: Locks):
        jr.characters.set_locked_fields(cid, body.fields)
        return get_character(cid)

    # ---------- memories

    @app.get("/api/memories")
    def list_memories(namespace_id: str | None = None, q: str | None = None,
                      limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
        if q and q.strip():
            ns = [namespace_id] if namespace_id else None
            return jr.memories.search(jr.owner_id, q, limit=limit, namespaces=ns, include_expired=True)
        if namespace_id:
            return jr.memories.list(jr.owner_id, namespace_id, limit=limit, offset=offset)
        rows = jr.db.query(
            "SELECT m.*, n.title AS namespace_title, n.kind AS namespace_kind FROM memories m"
            " JOIN namespaces n ON n.id=m.namespace_id WHERE m.deleted_at IS NULL"
            " ORDER BY m.created_at DESC LIMIT ? OFFSET ?", (limit, offset))
        return [dict(r) for r in rows]

    @app.post("/api/memories", status_code=201)
    def create_memory(body: MemoryCreate):
        data = body.model_dump()
        ns, content, reason = data.pop("namespace_id"), data.pop("content"), data.pop("reason")
        mid = jr.memories.add(jr.owner_id, ns, content, sources=[("manual", jr.owner_id)],
                              reason=reason or "用户手动添加", **data)
        return jr.memories.get(jr.owner_id, mid)

    @app.get("/api/memories/{mid}")
    def get_memory(mid: str):
        mem = jr.memories.get(jr.owner_id, mid)
        history = jr.memories.history(jr.owner_id, mid)
        for h in history:
            h["snapshot"] = json.loads(h.pop("snapshot_json"))
        readers = [g for g in jr.permissions.active_grants(namespace_id=mem["namespace_id"]) if g["can_read"]]
        ns = jr.db.query_one("SELECT title, kind FROM namespaces WHERE id=?", (mem["namespace_id"],))
        return {**mem, "namespace_title": ns["title"], "namespace_kind": ns["kind"], "history": history,
                "readers": readers}

    @app.patch("/api/memories/{mid}")
    def update_memory(mid: str, body: MemoryUpdate):
        jr.memories.update(jr.owner_id, mid, body.changes, reason=body.reason or "用户编辑")
        return get_memory(mid)

    @app.put("/api/memories/{mid}/lock")
    def lock_memory(mid: str, body: LockFlag):
        jr.memories.set_locked(jr.owner_id, mid, body.locked)
        return get_memory(mid)

    @app.delete("/api/memories/{mid}")
    def delete_memory(mid: str):
        jr.memories.delete(jr.owner_id, mid)
        return {"deleted": mid}

    @app.post("/api/recall")
    def recall(body: RecallQuery):
        hits = jr.memories.search(body.as_principal_id, body.query, limit=body.limit)
        return {"as_principal_id": body.as_principal_id,
                "readable_namespaces": jr.permissions.readable_namespaces(body.as_principal_id),
                "hits": hits}

    # ---------- uploads & imports

    @app.post("/api/uploads", status_code=201)
    async def upload(request: Request, filename: str = Query("", max_length=255)):
        declared = int(request.headers.get("content-length") or 0)
        if declared > MAX_UPLOAD:
            raise HTTPException(413, "文件超过 512 MB")
        upload_id = secrets.token_hex(16)
        path = uploads / upload_id
        size = 0
        with path.open("wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_UPLOAD:
                    f.close()
                    path.unlink(missing_ok=True)
                    raise HTTPException(413, "文件超过 512 MB")
                f.write(chunk)
        (uploads / f"{upload_id}.name").write_text(Path(filename).name, encoding="utf-8")
        return {"upload_id": upload_id, "size": size, "filename": Path(filename).name}

    def _read_upload(upload_id: str) -> tuple[bytes, str]:
        if not upload_id.isalnum() or not (uploads / upload_id).is_file():
            raise HTTPException(404, "上传的文件不存在或已过期，请重新选择文件")
        name_file = uploads / f"{upload_id}.name"
        name = name_file.read_text(encoding="utf-8") if name_file.exists() else ""
        return (uploads / upload_id).read_bytes(), name

    @app.post("/api/imports/preview")
    async def import_preview(body: ImportRequest):
        data, name = _read_upload(body.upload_id)
        return await asyncio.to_thread(jr.imports.preview, data, name, body.format)

    @app.post("/api/imports", status_code=201)
    async def import_run(body: ImportRequest):
        data, name = _read_upload(body.upload_id)
        result = await asyncio.to_thread(jr.imports.run, data, name, fmt=body.format,
                                         character_id=body.character_id, speaker_roles=body.speaker_roles)
        for p in (uploads / body.upload_id, uploads / f"{body.upload_id}.name"):
            p.unlink(missing_ok=True)
        return result

    @app.get("/api/imports")
    def import_batches():
        return jr.events.list_batches()

    @app.post("/api/imports/{batch_id}/revert")
    def import_revert(batch_id: str):
        return {"deleted_events": jr.events.revert_batch(batch_id)}

    @app.get("/api/sessions")
    def sessions(character_id: str | None = None, limit: int = Query(200, ge=1, le=1000)):
        return jr.events.list_sessions(character_id=character_id, limit=limit)

    @app.get("/api/sessions/{sid}/events")
    def session_events(sid: str, limit: int = Query(500, ge=1, le=2000), offset: int = Query(0, ge=0)):
        return jr.events.list_events(sid, limit=limit, offset=offset)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(rest: str):
        raise HTTPException(404, f"没有这个接口：/api/{rest}")

    # ---------- WebUI

    if static_dir and (static_dir / "index.html").is_file():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="webui")
    else:
        @app.get("/", response_class=HTMLResponse)
        def no_webui():
            return ("<!doctype html><meta charset=utf-8><title>JiuRecall</title>"
                    "<p>JiuRecall 服务正在运行，但 WebUI 尚未构建。</p>"
                    "<p>在项目目录执行 <code>cd webui &amp;&amp; npm install &amp;&amp; npm run build</code> 后刷新。"
                    " 接口描述：<a href=/api/openapi.json>/api/openapi.json</a></p>")

    return app


def _sweep(uploads: Path) -> None:
    cutoff = time.time() - UPLOAD_TTL
    for p in uploads.iterdir():
        if p.is_file() and p.stat().st_mtime < cutoff:
            p.unlink(missing_ok=True)
