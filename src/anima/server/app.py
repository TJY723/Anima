"""REST API + Streamable HTTP MCP + WebUI host. A thin layer: every rule lives in the core (ADR-0007).

Handlers are plain ``def`` so Starlette runs them in its thread pool; the core is
synchronous and thread-safe. The WebUI acts as the owner ("我"); ``/api/recall``
lets the owner see exactly what a character or agent would recall; ``/mcp`` and
``/api/v1/*`` let external agents and plugins sync in real time on localhost or a server.
"""

from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import logging
import re
import secrets
import sqlite3
import tempfile
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Literal

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.background import BackgroundTask
from starlette.exceptions import HTTPException as StarletteHTTPException

import anima
from anima.core.db import utcnow
from anima.core.errors import (
    AnimaError,
    BudgetExceededError,
    Conflict,
    ModelGatewayError,
    ModelNotConfiguredError,
    NotFound,
    PermissionDenied,
    PolicyViolation,
)
from anima.core.instance import Anima
from anima.core.modules import INFRASTRUCTURE_GUARANTEES, MODULE_SPECS, SOUL_PRESETS
from anima.core.services import astrbot, backups, card_import, connections, corrections, dsh, memory_feed, room
from anima.core.services.agents import AgentCategory, normalize_platform
from anima.core.services.aloud import AloudIn
from anima.core.services.bond import BondEdit
from anima.core.services.chronicle import View
from anima.core.services.circle import ListenIn, PersonNoteIn, TieIn
from anima.core.services.continuity import optional
from anima.core.services.dates import DateIn, local_today
from anima.core.services.digest import ScopeKind
from anima.core.services.events import EventIn
from anima.core.services.gateway import PROVIDER_PRESETS, ModelRole, ProviderKind, Stopped
from anima.core.services.journal import EntryPatch, WriteIn
from anima.core.services.life import LifeIn
from anima.core.services.live import Live
from anima.core.services.manner import HabitsIn, Manner, MannerIn, NoteIn
from anima.core.services.memoirs import StoryEdit
from anima.core.services.memory_actions import Batch, MemoryActions
from anima.core.services.memory_edits import Ask, Edits, MemoryEdits, Move, Split
from anima.core.services.outside import CityIn, OutsideIn, WeatherError, YoursIn
from anima.core.services.photo_wall import photos, require_photo
from anima.core.services.pictures import DrawIn, DrawingSave
from anima.core.services.projects import NewTask, PlanEdit, TaskPatch
from anima.core.services.recovery import RestoreService
from anima.core.services.relationships import Correction, StylePreview
from anima.core.services.reminders import CallAnswer, NewReminder, ReminderEdit, ReminderRules
from anima.core.services.speech import SayIn, SpeechSave
from anima.core.services.stickers import Borrow, Exchange, LookAt, Several, StickerEdit, StickerRules
from anima.core.services.story_writer import Role as WriterRole
from anima.core.services.story_writer import WriteChoice
from anima.core.services.talk import TURN_KEY, RetryWithout
from anima.core.services.tiers import tier_of
from anima.core.services.together import LinesIn, TableIn, TurnIn
from anima.core.services.world import Gathering, WorldSettings
from anima.core.worker import DreamWorker
from anima.importers import FORMATS, ImportFormatError
from anima.mcp_server import McpDispatcher
from anima.server import astrbot_package, dsh_package, nearby, preferences, support
from anima.server.security import OWNER_HEADER, PAIRING_SECONDS, LocalOnlyGuard, OwnerAccess, extract_bearer

MAX_UPLOAD = 512 * 1024 * 1024
UPLOAD_TTL = 24 * 3600

log = logging.getLogger("anima.server")


class _ImportProgress:
    # Publish the two numbers together. Do not store text, filenames or a second copy of the upload.
    counts = (0, 0)

    def report(self, processed: int, total: int) -> None:
        self.counts = (processed, total)


# ------------------------------------------------------------------ request models

class RestoreSource(BaseModel):
    upload_id: str | None = Field(None, pattern="^[a-f0-9]{32}$")
    point_id: str | None = Field(None, pattern="^[a-f0-9]{32}$")
    auto_name: str | None = Field(None, max_length=80)


class RestoreChoice(BaseModel):
    preview_id: str = Field(pattern="^[a-f0-9]{32}$")


class RestoreConfirm(RestoreChoice):
    confirm: bool = Field(strict=True)


class CharacterCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    persona: dict[str, Any] = {}
    share_global: bool = False
    preset: str | None = None


class CardRead(BaseModel):
    upload_id: str = Field(pattern="^[a-f0-9]{32}$")
    unsure: bool = False  # a .json may just as well be a chat record


class CardImport(BaseModel):
    upload_id: str = Field(pattern="^[a-f0-9]{32}$")
    name: str = Field("", max_length=100)
    lore: bool = True


class WatchUpdates(BaseModel):
    watch: bool = Field(strict=True)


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
    visibility: Literal["private", "shareable", "public"] = "private"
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
    source_platform: str = "manual"
    emotion_tag: str = ""
    emotion_intensity: float = Field(0.0, ge=0, le=1)
    source_channel: str = ""
    tier: Literal["core", "milestone", "habit", "daily"] | None = None
    cues: str = Field("", max_length=400)


class Transfer(BaseModel):
    namespace_id: str = Field(min_length=1, max_length=100)
    revision: int = Field(ge=1, strict=True)


class MemoryUpdate(BaseModel):
    revision: int | None = Field(None, ge=1, strict=True)
    changes: dict[str, Any]
    reason: str = ""


class LockFlag(BaseModel):
    revision: int | None = Field(None, ge=1, strict=True)
    locked: bool


class RecallQuery(BaseModel):
    as_principal_id: str
    compare_permissions: bool = Field(False, strict=True)
    query: str = ""
    mode: Literal["auto", "eco", "fast", "deep"] | None = None
    audience: Literal["dm", "group", "public"] = "dm"
    limit: int = Field(10, ge=1, le=50)
    include_knowledge: bool = True
    include_history: bool = True
    rehearse: bool = False


class AppearancePatch(BaseModel):
    """Only the fields that are sent change. Null returns to the look derived from the name."""

    model_config = ConfigDict(extra="forbid")
    tone: Literal["tide", "mist", "fern", "clay", "rose", "dune"] | None = None
    scene: Literal["tide", "mist", "fern", "clay", "rose", "dune"] | None = None
    avatar: str | None = Field(None, max_length=120_000)


class PortraitUpload(BaseModel):
    upload_id: str = Field(pattern="^[a-f0-9]{32}$")


class SoulSettingsPatch(BaseModel):
    default_mode: Literal["eco", "deep"] | None = None
    affect_enabled: bool | None = None
    share_global: bool | None = None
    appearance: AppearancePatch | None = None


class SoulModulesPatch(BaseModel):
    preset: str | None = None
    modules: dict[str, bool] | None = None


class SoulIdentityPatch(BaseModel):
    core_values: list[Any] | None = None
    self_narrative: str | None = None
    will_autonomy: Literal["passive", "suggest", "proactive"] | None = None
    will_note: str | None = Field(None, max_length=120)


class SoulGoalCreate(BaseModel):
    kind: Literal["goal", "intention", "preference"] = "goal"
    title: str = Field(min_length=1, max_length=120)
    detail: str = ""
    priority: float = Field(0.6, ge=0.1, le=1.0)
    autonomy_hint: Literal["passive", "suggest", "proactive"] = "suggest"
    locked: bool = False


class SoulGoalUpdate(BaseModel):
    title: str | None = None
    detail: str | None = None
    status: Literal["active", "paused", "completed", "dismissed"] | None = None
    priority: float | None = Field(None, ge=0.1, le=1.0)
    autonomy_hint: Literal["passive", "suggest", "proactive"] | None = None
    locked: bool | None = None


class PersonName(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class AccountLink(BaseModel):
    platform: str
    external_id: str = Field(min_length=1, max_length=160)
    confirmed: Literal[True]


class AddressNames(BaseModel):
    dm: str = ""
    group: str = ""
    public: str = ""


class SenderContext(BaseModel):
    sender_platform: str | None = Field(None, min_length=1, max_length=48)
    sender_external_id: str | None = Field(None, min_length=1, max_length=160)


class PastLine(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class SoulSimulateRequest(SenderContext):
    message: str
    audience: Literal["dm", "group", "public"] = "dm"
    channel_label: str = ""
    mode: Literal["auto", "eco", "fast", "deep"] = "auto"
    use_llm: bool = Field(False, strict=True)
    commit_turn: bool = Field(False, strict=True)
    review_memory: bool = Field(True, strict=True)
    # What was just said in this window, so that a chat can go on. Sent to the model only.
    history: list[PastLine] = Field([], max_length=24)
    # Names this exchange. Sending it again after a failure never saves the same words twice.
    turn: str | None = Field(None, pattern=TURN_KEY)
    tz: int | None = Field(None, ge=-840, le=840)
    # Another answer to the newest exchange, and a setting both only imagine.
    again: bool = Field(False, strict=True)
    retry_without: RetryWithout | None = None
    scene: str = Field("", max_length=200)
    # Pictures put up beforehand, and the model the page showed as the one that looks at them.
    pictures: list[str] = Field([], max_length=3)
    eyes: str = Field("", max_length=16)
    reply_target: str | None = Field(None, pattern=r"^[a-f0-9]{16}$")

    @model_validator(mode="after")
    def _something_said(self):
        if not self.message and not self.pictures:
            raise ValueError("先写一句话，或者选一张图")
        if self.retry_without and not (
            self.again and self.turn and self.use_llm and self.commit_turn and self.audience == "dm"
            and not (self.pictures or self.scene or self.sender_platform or self.sender_external_id)
        ):
            raise ValueError("只能在重答最近一句已保存的私聊时，临时排除一条记忆。")
        return self


class LinkChange(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    deliver: bool | None = None
    room: bool | None = None
    handoff: bool | None = None
    expected_handoff_revision: int | None = Field(None, ge=0)

    @model_validator(mode="after")
    def _handoff_pair(self):
        if (self.handoff is None) != (self.expected_handoff_revision is None):
            raise ValueError("修改续聊时请同时提交开关和当前版本。")
        return self


class MannerTrial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=500)
    audience: Literal["dm", "group"] = "dm"
    manner: Manner
    address: str | None = Field(None, max_length=40)
    tz: int | None = Field(None, ge=-840, le=840)


class StopIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    turn: str = Field(pattern=TURN_KEY)
    again: bool = False  # Another answer was asked for. The old one stays.


class Withdrawal(BaseModel):
    event_ids: list[str] = Field(min_length=1, max_length=50)


class ProjectNamespaceCreate(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    member_soul_ids: list[str] = []
    can_write: bool = True


class SoulImportRequest(BaseModel):
    upload_id: str
    rename_to: str | None = None


class SoulAffectPatch(BaseModel):
    mood: str | None = None
    mood_note: str | None = None
    warmth: float | None = Field(None, ge=0, le=1)
    trust: float | None = Field(None, ge=0, le=1)
    impression: str | None = None
    locked: bool | None = None
    reason: str = ""


class SoulChannelBind(BaseModel):
    platform: str = Field(min_length=1, max_length=48)
    channel_key: str = Field(min_length=1, max_length=96)
    label: str = ""
    audience: Literal["dm", "group", "public"] = "dm"


class TimelineRequest(BaseModel):
    q: str = Field("", max_length=256, pattern=r"^[^\x00]*$")
    character_id: str | None = None
    unassigned: bool = False
    session_id: str | None = None
    limit: int = Field(40, ge=1, le=100)
    offset: int = Field(0, ge=0, le=2**53 - 1)


class ImportRequest(BaseModel):
    upload_id: str
    format: str | None = None
    character_id: str | None = None
    speaker_roles: dict[str, str] = Field(default_factory=dict)
    learn_relationship: bool = False


class ProviderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    kind: ProviderKind = "openai_compatible"
    base_url: str = Field(min_length=4, max_length=500)
    api_key: str = ""


class ProviderConnect(ProviderCreate):
    model: str = Field("", max_length=200)
    use: bool = True


class ProviderUpdate(BaseModel):
    name: str | None = None
    kind: ProviderKind | None = None
    base_url: str | None = None
    api_key: str | None = None


class ProviderTestRequest(BaseModel):
    model: str = ""


class RoleBindRequest(BaseModel):
    provider_id: str | None = None
    model: str = ""
    temperature: float = Field(0.2, ge=0.0, le=2.0)


class PolicyUpdateRequest(BaseModel):
    changes: dict[str, Any]


class DreamRunRequest(BaseModel):
    character_id: str | None = None
    session_ids: list[str] | None = None
    max_chunks: int = Field(20, ge=1, le=100)


class CandidateAcceptRequest(BaseModel):
    overrides: dict[str, Any] = {}
    supersede_conflict: bool = False


class AgentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    slug: str | None = None
    platform: str = "mcp"
    category: AgentCategory = "agent"
    description: str = ""
    share_global: bool = False


class AgentUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    platform: str | None = None
    category: AgentCategory | None = None
    share_global: bool | None = None
    can_write_global: bool | None = None


class TokenIssueRequest(BaseModel):
    label: str = ""


class DigestRefreshRequest(BaseModel):
    scope_kind: ScopeKind = "global"
    scope_id: str = "global"
    use_llm: bool = True
    force: bool = True


class RealtimeRememberRequest(BaseModel):
    content: str = Field(min_length=1)
    scope: Literal["agent", "about_me", "character", "character_self"] = "agent"
    agent_slug: str | None = None
    agent_name: str | None = None
    platform: str = "api"
    kind: str = "fact"
    temporal: Literal["timeless", "planned", "ongoing", "completed"] = "timeless"
    importance: float = Field(0.6, ge=0, le=1)
    occurred_at: str | None = None
    emotion_tag: str = ""
    emotion_intensity: float = Field(0.0, ge=0, le=1)
    source_channel: str = ""


class RealtimeRecallRequest(SenderContext):
    audience: Literal["dm", "group", "public"] = "dm"
    query: str = ""
    mode: Literal["eco", "fast", "deep"] | None = None
    agent_slug: str | None = None
    principal_id: str | None = None
    limit: int = Field(10, ge=1, le=50)
    include_knowledge: bool = True
    include_history: bool = True
    rehearse: bool = True


class CollectionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = ""


class CollectionGrantSet(BaseModel):
    principal_id: str
    read: bool = False
    write: bool = False


class DocumentCreate(BaseModel):
    title: str = ""
    content: str | None = None
    upload_id: str | None = None
    filename: str = ""
    collection_ids: list[str] = []
    auto_embed: bool = True


class SessionPatch(BaseModel):
    share_cross_chat: bool


class VesselInfuseRequest(BaseModel):
    share_global: bool | None = None
    soul_id: str | None = None
    bring: bool = False  # Hand what the app kept for itself to the companion moving in.
    guide: bool = False
    server_url: str = "http://127.0.0.1:8730"
    token: str = ""
    config_path: str | None = None


class RealtimeEventItem(BaseModel):
    sender_external_id: str | None = Field(None, min_length=1, max_length=160)
    role: Literal["user", "assistant", "system", "tool"] = "user"
    content: str = Field(min_length=1)
    occurred_at: str | None = None
    external_event_id: str | None = None


class RealtimeEventsRequest(BaseModel):
    audience: Literal["dm", "group", "public"] | None = None
    platform: str = "plugin"
    external_session_id: str = Field(min_length=1)
    title: str = ""
    agent_slug: str | None = None
    agent_name: str | None = None
    character_id: str | None = None
    channel_key: str = ""
    channel_label: str = ""
    events: list[RealtimeEventItem] = Field(min_length=1)


# ------------------------------------------------------------------ app

def create_app(
    jr: Anima,
    *,
    static_dir: Path | None = None,
    background_worker: bool = False,
    allow_remote: bool = False,
    owner_token: str | None = None,
    restart_desktop: Callable[[], None] | None = None,
    owner_access: OwnerAccess | None = None,
    preview: bool = False,
    tray: preferences.TrayBridge | None = None,
    update_transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    support.steady_platform()
    worker = DreamWorker(jr) if background_worker else None
    restores = RestoreService(jr.archive)
    updates, trouble = support.Updates(jr, transport=update_transport), support.Trouble()
    host = "preview" if preview else "server" if allow_remote else "windows" if tray else "source"
    # Only the managed token can verify the local connection. Another machine
    # can legitimately have its own token for the same application identity.
    clients: dict[str, tuple[str, bool]] = {}

    def record_receipt(agent: str, token_id: str, recalled: bool | None) -> None:
        with jr.db.tx() as conn:
            if not conn.execute(
                "SELECT 1 FROM managed_connections m JOIN app_tokens t ON t.id=m.token_id"
                " WHERE m.client_id=? AND m.token_id=? AND t.revoked_at IS NULL", (agent, token_id)
            ).fetchone():
                return
            previous = clients.get(agent)
            if recalled is not None or not previous or previous[0] != token_id:
                clients[agent] = (token_id, bool(recalled))

    def connection_receipts() -> dict:
        current = clients.copy()
        if not current:
            return {}
        managed = jr.db.query(
            "SELECT client_id,token_id FROM managed_connections m JOIN app_tokens t ON t.id=m.token_id"
            " WHERE t.revoked_at IS NULL"
        )
        return {
            agent: {"connected": True, "recalled": current[agent][1]}
            for agent, tid in managed if agent in current and current[agent][0] == tid
        }

    mcp_dispatcher = McpDispatcher(jr, on_events_logged=(worker.wake if worker else None))

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        # Attached here because the server sets up its own logging just before this runs.
        loggers = [logging.getLogger(name) for name in ("anima", "uvicorn.error")]
        for logger in loggers:
            logger.addHandler(trouble)
        if worker:
            worker.start()
        await door.resume()
        try:
            yield
        finally:
            await door.stop()
            for logger in loggers:
                logger.removeHandler(trouble)
            if worker:
                worker.stop()
            restores.close()

    # Interactive docs are off: they load scripts from a CDN, which the CSP (and offline use) forbids.
    app = FastAPI(title="Anima", version=anima.__version__, docs_url=None,
                  openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan)
    app.state.access = owner_access or OwnerAccess(owner_token)
    app.state.next_access = OwnerAccess(owner_token) if restart_desktop else None
    door = app.state.door = nearby.Door(jr, app, available=not (allow_remote or preview))
    app.add_middleware(
        LocalOnlyGuard,
        allow_remote=allow_remote,
        access=app.state.access,
        verify_app_token=jr.agents.verify_token,
    )
    uploads = jr.data_dir / "tmp" / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    _sweep(uploads)
    active_imports: dict[str, _ImportProgress] = {}

    @app.exception_handler(AnimaError)
    async def _core_error(_: Request, exc: AnimaError):
        status = {
            NotFound: 404,
            Conflict: 409,
            PermissionDenied: 403,
            PolicyViolation: 422,
            ModelNotConfiguredError: 422,
            BudgetExceededError: 429,
            ModelGatewayError: 502,
            support.UpdateError: 502,
            WeatherError: 502,
        }.get(type(exc), 400)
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
                             "details": jsonable_encoder([{k: e[k] for k in ("loc", "type", "msg") if k in e}
                                                          for e in exc.errors()])}, status_code=422)

    @app.exception_handler(ImportFormatError)
    async def _format_error(_: Request, exc: ImportFormatError):
        return JSONResponse({"error": "ImportFormatError", "message": str(exc)}, status_code=422)

    # ---------- overview

    @app.get("/api/health")
    def health():
        data = {"status": "ok", "version": anima.__version__, "remote_mode": allow_remote}
        if restart_desktop:
            data["generation"] = app.state.access.generation
        return data

    @app.post("/api/access/exchange")
    def exchange_ticket(body: dict):
        ticket = body.get("ticket")
        if not allow_remote and isinstance(ticket, str):
            session = app.state.access.exchange(ticket)
            if session:
                return {"session": session}
        raise HTTPException(401, "打开链接已失效，请从 Anima 托盘图标重新打开。")

    @app.post("/api/access/pair")
    def pair_browser(request: Request):
        key = extract_bearer(request) or request.headers.get(OWNER_HEADER, "")
        if not allow_remote or not app.state.access.is_owner_key(key):
            raise PermissionDenied("请在服务器控制台生成配对码")
        return {"code": app.state.access.issue_code(), "expires_in": PAIRING_SECONDS}

    @app.post("/api/access/login")
    def login_browser(request: Request):
        session = app.state.access.login(request.headers.get(OWNER_HEADER, ""))
        if not session:
            raise HTTPException(401, "配对码已失效或管理令牌不正确。")
        return {"session": session}

    @app.get("/api/access/check")
    def check_session():
        return {"authorized": True}

    @app.post("/api/access/lock")
    def lock_session(request: Request):
        app.state.access.lock(extract_bearer(request) or request.headers.get(OWNER_HEADER, ""))
        return {"locked": True}

    # Only an installed local tray supplies the settings bridge. A session in a
    # remote browser or a trial must never control the owner's Windows startup.
    desktop = None if allow_remote or preview else tray

    @app.get("/api/general")
    def general_settings():
        return {
            "host": host,
            "version": anima.__version__,
            "startup": desktop.read() if desktop else "unsupported",
            "connections": preferences.connections(jr),
        }

    @app.patch("/api/general/startup")
    def set_startup(body: preferences.StartupChange):
        if not desktop:
            raise PermissionDenied("只有 Windows 常用版能管理本机登录启动。")
        return {"startup": desktop.change(body)}

    @app.get("/api/updates")
    def update_state():
        return updates.state()

    @app.patch("/api/updates")
    def watch_updates(body: WatchUpdates):
        return updates.watch(body.watch)

    @app.post("/api/updates/check")
    async def check_updates():
        return await asyncio.to_thread(updates.check)

    @app.get("/api/support/report")
    def problem_report():
        return {"text": support.report(jr, host=host, trouble=trouble, links=preferences.connections(jr))}

    @app.get("/api/overview")
    def overview():
        dream_status = jr.dreaming.status()
        configured = dream_status["configured"]
        st = jr.stats()
        return {
            "stats": st,
            "owner_id": jr.owner_id,
            "global_namespace_id": jr.global_namespace_id,
            "data_dir": str(jr.data_dir),
            "remote_mode": allow_remote,
            "preview_mode": preview,
            "capabilities": {
                "import": {"available": True, "formats": list(FORMATS)},
                "extraction": {"available": True, "configured": configured},
                "dreaming": {"available": True, "configured": configured},
                "mcp": {"available": True, "endpoint": "/mcp"},
                "knowledge": {"available": True, "documents": st["documents"], "collections": st["collections"]},
                "backup": {"available": True, "formats": ["full_backup", "soul_anima"]},
                "modules": {"available": True, "presets": list(SOUL_PRESETS.keys())},
            },
            "dreaming": dream_status,
            "vectors": jr.vectors.stats(),
            "recent_imports": jr.events.list_batches()[:5],
        }

    # ---------- namespaces & grants

    @app.get("/api/namespaces")
    def namespaces():
        rows = jr.db.query(
            "SELECT n.id, n.kind, n.title, n.owner_principal_id, p.display_name AS owner_name,"
            " p.kind AS owner_kind,"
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
        if body.preset:
            jr.souls.update_modules(cid, preset=body.preset)
        return jr.characters.get(cid)

    @app.post("/api/characters/card/preview")
    async def preview_card(body: CardRead):
        data, _ = _read_upload(body.upload_id)
        try:
            return await asyncio.to_thread(card_import.preview, data)
        except PolicyViolation:
            if body.unsure:
                return None
            raise

    @app.post("/api/characters/card", status_code=201)
    async def import_card(body: CardImport):
        data, _ = _read_upload(body.upload_id)
        made = await asyncio.to_thread(card_import.bring_in, jr, data, name=body.name, lore=body.lore)
        _discard_upload(body.upload_id)
        return made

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

    def _astrbot_plugin() -> tuple[str, bytes]:
        try:
            return astrbot_package.artifact()
        except (ValueError, OSError) as exc:
            raise NotFound("当前安装缺少 AstrBot 插件，请从同版本发行页下载。") from exc

    # ---------- DeepSeek Harness. Pairing is separate from ordinary app and AstrBot tokens.
    harness = dsh.DshLinks(jr)

    @app.get("/api/dsh/package")
    def dsh_package_info():
        try:
            return dsh_package.metadata(local=not allow_remote)
        except (ValueError, OSError, KeyError) as exc:
            raise NotFound("当前安装缺少 DSH 插件，请从同版本发行包中获取。") from exc

    @app.get("/api/dsh/package/download")
    def dsh_package_download():
        try:
            data, _ = dsh_package.artifact()
        except (ValueError, OSError, KeyError) as exc:
            raise NotFound("当前安装缺少 DSH 插件，请从同版本发行包中获取。") from exc
        return Response(data, media_type="application/gzip", headers={
            "Content-Disposition": f'attachment; filename="{dsh_package.FILENAME}"',
        })

    @app.get("/api/astrbot/package")
    def astrbot_package_info():
        name, data = _astrbot_plugin()
        return {"filename": name, "version": name.rsplit("-v", 1)[1].removesuffix(".zip"),
                "sha256": hashlib.sha256(data).hexdigest()}

    @app.get("/api/astrbot/package/download")
    def astrbot_package_download():
        name, data = _astrbot_plugin()
        return Response(data, media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @app.get("/api/nearby")
    def nearby_state():
        return door.state()

    @app.put("/api/nearby")
    async def change_nearby(body: nearby.DoorChange):
        await (door.open() if body.open else door.close())
        return door.state()

    @app.get("/api/dsh/links")
    def dsh_links():
        return harness.list_active()

    @app.post("/api/dsh/links", status_code=201)
    def grant_dsh(body: dsh.Grant):
        if preview:
            raise PermissionDenied("独立试用不会连接 DeepSeek Harness")
        return harness.create(body)

    @app.post("/api/access/dsh")
    def pair_dsh(request: Request, body: dsh.Workspace):
        token = None if preview else harness.exchange(request.headers.get("X-Anima-Pairing", ""), body)
        if not token:
            raise HTTPException(401, "配对已失效，请在 Anima 重新生成连接码。")
        return {"token": token}

    @app.post("/api/v1/dsh/status")
    def dsh_status(request: Request, body: dsh.Workspace):
        return harness.status(request.state.token_principal["id"], body)

    @app.post("/api/v1/dsh/recall")
    def dsh_recall(request: Request, body: dsh.Query):
        return harness.recall(request.state.token_principal["id"], body)

    @app.post("/api/v1/dsh/capture", status_code=201)
    def dsh_capture(request: Request, body: dsh.Turn):
        return harness.capture(request.state.token_principal["id"], body)

    @app.post("/api/v1/dsh/project")
    def dsh_project(request: Request, body: dsh.Workspace):
        return harness.project(request.state.token_principal["id"], body)

    @app.post("/api/v1/dsh/progress")
    def dsh_progress(request: Request, body: dsh.Progress):
        return harness.progress(request.state.token_principal["id"], body)

    @app.post("/api/v1/dsh/disconnect")
    def disconnect_dsh(request: Request, body: dsh.Workspace):
        return harness.disconnect(request.state.token_principal["id"], body)

    # ---------- Private AstrBot connections. Never accept a manager or general MCP token.
    bridge = astrbot.AstrBotLinks(jr)

    @app.get("/api/astrbot/links")
    def astrbot_links():
        return bridge.list_active()

    @app.post("/api/astrbot/links", status_code=201)
    def grant_astrbot(body: astrbot.Grant, pair: bool = False):
        if preview:
            raise PermissionDenied("独立试用不会连接机器人")
        return bridge.create(body, pair=pair)

    @app.post("/api/access/astrbot")
    def pair_astrbot(request: Request):
        token = None if preview else bridge.exchange(request.headers.get("X-Anima-Pairing", ""))
        if not token:
            raise HTTPException(401, "配对已失效，请在 Anima 中重新生成连接。")
        return {"token": token}

    def bridge_auth(request: Request) -> tuple[str, str]:
        return request.state.token_principal["id"], extract_bearer(request) or ""

    @app.get("/api/v1/astrbot/status")
    def astrbot_status(request: Request):
        return bridge.status(*bridge_auth(request))

    @app.get("/api/connections")
    def all_connections():
        return connections.overview(jr, bridge, harness, local=not (allow_remote or preview))

    @app.get("/api/board")
    def status_board():
        return connections.board(jr, bridge, harness, local=not (allow_remote or preview))

    @app.patch("/api/astrbot/links/{token_id}")
    def change_astrbot(token_id: str, body: LinkChange):
        if preview:
            raise PermissionDenied("独立试用不会连接机器人")
        with jr.db.tx():
            if body.deliver is not None:
                bridge.set_deliver(token_id, body.deliver)
            if body.room is not None:
                bridge.set_room(token_id, body.room)
            if body.handoff is not None:
                jr.continuity.configure(token_id, body.handoff, body.expected_handoff_revision)
            return bridge.list_active()

    @app.get("/api/souls/{sid}/continuity")
    def continuity_list(sid: str):
        return [] if preview else jr.continuity.items(sid)

    @app.get("/api/souls/{sid}/continuity/{item_id}")
    def continuity_detail(sid: str, item_id: str, answer_id: str | None = None):
        if preview:
            raise NotFound("这条续聊线索已失效。")
        return jr.continuity.items(sid, item_id, answer_id=answer_id)

    @app.delete("/api/souls/{sid}/continuity/{item_id}", status_code=204)
    def continuity_clear(sid: str, item_id: str):
        if not preview:
            jr.continuity.clear(sid, item_id)
        return Response(status_code=204)

    @app.post("/api/v1/astrbot/room")
    def astrbot_room(request: Request, body: room.Step):
        return bridge.room(*bridge_auth(request), body, worker.wake if worker else None)

    @app.post("/api/v1/astrbot/home")
    def astrbot_home(request: Request, body: astrbot.Outbox):
        return bridge.owner_home(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/outbox")
    def astrbot_outbox(request: Request, body: astrbot.Outbox):
        return bridge.outbox(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/arrived")
    def astrbot_arrived(request: Request, body: astrbot.Arrival):
        return bridge.arrived(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/recall")
    def astrbot_recall(request: Request, body: astrbot.Inquiry):
        return bridge.recall(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/sticker")
    def astrbot_sticker(request: Request, body: astrbot.CompletedTurn):
        return bridge.sticker(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/sticker/lost")
    def astrbot_sticker_lost(request: Request, body: astrbot.LostSticker):
        return bridge.sticker_lost(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/voice")
    def astrbot_voice(request: Request, body: astrbot.CompletedTurn):
        return bridge.voice(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/voice/lost")
    def astrbot_voice_lost(request: Request, body: astrbot.LostVoice):
        return bridge.voice_lost(*bridge_auth(request), body)

    @app.post("/api/v1/astrbot/capture", status_code=201)
    def astrbot_capture(request: Request, body: astrbot.CompletedTurn):
        result = bridge.capture(*bridge_auth(request), body)
        if worker and result["inserted"]:
            worker.wake()
        return result

    # ---------- agents, plugins & revocable tokens

    @app.get("/api/agents")
    def list_agents(archived: bool = False):
        if archived:
            return [a for a in jr.agents.list(include_archived=True) if a["archived"]]
        agents = jr.agents.list()
        for a in agents:
            a["digest"] = jr.digests.refresh("agent", a["id"], use_llm=False)
        return agents

    @app.post("/api/agents", status_code=201)
    def create_agent(body: AgentCreate):
        ag = jr.agents.create(
            body.name,
            slug=body.slug,
            platform=body.platform,
            category=body.category,
            description=body.description,
            share_global=body.share_global,
        )
        ag["digest"] = jr.digests.refresh("agent", ag["id"], use_llm=False)
        return ag

    @app.get("/api/agents/{aid}")
    def get_agent(aid: str):
        ag = jr.agents.get(aid)
        ag["digest"] = jr.digests.refresh("agent", aid, use_llm=False)
        return ag

    @app.patch("/api/agents/{aid}")
    def update_agent(aid: str, body: AgentUpdate):
        ag = jr.agents.update(
            aid,
            name=body.name,
            description=body.description,
            platform=body.platform,
            category=body.category,
            share_global=body.share_global,
            can_write_global=body.can_write_global,
        )
        ag["digest"] = jr.digests.refresh("agent", aid, use_llm=False)
        return ag

    @app.delete("/api/agents/{aid}")
    def archive_agent(aid: str):
        jr.agents.archive(aid)
        return {"archived": aid}

    @app.post("/api/agents/{aid}/reactivate")
    def reactivate_agent(aid: str):
        return jr.agents.reactivate(aid)

    @app.post("/api/agents/{aid}/tokens", status_code=201)
    def issue_agent_token(aid: str, body: TokenIssueRequest):
        return jr.agents.issue_token(aid, label=body.label)

    @app.get("/api/tokens")
    def list_tokens(principal_id: str | None = None):
        return jr.agents.list_tokens(principal_id=principal_id)

    @app.delete("/api/tokens/{tid}")
    def revoke_token(tid: str):
        jr.agents.revoke_token(tid)
        return {"revoked": tid}

    # ---------- vessels (local discovery, one-click infusion & Soul Capsule)

    @app.get("/api/first-run/progress")
    def setup_progress():
        status = jr.dreaming.status()
        totals = jr.db.query_one(
            "SELECT COUNT(*), SUM(CASE WHEN e.rowid>COALESCE(w.last_rowid,0) THEN 1 ELSE 0 END)"
            " FROM raw_events e JOIN sessions s ON s.id=e.session_id"
            " LEFT JOIN watermarks w ON w.job_kind='extract' AND w.scope_id=s.id WHERE s.separate_senders=0"
        )
        counts = jr.db.query_one(
            "SELECT COUNT(*), SUM(kind='preference'), SUM(namespace_id=?) FROM memories WHERE deleted_at IS NULL",
            (jr.global_namespace_id,),
        )
        latest = jr.db.query_one("SELECT state FROM jobs WHERE kind='extract' ORDER BY rowid DESC LIMIT 1")
        return {
            "total": totals[0], "remaining": totals[1] or 0, "memories": counts[0],
            "preferences": counts[1] or 0, "shared": counts[2] or 0, "pending": status["pending_candidates"],
            "configured": status["configured"], "running": status["running"], "paused": status["policy"]["paused"],
            "queued": status["active_jobs"], "automatic": status["policy"]["auto_extract"],
            "failed": bool(latest and latest[0] == "failed"), "clients": connection_receipts(),
        }

    @app.get("/api/vessels/detect")
    def detect_vessels():
        return [] if allow_remote or preview else jr.vessels.detect()

    @app.post("/api/vessels/{vid}/infuse")
    def infuse_vessel(vid: str, body: VesselInfuseRequest, request: Request):
        if preview:
            raise PermissionDenied("独立试用不会更改日常应用配置，请在普通安装中管理连接。")
        if allow_remote or (not body.token and body.server_url.rstrip("/") != str(request.base_url).rstrip("/")):
            raise PolicyViolation("自动连接只能从当前本机 Anima 发起。远程客户端请使用手动连接。")
        done = jr.vessels.infuse(
            vid,
            server_url=body.server_url,
            token=body.token,
            config_path_override=body.config_path,
            share_global=body.share_global,
            soul_id=body.soul_id,
            guide=body.guide,
        )
        done["brought"] = connections.bring_along(jr, vid, body.soul_id) if body.soul_id and body.bring else 0
        return done

    @app.post("/api/vessels/{vid}/guide")
    def refresh_vessel_guide(vid: str):
        if preview:
            raise PermissionDenied("独立试用不会更改日常应用配置，请在普通安装中管理连接。")
        if allow_remote:
            raise PolicyViolation("请在客户端本机更新使用说明。")
        return jr.vessels.refresh_guide(vid)

    @app.post("/api/vessels/{vid}/uninfuse")
    def uninfuse_vessel(vid: str, body: VesselInfuseRequest):
        if preview:
            raise PermissionDenied("独立试用不会更改日常应用配置，请在普通安装中管理连接。")
        if allow_remote:
            raise PolicyViolation("请在客户端本机解除自动连接。")
        return jr.vessels.uninfuse(vid, config_path_override=body.config_path)

    @app.get("/api/vessels/capsule")
    def vessel_capsule(principal_id: str | None = None, limit: int = Query(12, ge=1, le=40)):
        return jr.vessels.generate_capsule(principal_id=principal_id, limit=limit)

    # ---------- digests (Auto-Digest summaries per subject)

    @app.get("/api/digests")
    def get_digests():
        out: dict[str, Any] = {
            "snapshot": jr.digests.refresh("global", "snapshot", use_llm=False),
            "global": jr.digests.refresh("global", "global", use_llm=False),
        }
        for c in jr.characters.list():
            out[c["id"]] = jr.digests.refresh("character", c["id"], use_llm=False)
        for a in jr.agents.list():
            out[a["id"]] = jr.digests.refresh("agent", a["id"], use_llm=False)
        return out

    @app.post("/api/digests/refresh")
    async def refresh_digest(body: DigestRefreshRequest):
        return await asyncio.to_thread(
            jr.digests.refresh, body.scope_kind, body.scope_id, use_llm=body.use_llm, force=body.force
        )

    # ---------- memories

    edits = MemoryEdits(jr.memories, jr.gateway)

    @app.get("/api/memories")
    def list_memories(
        namespace_id: str | None = None,
        q: str | None = None,
        platform: str | None = None,
        limit: int = Query(100, ge=1, le=500),
        offset: int = Query(0, ge=0),
    ):
        if q and q.strip():
            ns = [namespace_id] if namespace_id else None
            hits = jr.memories.search(jr.owner_id, q, limit=limit, namespaces=ns, include_expired=True)
            if platform:
                hits = [h for h in hits if (h.get("source_platform") or "manual") == platform]
            return hits
        where = ["m.deleted_at IS NULL"]
        params: list[Any] = []
        if namespace_id:
            where.append("m.namespace_id=?")
            params.append(namespace_id)
        if platform:
            if platform == "manual":
                where.append("(m.source_platform='' OR m.source_platform='manual')")
            else:
                where.append("m.source_platform=?")
                params.append(platform)
        rows = jr.db.query(
            "SELECT m.*, n.title AS namespace_title, n.kind AS namespace_kind,"
            " n.owner_principal_id AS namespace_owner_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM memories m JOIN namespaces n ON n.id=m.namespace_id"
            " LEFT JOIN principals p ON p.id=n.owner_principal_id"
            f" WHERE {' AND '.join(where)} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        )
        return [{**r, "level": tier_of(r)} for r in map(dict, rows)]

    @app.post("/api/memories", status_code=201)
    def create_memory(body: MemoryCreate):
        data = body.model_dump()
        ns, content, reason = data.pop("namespace_id"), data.pop("content"), data.pop("reason")
        src_plat = normalize_platform(data.pop("source_platform") or "manual")
        mid = jr.memories.add(jr.owner_id, ns, content, sources=[("manual", jr.owner_id)],
                              reason=reason or "用户手动添加", source_platform=src_plat, **data)
        jr.digests.refresh_for_namespace(ns, use_llm=False)
        return jr.memories.get(jr.owner_id, mid)

    @app.get("/api/memories/state")
    def memory_state():
        return memory_feed.state(jr.db)

    @app.get("/api/memories/feed")
    def memory_page(request: Request, after: int = Query(0, ge=0), until: int | None = Query(None, ge=0),
                    limit: int = Query(1000, ge=1, le=2000)):
        data = memory_feed.page(jr.db, after=after, until=until, limit=limit)
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        headers = {"Vary": "Accept-Encoding"}
        if len(payload) > 16384 and "gzip" in request.headers.get("accept-encoding", "").lower().replace(" ", "").split(","):
            payload = gzip.compress(payload, compresslevel=1)
            headers["Content-Encoding"] = "gzip"
        return Response(payload, media_type="application/json", headers=headers)

    @app.get("/api/memories/trash")
    def memory_trash(limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0),
                     q: str = Query("", max_length=256)):
        return [dict(r) for r in jr.db.query(
            "SELECT m.*, n.title AS namespace_title, n.kind AS namespace_kind FROM memories m"
            " JOIN namespaces n ON n.id=m.namespace_id WHERE m.deleted_at IS NOT NULL"
            " AND instr(lower(m.content), lower(?))>0 ORDER BY m.deleted_at DESC, m.id DESC LIMIT ? OFFSET ?",
            (q.strip(), limit, offset))]

    @app.post("/api/memories/batch")
    def batch_memory(body: Batch):
        return MemoryActions(jr.memories).apply(body)

    def settled(result: dict[str, Any]) -> dict[str, Any]:
        for ns in result.pop("spaces"):
            jr.digests.refresh_for_namespace(ns, use_llm=False)
        return result

    @app.post("/api/memories/edits")
    def edit_memories(body: Edits):
        return settled(edits.apply(body))

    @app.post("/api/memories/move")
    def move_memories(body: Move):
        return settled(edits.move(body))

    @app.post("/api/memories/{mid}/split")
    def split_memory(mid: str, body: Split):
        return settled(edits.split(mid, body))

    @app.post("/api/memories/{mid}/suggest")
    async def suggest_memory(mid: str, body: Ask):
        """New wordings from the model that sorts memories. Nothing is saved here."""
        return await asyncio.to_thread(edits.suggest, mid, body)

    @app.get("/api/memories/{mid}")
    def get_memory(mid: str):
        mem = jr.memories.get(jr.owner_id, mid)
        history = jr.memories.history(jr.owner_id, mid)
        for h in history:
            h["snapshot"] = json.loads(h.pop("snapshot_json"))
        readers = [g for g in jr.permissions.active_grants(namespace_id=mem["namespace_id"]) if g["can_read"]]
        ns = jr.db.query_one(
            "SELECT n.title, n.kind, n.owner_principal_id, p.kind AS owner_kind, p.display_name AS owner_name"
            " FROM namespaces n LEFT JOIN principals p ON p.id=n.owner_principal_id WHERE n.id=?",
            (mem["namespace_id"],),
        )
        event_ids = [s["source_id"] for s in mem.get("sources", []) if s["source_kind"] == "event"]
        source_events = []
        if event_ids:
            marks = ",".join("?" * len(event_ids))
            source_events = [dict(r) for r in jr.db.query(
                f"SELECT id, session_id, role, content, occurred_at FROM raw_events WHERE id IN ({marks})"
                " ORDER BY occurred_at, seq, rowid",
                event_ids,
            )]
        egress = jr.gateway.egress_for_item(mid, event_ids)
        return {
            **mem,
            "namespace_title": ns["title"],
            "namespace_kind": ns["kind"],
            "namespace_owner_id": ns["owner_principal_id"],
            "owner_kind": ns["owner_kind"],
            "owner_name": ns["owner_name"],
            "history": history,
            "readers": readers,
            "recent_access": [dict(r) for r in jr.db.query(
                "SELECT p.display_name AS name, l.at, l.action FROM access_log l"
                " JOIN principals p ON p.id=l.principal_id WHERE l.target_kind='memory'"
                " AND l.target_id=? AND l.principal_id<>? ORDER BY l.at DESC LIMIT 10", (mid, jr.owner_id))],
            "can_unmerge": bool(jr.db.query_one(
                "SELECT 1 FROM memory_merges mm WHERE memory_id=? AND revision=? AND NOT EXISTS"
                " (SELECT 1 FROM json_each(mm.members_json) j LEFT JOIN memories m"
                " ON m.id=json_extract(j.value,'$.id') WHERE m.deleted_at IS NULL"
                " OR m.revision<>json_extract(j.value,'$.revision'))", (mid, mem["revision"]))),
            "source_events": source_events,
            "egress": egress,
        }

    @app.patch("/api/memories/{mid}")
    def update_memory(mid: str, body: MemoryUpdate):
        with jr.db.tx():
            prior = jr.memories.get(jr.owner_id, mid)
            jr.memories.update(jr.owner_id, mid, body.changes, reason=body.reason or "用户编辑",
                               revision=body.revision)
            # Return exactly the revision this edit produced, even if a second tab is waiting to save.
            detail = get_memory(mid)
        if "content" in body.changes:
            detail["affected_reminders"] = corrections.related_reminders(jr, prior["namespace_id"], prior["content"])
        jr.digests.refresh_for_namespace(detail["namespace_id"], use_llm=False)
        return detail

    @app.post("/api/memories/{mid}/transfer")
    def transfer_memory(mid: str, body: Transfer):
        with jr.db.tx() as c:
            previous = jr.memories.get(jr.owner_id, mid)
            source, dest = previous["namespace_id"], body.namespace_id
            if previous["revision"] != body.revision:
                raise Conflict("内容已更新，请刷新后重试")
            if previous["locked"] or previous["temporal"] == "expired" or previous["realm"] != "reality":
                raise PolicyViolation("只能转移有效、未锁定的现实记忆")
            rows = c.execute(
                "SELECT kind,owner_principal_id AS owner FROM namespaces WHERE id IN (?,?)", (source, dest),
            ).fetchall()
            allowed = {"project" if n["kind"] == "project" and n["owner"] == jr.owner_id else
                       "personal" if n["kind"] in ("character", "project") else "" for n in rows}
            if "project" not in allowed or "" in allowed or len(rows) != 2:
                raise PolicyViolation("请选择专属空间与项目，或两个不同的项目")
            # Transfer the current text alone, keeping private history, source links and author IDs in place.
            new = jr.memories.add(
                jr.owner_id, dest, previous["content"], kind=previous["kind"], temporal=previous["temporal"],
                epistemic=previous["epistemic"], importance=previous["importance"], occurred_at=previous["occurred_at"],
                valid_from=previous["valid_from"], valid_to=previous["valid_to"], reason="本人转入当前内容",
            )
            jr.memories.update(jr.owner_id, mid, {"temporal": "expired", "pinned": False},
                               revision=body.revision, reason="已转移，原版本仅保留在历史中")
            for ns in (source, dest):
                jr.digests.refresh_for_namespace(ns, use_llm=False)
            return get_memory(new)

    @app.put("/api/memories/{mid}/lock")
    def lock_memory(mid: str, body: LockFlag):
        jr.memories.set_locked(jr.owner_id, mid, body.locked, revision=body.revision)
        return get_memory(mid)

    @app.delete("/api/memories/{mid}")
    def delete_memory(mid: str):
        ns = jr.memories.get(jr.owner_id, mid)["namespace_id"]
        jr.memories.delete(jr.owner_id, mid)
        jr.digests.refresh_for_namespace(ns, use_llm=False)
        return {"deleted": mid}

    @app.post("/api/memories/{mid}/wake")
    def wake_memory(mid: str):
        res = jr.souls.rehearse_memory(mid, boost=0.35)
        return {**res, "memory": get_memory(mid)}

    # ---------- independent Souls (affect, channels, forgetting & eco/deep settings)

    @app.get("/api/souls")
    def list_souls():
        waiting = jr.life.care.everyone_waiting()
        return [{**s, "waiting": s["id"] in waiting} for s in jr.souls.list_souls()]

    @app.get("/api/souls/{sid}")
    def get_soul(sid: str):
        return jr.souls.get_soul(sid, include_history=True)

    @app.patch("/api/souls/{sid}")
    def patch_soul(sid: str, body: SoulSettingsPatch):
        return jr.souls.update_soul_settings(
            sid,
            default_mode=body.default_mode,
            affect_enabled=body.affect_enabled,
            share_global=body.share_global,
            appearance=body.appearance.model_dump(exclude_unset=True) if body.appearance else None,
        )

    @app.get("/api/souls/{sid}/portrait")
    def soul_portrait(sid: str):
        data, mime = jr.portraits.read(sid)
        return Response(data, media_type=mime)

    @app.put("/api/souls/{sid}/portrait")
    def hang_portrait(sid: str, body: PortraitUpload):
        data, _ = _read_upload(body.upload_id)
        try:
            return jr.portraits.hang(sid, data)
        finally:
            for p in (uploads / body.upload_id, uploads / f"{body.upload_id}.name"):
                p.unlink(missing_ok=True)

    @app.delete("/api/souls/{sid}/portrait")
    def take_down_portrait(sid: str):
        return jr.portraits.take_down(sid)

    # ---------- shared time: the line, days to remember and the places a companion is met.
    # ``tz`` is the reader's distance from UTC in minutes, so "today" is their today.

    @app.get("/api/souls/{sid}/home")
    def soul_home(sid: str, tz: int = Query(0, ge=-840, le=840)):
        jr.reminders.here(tz)
        return {"met_at": jr.chronicle.met_at(sid), "dates": jr.dates.all(sid, local_today(tz)),
                "places": jr.chronicle.places(sid), "steps": connections.first_steps(jr, sid), **jr.life.home(sid, tz)}

    @app.get("/api/souls/{sid}/timeline")
    def soul_timeline(sid: str, view: View = "all", before: str = Query("", max_length=160),
                      limit: int = Query(12, ge=1, le=60), tz: int = Query(0, ge=-840, le=840)):
        return jr.chronicle.page(sid, view=view, before=before, limit=limit, tz=tz)

    @app.get("/api/souls/{sid}/dates")
    def soul_dates(sid: str, tz: int = Query(0, ge=-840, le=840)):
        return jr.dates.all(sid, local_today(tz))

    @app.get("/api/souls/{sid}/dates/suggestions")
    def suggest_dates(sid: str, tz: int = Query(0, ge=-840, le=840)):
        met = datetime.fromisoformat(jr.chronicle.met_at(sid)) + timedelta(minutes=tz)
        return jr.dates.suggestions(sid, local_today(tz), met.date())

    @app.post("/api/souls/{sid}/dates", status_code=201)
    def add_date(sid: str, body: DateIn, tz: int = Query(0, ge=-840, le=840)):
        did = jr.dates.add(sid, body)
        return next(d for d in jr.dates.all(sid, local_today(tz)) if d["id"] == did)

    @app.put("/api/souls/{sid}/dates/{did}")
    def change_date(sid: str, did: str, body: DateIn, tz: int = Query(0, ge=-840, le=840)):
        jr.dates.change(sid, did, body)
        return next(d for d in jr.dates.all(sid, local_today(tz)) if d["id"] == did)

    @app.delete("/api/souls/{sid}/dates/{did}")
    def remove_date(sid: str, did: str):
        jr.dates.remove(sid, did)
        return {"deleted": did}

    # ---------- a companion's own life: an imagined day, a diary, and a first word now and then

    @app.get("/api/souls/{sid}/life")
    def soul_life(sid: str):
        return jr.life.read(sid)

    @app.put("/api/souls/{sid}/life")
    def configure_life(sid: str, body: LifeIn, tz: int = Query(0, ge=-840, le=840)):
        result = jr.life.configure(sid, body, tz)
        if worker and (body.day or body.journal or body.care):
            worker.wake()
        return result

    # ---------- the day outside: the owner's city, where a companion lives, and the weather there

    @app.get("/api/souls/{sid}/outside")
    def soul_outside(sid: str, tz: int = Query(0, ge=-840, le=840)):
        return jr.outside.read(sid, jr.life.here(sid, tz))

    @app.put("/api/souls/{sid}/outside")
    async def save_soul_outside(sid: str, body: OutsideIn, tz: int = Query(0, ge=-840, le=840)):
        jr.outside.set_own(sid, body)
        await asyncio.to_thread(jr.outside.tick)  # So that the page can show at once that it works.
        return jr.outside.read(sid, jr.life.here(sid, tz))

    @app.put("/api/outside")
    async def save_city(body: YoursIn):
        jr.outside.set_yours(body)
        await asyncio.to_thread(jr.outside.tick)
        return {"yours": jr.outside.yours()}

    @app.post("/api/outside/search")
    async def find_city(body: CityIn):
        return await asyncio.to_thread(jr.outside.search, body.q)

    # ---------- how a companion talks, and what one model needs to be told

    # ---------- the other people a companion knows

    @app.get("/api/souls/{sid}/circle")
    def soul_circle(sid: str):
        jr.souls.get_soul(sid, include_history=False)
        return jr.circle.people(sid)

    @app.get("/api/souls/{sid}/circle/{pid}")
    def circle_person(sid: str, pid: str):
        return jr.circle.read(sid, pid)

    @app.put("/api/souls/{sid}/circle/{pid}")
    def save_circle_person(sid: str, pid: str, body: TieIn):
        return jr.circle.save(sid, pid, body)

    @app.post("/api/souls/{sid}/circle/{pid}/listen")
    async def listen_to_person(sid: str, pid: str, body: ListenIn):
        return await asyncio.to_thread(jr.circle.listen, sid, pid, body.model)

    @app.post("/api/souls/{sid}/circle/{pid}/notes", status_code=201)
    def add_person_note(sid: str, pid: str, body: PersonNoteIn):
        return jr.circle.add(sid, pid, body.text)

    @app.patch("/api/souls/{sid}/circle/{pid}/notes/{nid}")
    def edit_person_note(sid: str, pid: str, nid: str, body: PersonNoteIn):
        return jr.circle.edit(sid, pid, nid, body.text)

    @app.delete("/api/souls/{sid}/circle/{pid}/notes/{nid}")
    def forget_person_note(sid: str, pid: str, nid: str):
        return jr.circle.forget(sid, pid, nid)

    @app.delete("/api/souls/{sid}/circle/{pid}/notes")
    def forget_person(sid: str, pid: str):
        return jr.circle.forget(sid, pid)

    @app.get("/api/souls/{sid}/manner")
    def soul_manner(sid: str):
        return jr.manner.read(sid)

    @app.put("/api/souls/{sid}/manner")
    def save_soul_manner(sid: str, body: MannerIn):
        return jr.manner.save(sid, body)

    @app.get("/api/souls/{sid}/manner/habits")
    def soul_speaking_habits(sid: str):
        """What the companion really says often, counted on this computer."""
        return jr.manner.habits(sid)

    @app.post("/api/souls/{sid}/manner/text")
    def soul_manner_text(sid: str, body: MannerTrial):
        """Exactly what the model would read. Put together here, nothing is sent."""
        return jr.what_is_sent(sid, body.message, audience=body.audience, manner=body.manner,
                               address=body.address, tz=body.tz)

    @app.post("/api/souls/{sid}/manner/try")
    async def try_soul_manner(sid: str, body: MannerTrial):
        """One answer with settings that may not be saved yet. Neither line is kept."""
        turn = await asyncio.to_thread(
            jr.simulate_soul_turn, sid, body.message, audience=body.audience, use_llm=True, tz=body.tz,
                                       manner=body.manner, address=body.address)
        said = turn["generated_by"] == "llm"
        return {"reply": turn["reply"] if said else None, "spoken": turn["spoken"],
                "note": "" if said else next(iter(turn["meta"].get("notes", [])[-1:]), "模型没有回话")}

    # ---------- the companion's voice and the owner's. No sound is kept on this side.

    @app.get("/api/souls/{sid}/speech")
    def soul_speech(sid: str):
        return jr.speech.read(sid)

    @app.put("/api/souls/{sid}/speech")
    def save_soul_speech(sid: str, body: SpeechSave):
        return jr.speech.save(sid, body)

    @app.post("/api/souls/{sid}/speech/say")
    async def say_aloud(sid: str, body: SayIn):
        data, mime = await asyncio.to_thread(jr.speech.say, sid, body)
        return Response(data, media_type=mime)

    # Speaking in QQ instead of typing there.

    @app.get("/api/souls/{sid}/aloud")
    def soul_aloud(sid: str):
        return jr.aloud.read(sid)

    @app.put("/api/souls/{sid}/aloud")
    def save_soul_aloud(sid: str, body: AloudIn):
        return jr.aloud.save(sid, body)

    @app.post("/api/souls/{sid}/aloud/sample")
    async def sample_aloud(sid: str):
        return Response(await asyncio.to_thread(jr.aloud.sample, sid), media_type="audio/wav")

    @app.post("/api/speech/hear")
    async def hear_owner(request: Request, target: str = Query(..., max_length=16)):
        data = await _whole(request, 4_000_000, "这段话太长了，请分开说")
        return {"text": await asyncio.to_thread(jr.speech.hear, data, target)}

    # ---------- pictures in the chat

    @app.get("/api/souls/{sid}/drawing")
    def soul_drawing(sid: str):
        return jr.pictures.settings(sid)

    @app.put("/api/souls/{sid}/drawing")
    def save_soul_drawing(sid: str, body: DrawingSave):
        return jr.pictures.save(sid, body)

    @app.post("/api/souls/{sid}/pictures", status_code=201)
    async def put_picture(sid: str, request: Request):
        """Kept on this computer only. A model looks at it when the words it belongs to are sent."""
        return await asyncio.to_thread(jr.pictures.put, sid, await _whole(request, 4_000_000, "图片太大了，请换一张小一点的"))

    @app.post("/api/souls/{sid}/pictures/draw")
    async def draw_picture(sid: str, body: DrawIn):
        return await asyncio.to_thread(jr.pictures.draw, sid, body)

    @app.get("/api/souls/{sid}/pictures/album")
    def album_page(sid: str, month: str = Query("", max_length=7), tz: int = Query(0, ge=-840, le=840),
                   before: int = Query(0, ge=0, lt=2**53), limit: int = Query(24, ge=1, le=60)):
        return photos(jr, sid, month=month, tz=tz, before=before, limit=limit)

    @app.get("/api/souls/{sid}/pictures/{pid}")
    def read_picture(sid: str, pid: str, album: bool = False):
        if album:
            with jr.db.tx():
                require_photo(jr, sid, pid)
                data, mime = jr.pictures.read(sid, pid)
        else:
            data, mime = jr.pictures.read(sid, pid)
        return Response(data, media_type=mime, headers={"Cache-Control": "no-store"})

    @app.delete("/api/souls/{sid}/pictures/{pid}")
    def remove_picture(sid: str, pid: str):
        jr.pictures.remove(sid, pid)
        return {"removed": pid}

    # ---------- reminders

    if desktop:
        jr.reminders.pop = desktop.note

    @app.get("/api/reminders/now")
    def reminders_now():
        """What is due on this screen. ``tray`` says that the desktop program already showed a note."""
        return {**jr.reminders.now(), "tray": bool(desktop)}

    @app.post("/api/reminders/calls/{call}")
    def answer_reminder(call: str, body: CallAnswer):
        jr.reminders.answer(call, body)
        return jr.reminders.now()

    @app.get("/api/souls/{sid}/reminders")
    def soul_reminders(sid: str, tz: int | None = Query(None, ge=-840, le=840)):
        return jr.reminders.shelf(sid, tz)

    @app.post("/api/souls/{sid}/reminders", status_code=201)
    def add_reminder(sid: str, body: NewReminder, tz: int | None = Query(None, ge=-840, le=840)):
        return {"added": jr.reminders.add(sid, body, tz)}

    @app.put("/api/souls/{sid}/reminders")
    def save_reminder_rules(sid: str, body: ReminderRules):
        jr.reminders.configure(sid, body)
        return jr.reminders.shelf(sid)

    @app.patch("/api/souls/{sid}/reminders/{rid}")
    def change_reminder(sid: str, rid: str, body: ReminderEdit, tz: int | None = Query(None, ge=-840, le=840)):
        return jr.reminders.edit(sid, rid, body, tz)

    @app.delete("/api/souls/{sid}/reminders/{rid}")
    def remove_reminder(sid: str, rid: str):
        jr.reminders.remove(sid, rid)
        return {"removed": rid}

    # ---------- stickers

    @app.get("/api/souls/{sid}/stickers")
    def sticker_box(sid: str):
        return jr.stickers.box(sid)

    @app.put("/api/souls/{sid}/stickers")
    def save_sticker_rules(sid: str, body: StickerRules):
        return jr.stickers.configure(sid, body)

    @app.post("/api/souls/{sid}/stickers", status_code=201)
    async def add_sticker(sid: str, request: Request, name: str = Query("", max_length=300)):
        """Kept on this computer. A model looks at it only when the page asks for that."""
        data = await _whole(request, 2_000_000, "这张太大了，表情包请控制在 2 MB 以内")
        return await asyncio.to_thread(jr.stickers.add, sid, data, name)

    @app.post("/api/souls/{sid}/stickers/remove")
    def remove_stickers(sid: str, body: Several):
        return {"removed": jr.stickers.remove(sid, body.ids)}

    @app.post("/api/souls/{sid}/stickers/borrow")
    def borrow_stickers(sid: str, body: Borrow):
        return jr.stickers.borrow(sid, body.soul_id)

    @app.post("/api/souls/{sid}/stickers/pick")
    async def pick_sticker(sid: str, body: Exchange):
        return {"sticker": await asyncio.to_thread(jr.stickers.pick, sid, body)}

    @app.post("/api/souls/{sid}/stickers/try")
    async def try_sticker(sid: str, body: Exchange):
        return await asyncio.to_thread(jr.stickers.attempt, sid, body.said)

    @app.patch("/api/souls/{sid}/stickers/{one}")
    def edit_sticker(sid: str, one: str, body: StickerEdit):
        return jr.stickers.edit(sid, one, body)

    @app.delete("/api/souls/{sid}/stickers/{one}")
    def remove_sticker(sid: str, one: str):
        return {"removed": jr.stickers.remove(sid, [one])}

    @app.post("/api/souls/{sid}/stickers/{one}/look")
    async def look_at_sticker(sid: str, one: str, body: LookAt):
        return await asyncio.to_thread(jr.stickers.look, sid, one, body)

    @app.get("/api/souls/{sid}/stickers/{one}/picture")
    def sticker_picture(sid: str, one: str):
        data, mime = jr.stickers.picture(sid, one)
        return Response(data, media_type=mime, headers={"Cache-Control": "no-store"})

    @app.get("/api/manner/models")
    def model_notes():
        return jr.manner.models()

    @app.put("/api/manner/models")
    def save_model_note(body: NoteIn):
        return jr.manner.set_note(body)

    @app.get("/api/manner/speakers")
    def speakers():
        """Every model and app that speaks for a companion, with what the owner keeps out of its answers."""
        return jr.manner.speakers()

    @app.put("/api/manner/speakers")
    def save_speaker(body: HabitsIn):
        return jr.manner.set_habits(body)

    @app.get("/api/manner/heard")
    def heard_from_model(model: str = Query(min_length=1, max_length=200)):
        return jr.manner.heard_from(model)

    @app.get("/api/souls/{sid}/today")
    def soul_day(sid: str, tz: int = Query(0, ge=-840, le=840)):
        return jr.life.home(sid, tz)["today"]

    @app.post("/api/souls/{sid}/today")
    def rewrite_soul_day(sid: str, tz: int = Query(0, ge=-840, le=840)):
        return jr.life.rewrite_day(sid, tz)

    @app.get("/api/souls/{sid}/journal")
    def soul_journal(sid: str, tz: int = Query(0, ge=-840, le=840)):
        return jr.life.journal.shelf(sid, jr.life.here(sid, tz))

    @app.post("/api/souls/{sid}/journal", status_code=201)
    def write_journal(sid: str, body: WriteIn, tz: int = Query(0, ge=-840, le=840)):
        return jr.life.write_entry(sid, body, tz)

    @app.get("/api/souls/{sid}/journal/{jid}")
    def read_journal(sid: str, jid: str):
        return jr.life.journal.get(sid, jid)

    @app.patch("/api/souls/{sid}/journal/{jid}")
    def edit_journal(sid: str, jid: str, body: EntryPatch):
        return jr.life.journal.edit(sid, jid, body)

    @app.delete("/api/souls/{sid}/journal/{jid}")
    def remove_journal(sid: str, jid: str):
        jr.life.journal.remove(sid, jid)
        return {"deleted": jid}

    @app.post("/api/souls/{sid}/care/{nid}/answer")
    def answer_care(sid: str, nid: str):
        jr.answer_note(sid, nid)
        return {"answered": nid}

    @app.post("/api/souls/{sid}/care/{nid}/dismiss")
    def dismiss_care(sid: str, nid: str, never: bool = False):
        jr.life.dismiss(sid, nid, never=never)
        return {"dismissed": nid}

    @app.patch("/api/souls/{sid}/affect")
    def patch_soul_affect(sid: str, body: SoulAffectPatch):
        return jr.souls.update_affect(
            sid,
            mood=body.mood,
            mood_note=body.mood_note,
            warmth=body.warmth,
            trust=body.trust,
            impression=body.impression,
            locked=body.locked,
            author="user",
            reason=body.reason,
        )

    @app.delete("/api/souls/{sid}/moods/{event}")
    def forget_soul_mood(sid: str, event: str):
        jr.moods.forget(sid, event)
        return {"forgotten": event}

    @app.get("/api/souls/{sid}/bond")
    def soul_bond(sid: str):
        """Where the owner and this companion stand, what brought them closer, and how TA sees the owner."""
        return jr.bond.read(sid)

    @app.patch("/api/souls/{sid}/bond")
    def edit_soul_bond(sid: str, body: BondEdit):
        return jr.bond.edit(sid, body)

    @app.post("/api/souls/{sid}/bond/view")
    def write_soul_view(sid: str):
        return jr.bond.write(sid)

    @app.post("/api/souls/{sid}/affect/{hid}/revert")
    def revert_soul_affect(sid: str, hid: str):
        return jr.souls.revert_affect(sid, hid)

    @app.get("/api/modules/specs")
    def module_specs():
        return {
            "infrastructure": list(INFRASTRUCTURE_GUARANTEES),
            "modules": list(MODULE_SPECS.values()),
            "presets": list(SOUL_PRESETS.values()),
        }

    @app.get("/api/people")
    def people():
        return jr.people.list_people()

    @app.post("/api/people", status_code=201)
    def add_person(body: PersonName):
        return jr.people.save(body.name)

    @app.patch("/api/people/{pid}")
    def rename_person(pid: str, body: PersonName):
        return jr.people.save(body.name, pid)

    @app.post("/api/people/{pid}/accounts", status_code=201)
    def link_account(pid: str, body: AccountLink):
        return jr.people.link(pid, body.platform, body.external_id)

    @app.delete("/api/people/{pid}/accounts/{xid}")
    def unlink_account(pid: str, xid: str):
        jr.people.unlink(pid, xid)
        return {"unlinked": True}

    @app.put("/api/people/{pid}/addresses/{sid}")
    def set_address(pid: str, sid: str, body: AddressNames):
        return jr.people.set_address(pid, sid, body.model_dump())

    @app.get("/api/people/{pid}/relationships/{sid}")
    def get_relationship(pid: str, sid: str):
        return jr.relationships.get(pid, sid)

    @app.get("/api/people/{pid}/relationships/{sid}/stories")
    def list_stories(pid: str, sid: str, topic: str = Query("", max_length=48), offset: int = Query(0, ge=0)):
        return jr.memoirs.read(pid, sid, topic, offset)

    @app.get("/api/people/{pid}/relationships/{sid}/stories/writer")
    def preview_writer(pid: str, sid: str, topic: str = Query(min_length=1, max_length=48),
                       offset: int = Query(0, ge=0), role: WriterRole | None = None):
        return jr.writer.preview(pid, sid, topic, offset, role)

    @app.post("/api/people/{pid}/relationships/{sid}/stories/writer")
    def write_story(pid: str, sid: str, body: WriteChoice):
        return jr.writer.apply(pid, sid, body)

    @app.post("/api/people/{pid}/relationships/{sid}/stories/stop-writing")
    def stop_writer(pid: str, sid: str):
        return jr.writer.stop_all(pid, sid)

    @app.get("/api/people/{pid}/relationships/{sid}/stories/{source}")
    def original_story_source(pid: str, sid: str, source: str):
        return jr.memoirs.original(pid, sid, source)

    @app.patch("/api/people/{pid}/relationships/{sid}/stories")
    def edit_story(pid: str, sid: str, body: StoryEdit):
        return jr.memoirs.edit(pid, sid, body)

    @app.get("/api/people/{pid}/relationships/{sid}/moments")
    def previous_moments(pid: str, sid: str, before: str = Query(min_length=1, max_length=100)):
        return jr.relationships.earlier(pid, sid, before)

    @app.patch("/api/people/{pid}/relationships/{sid}")
    def edit_relationship(pid: str, sid: str, body: Correction):
        return jr.relationships.edit(pid, sid, body)

    @app.post("/api/people/{pid}/relationships/{sid}/preview")
    def preview_relationship(pid: str, sid: str, body: StylePreview):
        return jr.relationships.preview(pid, sid, body)

    # ---------- the owner and several companions at one table
    @app.get("/api/together")
    def tables():
        return jr.together.overview()

    @app.post("/api/together", status_code=201)
    def new_table(body: TableIn):
        return jr.together.save(body)

    @app.get("/api/together/{tid}")
    def table(tid: str, before: int = Query(0, ge=0, le=2**53 - 1), limit: int = Query(60, ge=1, le=200)):
        return jr.together.page(tid, before=before, limit=limit)

    @app.put("/api/together/{tid}")
    def change_table(tid: str, body: TableIn):
        return jr.together.save(body, tid)

    @app.delete("/api/together/{tid}")
    def delete_table(tid: str):
        jr.together.delete(tid)
        return {"ok": True}

    @app.post("/api/together/{tid}/talk")
    async def talk_together(tid: str, body: TurnIn):
        """One JSON object per line. Closing the page does not end the round. Only a stop does."""
        return _line_by_line(lambda tell: jr.together.talk(tid, body, Live(lambda piece: tell({"say": piece})), tell))

    @app.post("/api/together/{tid}/stop")
    def stop_together(tid: str, body: StopIn):
        return jr.together.stop(tid, body.turn)

    @app.post("/api/together/{tid}/withdraw")
    def withdraw_together(tid: str, body: LinesIn):
        return {"deleted": jr.together.withdraw(tid, body.line_ids)}

    # ---------- the companions' own world
    @app.get("/api/world")
    def world(offset: int = Query(0, ge=0)):
        return jr.world.overview(offset=offset)

    @app.put("/api/world")
    def configure_world(body: WorldSettings):
        result = jr.world.configure(body)
        if worker and body.enabled:
            worker.wake()
        return result

    @app.post("/api/world/scenes", status_code=201)
    def start_world_scene(body: Gathering):
        return jr.world.gather(body)

    @app.get("/api/world/scenes/{sid}")
    def world_scene(sid: str):
        return jr.world.scene(sid)

    @app.delete("/api/world/scenes/{sid}")
    def delete_world_scene(sid: str):
        jr.world.delete_scene(sid)
        return {"deleted": True}

    @app.get("/api/world/souls/{sid}")
    def world_memories(sid: str, offset: int = Query(0, ge=0)):
        return jr.world.memories(sid, offset=offset)

    @app.delete("/api/world/memories/{mid}")
    def delete_world_memory(mid: str):
        jr.world.delete_memory(mid)
        return {"deleted": True}

    @app.get("/api/projects")
    def list_projects(include_tasks: bool = False):
        return jr.projects.dashboard() if include_tasks else jr.projects.list_projects(jr.owner_id)

    @app.get("/api/projects/{pid}")
    def get_project(pid: str):
        return jr.projects.get(jr.owner_id, pid)

    @app.put("/api/projects/{pid}/plan")
    def edit_project_plan(pid: str, body: PlanEdit):
        return jr.projects.save_plan(jr.owner_id, pid, body)

    @app.get("/api/projects/{pid}/plan/history")
    def project_plan_history(pid: str):
        return jr.projects.plan_history(jr.owner_id, pid)

    @app.post("/api/projects/{pid}/tasks", status_code=201)
    def new_task(pid: str, body: NewTask):
        return jr.projects.save(jr.owner_id, pid, body)

    @app.patch("/api/projects/{pid}/tasks/{tid}")
    def edit_task(pid: str, tid: str, body: TaskPatch):
        return jr.projects.save(jr.owner_id, pid, body, tid)

    @app.get("/api/projects/{pid}/tasks/{tid}/history")
    def task_history(pid: str, tid: str):
        return jr.projects.history(jr.owner_id, pid, tid)

    @app.post("/api/namespaces/projects", status_code=201)
    def create_project_space(body: ProjectNamespaceCreate):
        return jr.create_project_namespace(body.title, body.member_soul_ids, can_write=body.can_write)

    def local_restore() -> None:
        if allow_remote:
            raise PermissionDenied("整库恢复仅可从本机管理界面操作")

    def backup_file(point_id: str | None = None):
        work = tempfile.TemporaryDirectory(prefix="anima-download-")
        path = Path(work.name) / "backup.zip"
        try:
            if point_id:
                restores.export_point(point_id, path)
            else:
                jr.archive.export_full_backup(path)
        except BaseException:
            work.cleanup()
            raise
        name = "anima-before" if point_id else "anima-backup"
        return FileResponse(path, filename=f"{name}-{utcnow()[:10]}.zip",
                            media_type="application/zip", background=BackgroundTask(work.cleanup))

    @app.get("/api/archive/backup")
    def download_full_backup():
        return backup_file()

    @app.get("/api/archive/auto")
    def automatic_backups():
        # On a server the folder is part of its set-up, and not for a browser to choose.
        return {**jr.backups.page(), "elsewhere": not allow_remote,
                "drives": [] if allow_remote else backups.other_drives(jr.data_dir)}

    @app.put("/api/archive/auto")
    def set_automatic_backups(body: backups.BackupIn):
        if allow_remote and body.folder != jr.backups.page()["folder"]:
            raise PermissionDenied("服务器上的备份只能存在它自己的数据卷里")
        jr.backups.configure(body)
        return automatic_backups()

    @app.post("/api/archive/auto")
    def back_up_now():
        jr.backups.make()
        return automatic_backups()

    @app.get("/api/archive/auto/{name}")
    def download_automatic_backup(name: str):
        path, _ = jr.backups.find(name)
        return FileResponse(path, filename=path.name, media_type="application/zip")

    @app.get("/api/archive/points/{point_id}")
    def download_point(point_id: str):
        local_restore()
        return backup_file(point_id)

    @app.get("/api/archive/restore")
    def restore_status():
        local_restore()
        return {**restores.status(), "auto_restart": restart_desktop is not None}

    @app.post("/api/archive/restore/preview")
    def preview_restore(body: RestoreSource):
        local_restore()
        if sum(map(bool, (body.upload_id, body.point_id, body.auto_name))) != 1:
            raise PolicyViolation("请只选择一个备份文件或本机恢复点")
        try:
            counts = jr.stats()
        except sqlite3.DatabaseError:  # A damaged library cannot be counted, but it can be replaced.
            counts = {}
        if body.point_id:
            return {**restores.preview(None, body.point_id), "current_counts": counts}
        if body.auto_name:
            path, digest = jr.backups.find(body.auto_name)
            return {**restores.preview(path, digest=digest), "current_counts": counts}
        source = uploads / str(body.upload_id)
        if source.is_symlink():
            raise PolicyViolation("备份应为普通文件")
        try:
            return {**restores.preview(source), "current_counts": counts}
        finally:
            source.unlink(missing_ok=True)
            source.with_suffix(".name").unlink(missing_ok=True)

    @app.post("/api/archive/restore/cancel")
    def cancel_restore(body: RestoreChoice):
        local_restore()
        restores.cancel(body.preview_id)
        return {"state": "cancelled"}

    @app.post("/api/archive/restore/confirm")
    def confirm_restore(body: RestoreConfirm):
        local_restore()
        if not body.confirm:
            raise PolicyViolation("请先确认切换记忆库并保留恢复点")
        restores.confirm(body.preview_id)
        reply = {"state": "pending", "auto_restart": restart_desktop is not None}
        if restart_desktop:
            reply.update(generation=app.state.next_access.generation, ticket=app.state.next_access.issue_ticket())
        return JSONResponse(reply, background=BackgroundTask(restart_desktop) if restart_desktop else None)

    @app.post("/api/souls/{sid}/channels", status_code=201)
    def bind_soul_channel(sid: str, body: SoulChannelBind):
        return jr.souls.bind_channel(sid, body.platform, body.channel_key, body.label, audience=body.audience)

    @app.delete("/api/souls/{sid}/channels/{cid}")
    def unbind_soul_channel(sid: str, cid: str):
        return jr.souls.unbind_channel(sid, cid)

    @app.patch("/api/souls/{sid}/modules")
    def patch_soul_modules(sid: str, body: SoulModulesPatch):
        return jr.souls.update_modules(sid, preset=body.preset, modules=body.modules)

    @app.patch("/api/souls/{sid}/identity")
    def patch_soul_identity(sid: str, body: SoulIdentityPatch):
        return jr.souls.update_values_and_self(
            sid,
            core_values=body.core_values,
            self_narrative=body.self_narrative,
            will_autonomy=body.will_autonomy,
            will_note=body.will_note,
        )

    @app.get("/api/souls/{sid}/goals")
    def list_soul_goals(sid: str, status: str | None = None):
        return jr.souls.list_goals(sid, status=status)

    @app.post("/api/souls/{sid}/goals", status_code=201)
    def create_soul_goal(sid: str, body: SoulGoalCreate):
        return jr.souls.create_goal(
            sid, kind=body.kind, title=body.title, detail=body.detail,
            priority=body.priority, autonomy_hint=body.autonomy_hint, locked=body.locked,
        )

    @app.patch("/api/souls/{sid}/goals/{gid}")
    def update_soul_goal(sid: str, gid: str, body: SoulGoalUpdate):
        return jr.souls.update_goal(
            sid, gid, title=body.title, detail=body.detail, status=body.status,
            priority=body.priority, autonomy_hint=body.autonomy_hint, locked=body.locked,
        )

    @app.delete("/api/souls/{sid}/goals/{gid}")
    def delete_soul_goal(sid: str, gid: str):
        return jr.souls.delete_goal(sid, gid)

    @app.post("/api/souls/{sid}/simulate")
    async def simulate_soul(sid: str, body: SoulSimulateRequest):
        said = await asyncio.to_thread(jr.simulate_soul_turn, sid, **_turn(body), allow_handoff=not preview)
        if worker and said["saved"]:
            worker.wake()
        return said

    @app.post("/api/souls/{sid}/simulate/stream")
    async def simulate_soul_live(sid: str, body: SoulSimulateRequest):
        """The same turn, one JSON object per line: words as they are written, then the whole result.

        Closing the page does not end the turn. Only a stop does.
        """
        def work(tell: Callable[[dict], None]) -> dict:
            live = Live(lambda piece: tell({"say": piece}))
            if body.turn:
                jr.running.begin(sid, body.turn, live)
            try:
                said = jr.simulate_soul_turn(sid, **_turn(body), live=live, allow_handoff=not preview)
                if worker and said["saved"]:
                    worker.wake()
                return said
            finally:
                if body.turn:
                    jr.running.end(sid, body.turn, live)

        return _line_by_line(work)

    @app.post("/api/souls/{sid}/conversation/stop")
    def stop_soul_turn(sid: str, body: StopIn):
        return jr.stop_turn(sid, body.turn, again=body.again)

    @app.get("/api/souls/{sid}/conversation")
    def soul_conversation(sid: str, audience: Literal["dm", "group", "public"] = "dm", limit: int = Query(40, ge=1, le=100),
                          before: int = Query(0, ge=0, le=2**53 - 1)):
        """The chat kept from the companion's own page. ``before`` counts lines back from the end."""
        page = jr.talk.page(sid, audience, limit=limit, skip=before)
        if not preview and audience == "dm":
            answers = {line["id"] for line in page["lines"] if line["role"] == "assistant"}
            receipts = optional(lambda: jr.continuity.receipts(sid, answers)) or {}
            for line in page["lines"]:
                if line["id"] in receipts:
                    line["continuity"] = receipts[line["id"]]
        return page

    @app.post("/api/souls/{sid}/conversation/withdraw")
    def withdraw_soul_conversation(sid: str, body: Withdrawal):
        """Take back lines saved from the companion's own page. Chats from other places stay untouched."""
        return jr.talk.withdraw(sid, body.event_ids)

    @app.get("/api/souls/{sid}/share-preview")
    def preview_soul_bundle(sid: str):
        return jr.archive.share_preview(sid)

    @app.get("/api/souls/{sid}/export")
    async def export_soul_bundle(sid: str, mode: Literal["private_full", "share_sanitized"] = "private_full",
                                 preview: str | None = Query(None, pattern="^[0-9a-f]{64}$")):
        from urllib.parse import quote

        soul = jr.souls.get_soul(sid, include_history=False)
        data = await asyncio.to_thread(jr.archive.export_soul_bundle, sid, mode=mode, preview=preview)
        ascii_name = "".join(ch if ch.isascii() and (ch.isalnum() or ch in ("-", "_")) else "_" for ch in soul["name"]).strip("_") or "soul"
        suffix = "share" if mode == "share_sanitized" else "full"
        utf8_name = quote(f"anima-{soul['name']}-{suffix}.anima")
        return Response(
            content=data,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f'attachment; filename="anima-{ascii_name}-{suffix}.anima"; filename*=UTF-8\'\'{utf8_name}'
            },
        )

    @app.post("/api/souls/import", status_code=201)
    async def import_soul_bundle(body: SoulImportRequest):
        data, _ = _read_upload(body.upload_id)
        res = await asyncio.to_thread(jr.archive.import_soul_bundle, data, rename_to=body.rename_to)
        for p in (uploads / body.upload_id, uploads / f"{body.upload_id}.name"):
            p.unlink(missing_ok=True)
        return res

    @app.post("/api/souls/{sid}/decay")
    def decay_soul(sid: str):
        return jr.souls.apply_decay(soul_id=sid)

    @app.post("/api/recall")
    async def recall(body: RecallQuery):
        mode = body.mode
        if mode is None and body.as_principal_id != jr.owner_id:
            try:
                mode = jr.souls.ensure_profile(body.as_principal_id)["default_mode"]
            except NotFound:
                mode = "eco"
        result = await asyncio.to_thread(
            jr.recall.recall,
            body.as_principal_id,
            body.query,
            mode=mode or "eco",
            audience=body.audience,
            limit=body.limit,
            include_knowledge=body.include_knowledge,
            include_history=body.include_history,
            rehearse=body.rehearse,
        )

        if body.compare_permissions:
            result["blocked"] = await asyncio.to_thread(
                jr.recall.compare_for_owner, body.as_principal_id, body.query,
            )
        return result

    # ---------- unified knowledge base & vector index

    @app.get("/api/knowledge/collections")
    def list_collections():
        return jr.knowledge.list_collections()

    @app.post("/api/knowledge/collections", status_code=201)
    def create_collection(body: CollectionCreate):
        return jr.knowledge.create_collection(body.title, description=body.description)

    @app.delete("/api/knowledge/collections/{cid}")
    def delete_collection(cid: str):
        jr.knowledge.delete_collection(cid)
        return {"deleted": cid}

    @app.put("/api/knowledge/collections/{cid}/grants")
    def set_collection_grant(cid: str, body: CollectionGrantSet):
        if not (body.read or body.write):
            jr.permissions.revoke_collection(body.principal_id, cid)
        else:
            jr.permissions.grant_collection(body.principal_id, cid, read=body.read, write=body.write)
        return jr.knowledge.get_collection(cid)

    @app.get("/api/knowledge/documents")
    def list_documents(collection_id: str | None = None):
        return jr.knowledge.list_documents(collection_id=collection_id)

    @app.post("/api/knowledge/documents", status_code=201)
    async def create_document(body: DocumentCreate):
        if body.upload_id:
            data, name = _read_upload(body.upload_id)
            doc = await asyncio.to_thread(
                jr.knowledge.ingest_bytes,
                body.title or Path(name).stem,
                data,
                filename=body.filename or name,
                collection_ids=body.collection_ids,
                auto_embed=body.auto_embed,
            )
            for p in (uploads / body.upload_id, uploads / f"{body.upload_id}.name"):
                p.unlink(missing_ok=True)
            return doc
        if body.content is None or not body.content.strip():
            raise HTTPException(422, "请上传文件或填写文档正文")
        return await asyncio.to_thread(
            jr.knowledge.ingest_bytes,
            body.title or "新建笔记",
            body.content.encode("utf-8"),
            filename=body.filename or "note.md",
            collection_ids=body.collection_ids,
            auto_embed=body.auto_embed,
        )

    @app.get("/api/knowledge/documents/{doc_id}")
    def get_document(doc_id: str):
        return jr.knowledge.get_document(doc_id)

    @app.delete("/api/knowledge/documents/{doc_id}")
    def delete_document(doc_id: str):
        jr.knowledge.delete_document(doc_id)
        return {"deleted": doc_id}

    @app.get("/api/embeddings/stats")
    def embedding_stats():
        return jr.vectors.stats()

    @app.post("/api/embeddings/reindex")
    async def embeddings_reindex():
        return await asyncio.to_thread(jr.vectors.reindex_all)

    # ---------- real-time plugin / agent sync API (/api/v1/*) & Streamable HTTP MCP (/mcp)

    def _resolve_v1_principal(request: Request, agent_slug: str | None, agent_name: str | None,
                              platform: str) -> tuple[str, str]:
        tp = getattr(request.state, "token_principal", None)
        if tp:
            return tp["principal_id"], tp.get("platform") or normalize_platform(platform)
        if agent_slug:
            ag = jr.agents.ensure(agent_slug, name=agent_name or agent_slug, platform=platform)
            return ag["id"], ag["platform"]
        return jr.owner_id, normalize_platform(platform)

    @app.post("/api/v1/remember", status_code=201)
    def v1_remember(request: Request, body: RealtimeRememberRequest):
        pid, plat = _resolve_v1_principal(request, body.agent_slug, body.agent_name, body.platform)
        return jr.remember_from_principal(
            pid,
            body.content,
            scope=body.scope,
            platform=plat,
            kind=body.kind,
            temporal=body.temporal,
            importance=body.importance,
            occurred_at=body.occurred_at,
            emotion_tag=body.emotion_tag,
            emotion_intensity=body.emotion_intensity,
            source_channel=body.source_channel,
        )

    @app.post("/api/v1/recall")
    async def v1_recall(request: Request, body: RealtimeRecallRequest):
        if body.sender_external_id is not None and "audience" not in body.model_fields_set:
            raise PolicyViolation("带账号的召回必须明确指定 dm、group 或 public")
        tp = getattr(request.state, "token_principal", None)
        if tp:
            pid = tp["principal_id"]
        elif body.principal_id:
            pid = body.principal_id
        elif body.agent_slug:
            ag = jr.agents.ensure(body.agent_slug, name=body.agent_slug, platform=body.agent_slug)
            pid = ag["id"]
        else:
            pid = jr.owner_id
        return await asyncio.to_thread(
            jr.recall_grouped,
            pid,
            body.query,
            audience=body.audience,
            sender_platform=body.sender_platform,
            sender_external_id=body.sender_external_id,
            limit=body.limit,
            mode=body.mode,
            include_knowledge=body.include_knowledge,
            include_history=body.include_history,
            rehearse=body.rehearse,
        )

    @app.post("/api/v1/events", status_code=201)
    def v1_events(request: Request, body: RealtimeEventsRequest):
        pid, plat = _resolve_v1_principal(request, body.agent_slug, body.agent_name, body.platform)
        if getattr(request.state, "token_principal", None) and body.character_id and body.character_id != pid:
            raise PermissionDenied("应用令牌不能代替其他角色提交对话")
        explicit = any(e.sender_external_id is not None for e in body.events)

        def sender(e: RealtimeEventItem) -> str | None:
            if e.role != "user":
                return body.character_id or pid
            if e.sender_external_id is not None:
                return jr.people.resolve(body.platform, e.sender_external_id)
            return None if explicit else jr.owner_id

        now = utcnow()
        events = [
            EventIn(
                role=e.role,
                content=e.content,
                occurred_at=e.occurred_at or now,
                external_event_id=e.external_event_id,
                sender_principal_id=sender(e),
                seq=idx,
            )
            for idx, e in enumerate(body.events)
        ]
        res = jr.log_realtime_events(
            platform=body.platform if explicit else plat,
            audience=body.audience,
            separate_senders=explicit and any(e.role == "user" and e.sender_principal_id != jr.owner_id for e in events),
            external_session_id=body.external_session_id,
            events=events,
            principal_id=None if body.character_id else pid,
            character_id=body.character_id,
            title=body.title,
            channel_key=body.channel_key,
            channel_label=body.channel_label,
        )
        if worker and res["inserted"] > 0:
            worker.wake()
        return res

    @app.get("/mcp", include_in_schema=False)
    def mcp_has_no_stream():
        """Clients ask for a channel to listen on. Anything but 405 reads as an expired session, and they drop the tools."""
        return Response(status_code=405, headers={"Allow": "POST"})

    @app.post("/mcp")
    async def mcp_http(request: Request, agent: str | None = Query(None), platform: str | None = Query(None)):
        try:
            payload = await request.json()
        except Exception:
            return JSONResponse(
                {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid JSON"}},
                status_code=400,
            )
        if not isinstance(payload, dict):
            return JSONResponse(
                {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}},
                status_code=400,
            )
        tp = getattr(request.state, "token_principal", None)
        sid = request.headers.get("mcp-session-id")
        resp, new_sid = await asyncio.to_thread(
            mcp_dispatcher.handle_jsonrpc,
            payload,
            token_principal=tp,
            agent_slug=agent,
            platform=platform,
            session_id=sid,
        )
        agent = tp.get("slug") if tp else None
        if tp and not agent:
            # A client connected as a companion is recognised by its managed token.
            row = await asyncio.to_thread(
                jr.db.query_one, "SELECT client_id FROM managed_connections WHERE token_id=?", (tp["id"],))
            agent = row["client_id"] if row else None
        if agent in {"codex", "cursor", "claude-code", "antigravity", "astrbot"} and resp:
            result = resp.get("result") or {}
            if result and not result.get("isError"):
                params = payload.get("params") or {}
                if payload.get("method") == "initialize":
                    await asyncio.to_thread(record_receipt, agent, tp["id"], None)
                elif payload.get("method") == "tools/call" and params.get("name") == "recall_memory":
                    data = result.get("structuredContent") or {}
                    recalled = bool(data.get("about_me") or data.get("own_memories"))
                    await asyncio.to_thread(record_receipt, agent, tp["id"], recalled)
        headers = {"Mcp-Session-Id": new_sid} if new_sid else {}
        if resp is None:
            return Response(status_code=202, headers=headers)
        return JSONResponse(resp, headers=headers)

    # ---------- model gateway & outbound transparency

    @app.get("/api/models/config")
    def models_config():
        with jr.db.tx():
            chat = jr.gateway.get_role("chat")
            extraction = jr.gateway.get_role("extraction")
            reply = jr.life.pen.target()
        return {
            "reply_target": jr.life.pen.key(reply) if reply else None,
            "presets": PROVIDER_PRESETS,
            "providers": jr.gateway.list_providers(),
            "secret_backend": getattr(jr.secrets, "backend", "custom"),
            "legacy_secret_file": getattr(jr.secrets, "has_legacy_keys", lambda: False)(),
            "roles": {
                "extraction": extraction,
                "chat": chat,
                "embedding": jr.gateway.get_role("embedding"),
                "rerank": jr.gateway.get_role("rerank"),
                "speech": jr.gateway.get_role("speech"),
                "hearing": jr.gateway.get_role("hearing"),
                "vision": jr.gateway.get_role("vision"),
                "drawing": jr.gateway.get_role("drawing"),
            },
            "policy": jr.gateway.get_policy(),
            "today_usage": jr.gateway.tokens_used_today(),
            "vectors": jr.vectors.stats(),
        }

    @app.post("/api/models/providers", status_code=201)
    def create_provider(body: ProviderCreate):
        return jr.gateway.create_provider(body.name, body.kind, body.base_url, api_key=body.api_key)

    @app.post("/api/models/connect", status_code=201)
    async def connect_provider(body: ProviderConnect):
        made = await asyncio.to_thread(jr.gateway.connect, body.name, body.kind, body.base_url,
                                       api_key=body.api_key, model=body.model, use=body.use)
        if worker and body.use:
            worker.wake()
        return made

    @app.patch("/api/models/providers/{pid}")
    def update_provider(pid: str, body: ProviderUpdate):
        return jr.gateway.update_provider(pid, name=body.name, kind=body.kind,
                                          base_url=body.base_url, api_key=body.api_key)

    @app.delete("/api/models/providers/{pid}")
    def delete_provider(pid: str):
        jr.gateway.delete_provider(pid)
        return {"deleted": pid}

    @app.post("/api/models/providers/{pid}/test")
    def test_provider(pid: str, body: ProviderTestRequest):
        return jr.gateway.test_provider(pid, model=body.model)

    @app.put("/api/models/roles/{role}")
    def bind_role(role: ModelRole, body: RoleBindRequest):
        res = jr.gateway.set_role(role, body.provider_id, body.model, temperature=body.temperature)
        if worker and res:
            worker.wake()
        return {"role": role, "binding": res}

    @app.patch("/api/models/policy")
    def patch_policy(body: PolicyUpdateRequest):
        pol = jr.gateway.update_policy(body.changes)
        if worker and not pol.get("paused"):
            worker.wake()
        return pol

    @app.get("/api/egress")
    def list_egress(limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
        return jr.gateway.list_egress(limit=limit, offset=offset)

    @app.get("/api/models/cost")
    def models_cost(days: int = Query(30, ge=1, le=365)):
        return jr.gateway.cost_summary(days=days)

    # ---------- dreaming (extraction, review queue & reversible changesets)

    @app.get("/api/dreaming")
    def dreaming_dashboard():
        cs_list = jr.dreaming.list_change_sets(limit=20)
        enriched = [jr.dreaming.get_change_set(c["id"]) for c in cs_list[:10]]
        return {
            "status": jr.dreaming.status(),
            "candidates": jr.dreaming.list_candidates(status="pending", limit=100),
            "change_sets": enriched,
            "jobs": jr.dreaming.list_jobs(limit=15),
        }

    @app.post("/api/dreaming/run")
    async def run_dreaming(body: DreamRunRequest):
        return await asyncio.to_thread(
            jr.dreaming.run_dream,
            character_id=body.character_id,
            session_ids=body.session_ids,
            max_chunks=body.max_chunks,
        )

    @app.get("/api/dreaming/candidates")
    def list_candidates(status: Literal["pending", "accepted", "rejected", "reverted"] = "pending",
                        limit: int = Query(100, ge=1, le=500)):
        return jr.dreaming.list_candidates(status=status, limit=limit)

    @app.post("/api/dreaming/candidates/{cid}/accept")
    def accept_candidate(cid: str, body: CandidateAcceptRequest):
        return jr.dreaming.accept_candidate(cid, overrides=body.overrides,
                                            supersede_conflict=body.supersede_conflict)

    @app.post("/api/dreaming/candidates/{cid}/reject")
    def reject_candidate(cid: str):
        return jr.dreaming.reject_candidate(cid)

    @app.get("/api/dreaming/changesets/{chg_id}")
    def get_changeset(chg_id: str):
        return jr.dreaming.get_change_set(chg_id)

    @app.post("/api/dreaming/changesets/{chg_id}/revert")
    def revert_changeset(chg_id: str):
        return jr.dreaming.revert_change_set(chg_id)

    # ---------- uploads & imports

    @app.post("/api/uploads", status_code=201)
    async def upload(request: Request, filename: str = Query("", max_length=255)):
        declared = int(request.headers.get("content-length") or 0)
        if declared > MAX_UPLOAD:
            raise HTTPException(413, "文件超过 512 MB")
        upload_id = secrets.token_hex(16)
        path = uploads / upload_id
        size = 0
        created = complete = False
        try:
            with path.open("xb") as f:
                created = True
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > MAX_UPLOAD:
                        raise HTTPException(413, "文件超过 512 MB")
                    f.write(chunk)
            (uploads / f"{upload_id}.name").write_text(Path(filename).name, encoding="utf-8")
            complete = True
        except OSError as exc:
            raise HTTPException(507, "无法保存临时文件，请检查剩余磁盘空间与写入权限。") from exc
        finally:
            if created and not complete:
                _discard_upload(upload_id)
        return {"upload_id": upload_id, "size": size, "filename": Path(filename).name}

    def _discard_upload(upload_id: str) -> None:
        if not re.fullmatch("[0-9a-f]{32}", upload_id):
            raise HTTPException(422, "上传编号格式无效")
        for path in (uploads / upload_id, uploads / f"{upload_id}.name"):
            path.unlink(missing_ok=True)

    @app.delete("/api/uploads/{upload_id}")
    async def discard_upload(upload_id: str):
        if upload_id in active_imports:
            raise Conflict("文件正在导入，请等待保存完成。")
        try:
            _discard_upload(upload_id)
        except OSError as exc:
            raise Conflict("暂时无法移除预览副本，请稍后重试。") from exc
        return {"discarded": True}

    @app.get("/api/imports/progress/{upload_id}")
    async def import_progress(upload_id: str):
        status = active_imports.get(upload_id)
        if not status:
            return {"active": False}
        processed, total = status.counts
        return {"active": True, "processed": processed, "total": total}

    def _read_upload(upload_id: str) -> tuple[bytes, str]:
        if re.fullmatch("[0-9a-f]{32}", upload_id):
            try:
                name = (uploads / f"{upload_id}.name").read_text(encoding="utf-8")
                return (uploads / upload_id).read_bytes(), name
            except FileNotFoundError:
                pass
        raise HTTPException(404, "上传的文件不存在或已过期，请重新选择文件")

    @app.post("/api/imports/preview")
    async def import_preview(body: ImportRequest):
        data, name = await asyncio.to_thread(_read_upload, body.upload_id)
        return await asyncio.to_thread(jr.imports.preview, data, name, body.format)

    @app.post("/api/imports", status_code=201)
    async def import_run(body: ImportRequest):
        if body.upload_id in active_imports:
            raise Conflict("同一份文件正在导入，请等待保存完成。")
        status = active_imports[body.upload_id] = _ImportProgress()
        try:
            data, name = await asyncio.to_thread(_read_upload, body.upload_id)
            result = await asyncio.to_thread(
                jr.imports.run, data, name, fmt=body.format, character_id=body.character_id,
                speaker_roles=body.speaker_roles, learn_relationship=body.learn_relationship, on_progress=status.report,
            )
            try:
                _discard_upload(body.upload_id)
            except OSError:
                result["warnings"].append("记录已保存，临时副本未能立即移除。应用下次启动时会尝试清理过期副本。")
        finally:
            active_imports.pop(body.upload_id, None)
        if worker and result.get("inserted", 0) > 0:
            worker.wake()
        return result

    @app.get("/api/imports")
    def import_batches():
        return jr.events.list_batches()

    @app.post("/api/imports/{batch_id}/revert")
    def import_revert(batch_id: str):
        with jr.db.tx():
            result = jr.events.revert_detail(batch_id)
            return {**result, "reverted_candidates": jr.dreaming.cleanup_orphaned_candidates()}

    @app.post("/api/timeline")
    def timeline(body: TimelineRequest):
        return jr.events.timeline(**body.model_dump())

    @app.get("/api/sessions/{sid}/window")
    def event_window(sid: str, anchor: str | None = None, limit: int = Query(60, ge=1, le=100),
                     offset: int = Query(0, ge=0, le=2**53 - 1)):
        return jr.events.window(sid, jr.owner_id, anchor=anchor, limit=limit, offset=offset)

    @app.get("/api/sessions")
    def sessions(character_id: str | None = None, limit: int = Query(200, ge=1, le=1000)):
        return jr.events.list_sessions(character_id=character_id, limit=limit)

    @app.get("/api/sessions/{sid}/events")
    def session_events(sid: str, limit: int = Query(500, ge=1, le=2000), offset: int = Query(0, ge=0)):
        return jr.events.list_events(sid, limit=limit, offset=offset)

    @app.patch("/api/sessions/{sid}")
    def patch_session(sid: str, body: SessionPatch):
        row = jr.db.query_one("SELECT id FROM sessions WHERE id=?", (sid,))
        if not row:
            raise NotFound(sid)
        with jr.db.tx() as c:
            c.execute("UPDATE sessions SET share_cross_chat=? WHERE id=?", (int(body.share_cross_chat), sid))
        return {"id": sid, "share_cross_chat": body.share_cross_chat}

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(rest: str):
        raise HTTPException(404, f"没有这个接口：/api/{rest}")

    # ---------- WebUI

    if static_dir and (static_dir / "index.html").is_file():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="webui")
    else:
        @app.get("/", response_class=HTMLResponse)
        def no_webui():
            return ("<!doctype html><meta charset=utf-8><title>Anima</title>"
                    "<p>Anima 服务正在运行，但 WebUI 尚未构建。</p>"
                    "<p>在项目目录执行 <code>cd webui &amp;&amp; npm install &amp;&amp; npm run build</code> 后刷新。"
                    " 接口描述：<a href=/api/openapi.json>/api/openapi.json</a></p>")

    return app


def _line_by_line(work: Callable[[Callable[[dict], None]], dict]) -> StreamingResponse:
    """Send what ``work`` tells while it runs, one JSON object per line, and its result as the last one."""
    loop, lines = asyncio.get_running_loop(), asyncio.Queue()

    def tell(line: dict | None) -> None:
        try:
            loop.call_soon_threadsafe(lines.put_nowait, line)
        except RuntimeError:
            pass  # The service is shutting down. The turn itself is finished.

    def run() -> None:
        try:
            tell({"done": jsonable_encoder(work(tell))})
        except Stopped:
            tell({"stopped": True})
        except AnimaError as exc:
            tell({"error": type(exc).__name__, "message": str(exc)})
        except Exception as exc:
            log.error("A live turn failed (%s)", type(exc).__name__)
            tell({"error": "internal", "message": "这句话没能处理完，请再试一次"})
        finally:
            tell(None)

    async def read():
        while True:
            try:
                line = await asyncio.wait_for(lines.get(), 15)
            except TimeoutError:
                yield b"\n"  # Proxies close a connection that stays silent.
                continue
            if line is None:
                return
            yield json.dumps(line, ensure_ascii=False).encode() + b"\n"

    loop.run_in_executor(None, run)
    return StreamingResponse(read(), media_type="application/x-ndjson", headers={"X-Accel-Buffering": "no"})


def _turn(body: SoulSimulateRequest) -> dict[str, Any]:
    names = ("message", "audience", "channel_label", "mode", "use_llm", "commit_turn", "sender_platform", "sender_external_id",
             "turn", "tz", "again", "scene", "pictures", "eyes", "reply_target", "review_memory", "retry_without")
    return {**{name: getattr(body, name) for name in names}, "history": [line.model_dump() for line in body.history]}


async def _whole(request: Request, room: int, too_much: str) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > room:
            raise HTTPException(413, too_much)
    return bytes(data)


def _sweep(uploads: Path) -> None:
    cutoff = time.time() - UPLOAD_TTL
    for p in uploads.iterdir():
        if p.is_file() and p.stat().st_mtime < cutoff:
            p.unlink(missing_ok=True)
