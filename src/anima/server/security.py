"""Origin checks, single-use desktop links and scoped API authentication."""

from __future__ import annotations

import asyncio
import secrets
import threading
from time import monotonic
from typing import Callable
from urllib.parse import urlsplit

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CLIENT_HEADER = "x-anima-client"
OWNER_HEADER = "x-anima-owner-token"
PAIRING_SECONDS = 300

CSP = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")

# The renderer reads the chosen files from memory. It has no API, network or
# nested frame requirements. Keep the same policy on conditional responses.
STAGE_CSP = ("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; "
             "img-src blob:; connect-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")


class OwnerAccess:
    """Process-local, one-time links. The browser keeps its resulting session in one tab."""

    def __init__(self, owner_token: str | None = None) -> None:
        self.generation = secrets.token_urlsafe(16)
        self._owner = (owner_token or "").strip().encode()
        self._tickets: dict[str, float] = {}
        self._codes: dict[str, float] = {}
        self._sessions: dict[str, float] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _issue(pool: dict[str, float], lifetime: int, limit: int) -> str:
        while len(pool) >= limit:
            pool.pop(next(iter(pool)))
        value = secrets.token_urlsafe(32)
        pool[value] = monotonic() + lifetime
        return value

    def issue_ticket(self) -> str:
        with self._lock:
            return self._issue(self._tickets, 90, 8)

    def exchange(self, ticket: str) -> str | None:
        with self._lock:
            if self._tickets.pop(ticket, -1) > monotonic():
                return self._issue(self._sessions, 16 * 3600, 32)
            return None

    def is_owner_key(self, value: str) -> bool:
        return bool(self._owner and secrets.compare_digest(value.encode(), self._owner))

    def issue_code(self) -> str:
        with self._lock:
            return self._issue(self._codes, PAIRING_SECONDS, 8)

    def login(self, value: str) -> str | None:
        # A session can neither mint more sessions nor extend its own lifetime.
        with self._lock:
            if self.is_owner_key(value) or self._codes.pop(value, -1) > monotonic():
                return self._issue(self._sessions, 16 * 3600, 32)
        return None

    def valid(self, value: str) -> bool:
        if not value:
            return False
        if self.is_owner_key(value):
            return True
        with self._lock:
            return self._sessions.get(value, -1) > monotonic()

    def lock(self, value: str) -> None:
        with self._lock:
            self._sessions.pop(value, None)


def is_loopback_host(host: str) -> bool:
    if host == "::1":
        return True
    try:
        parts = urlsplit("//" + host)
        if parts.hostname not in LOOPBACK_HOSTS or parts.username is not None or parts.password is not None:
            return False
        canonical = "[::1]" if parts.hostname == "::1" else parts.hostname
        return host.lower() == canonical + (f":{parts.port}" if parts.port is not None else "")
    except ValueError:
        return False


def extract_bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def _reject(status: int, error: str, message: str) -> JSONResponse:
    return JSONResponse({"error": error, "message": message}, status_code=status, headers={"Cache-Control": "no-store"})


class LocalOnlyGuard(BaseHTTPMiddleware):
    def __init__(self, app, *, access: OwnerAccess, allow_remote: bool = False,
                 verify_app_token: Callable[..., dict | None] | None = None) -> None:
        super().__init__(app)
        self.allow_remote = allow_remote
        self.access = access
        self.verify_app_token = verify_app_token

    async def dispatch(self, request: Request, call_next):
        host = request.headers.get("host", "")
        if not host or len(request.headers.getlist("host")) != 1:
            return _reject(421, "host_not_allowed", "需要唯一的服务地址")
        local = is_loopback_host(host)
        if not self.allow_remote and not local:
            return _reject(421, "host_not_allowed", "只接受本机地址访问（127.0.0.1 / localhost）")
        # Reverse proxies must preserve the public Host, including any non-default port.
        # Do not derive the trusted origin from client-supplied X-Forwarded-* headers.
        scheme = "https" if self.allow_remote and not local else request.scope["scheme"]
        origin = request.headers.get("origin")
        if origin is not None and (len(request.headers.getlist("origin")) != 1
                                   or origin.lower() != f"{scheme}://{host.lower()}"):
            return _reject(403, "cross_origin", "拒绝跨站请求")

        path = request.scope["path"]
        is_api = path.startswith("/api/") or path in ("/api", "/mcp", "/mcp/")
        exchange = not self.allow_remote and path == "/api/access/exchange"
        login = path in ("/api/access/login", "/api/access/astrbot", "/api/access/dsh") and request.method == "POST"
        request.state.is_owner = False
        request.state.token_principal = None
        if is_api and path != "/api/health":
            # The explicit application credential always wins. There is no fallback to owner
            # on an expired connection, even when the caller also presents a browser session.
            bearer = extract_bearer(request)
            bridge = path.startswith("/api/v1/astrbot/")
            dsh = path.startswith("/api/v1/dsh/")
            prefix = "adh_" if dsh else "anb_" if bridge else "anm_"
            if bearer and self.verify_app_token and bearer.startswith(prefix):
                # A large transaction may hold the database lock. Keep the owner UI responsive.
                kind = {"dsh": True} if dsh else {"astrbot": bridge}
                request.state.token_principal = await asyncio.to_thread(self.verify_app_token, bearer, **kind)
            if dsh and not request.state.token_principal:
                return _reject(401, "unauthorized", "需要有效的 DeepSeek Harness 专属连接")
            if bridge and not request.state.token_principal:
                return _reject(401, "unauthorized", "需要有效的 AstrBot 专属连接")
            if request.state.token_principal:
                if path != "/mcp" and not path.startswith("/api/v1/"):
                    return _reject(401 if self.allow_remote else 403, "forbidden", "应用令牌不能访问管理界面")
            elif (exchange or login) and "authorization" not in request.headers:
                if not request.headers.get(CLIENT_HEADER):
                    return _reject(403, "missing_client_header", "打开记忆空间需要客户端标识")
            else:
                value = (bearer or "") if "authorization" in request.headers else request.headers.get(OWNER_HEADER, "")
                if path in ("/mcp", "/mcp/") or not self.access.valid(value):
                    return _reject(401, "unauthorized", "请从 Anima 重新打开，或检查应用令牌是否已授权")
                request.state.is_owner = True
            if (not self.allow_remote and request.method not in SAFE_METHODS and not bearer
                    and not request.headers.get(CLIENT_HEADER)):
                return _reject(403, "missing_client_header", "修改类请求需要客户端标识")

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        viewer = (path == "/anima-stage/index.html" and request.method in {"GET", "HEAD"}
                  and response.status_code in {200, 304})
        response.headers["X-Frame-Options"] = "SAMEORIGIN" if viewer else "DENY"
        response.headers.setdefault("Content-Security-Policy", STAGE_CSP if viewer else CSP)
        if is_api:
            response.headers["Cache-Control"] = "no-store"
        elif path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
        return response
