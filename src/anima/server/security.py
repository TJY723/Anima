"""Request guards for local & remote-server modes (docs/security/principles.md).

Local mode (default, loopback only):
1. Host header must be a loopback name — blocks DNS-rebinding attacks.
2. Cross-origin requests are refused — no CORS headers are ever sent.
3. State-changing API calls must carry ``X-Anima-Client`` or a valid ``Authorization: Bearer anm_...`` token.

Remote server mode (``allow_remote=True``, intended behind HTTPS reverse proxy):
1. Accepts external Host headers.
2. Protects all ``/api/*`` and ``/mcp`` routes:
   - Owner token (``owner_token``) unlocks WebUI + full owner API.
   - Scoped ``anm_...`` Bearer tokens (from ``app_tokens``) unlock ONLY ``/mcp`` and ``/api/v1/*``.
"""

from __future__ import annotations

import secrets
from typing import Callable
from urllib.parse import urlsplit

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CLIENT_HEADER = "x-anima-client"
OWNER_HEADER = "x-anima-owner-token"

CSP = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


def _hostname(value: str) -> str:
    value = value.strip().lower()
    if value.startswith("["):  # [::1]:8000
        return value[1:value.find("]")]
    return value.rsplit(":", 1)[0] if value.count(":") == 1 else value


def is_loopback_host(host: str) -> bool:
    return _hostname(host) in LOOPBACK_HOSTS


def extract_bearer(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


class LocalOnlyGuard(BaseHTTPMiddleware):
    def __init__(self, app, *, allow_remote: bool = False, owner_token: str | None = None,
                 verify_app_token: Callable[[str], dict | None] | None = None) -> None:
        super().__init__(app)
        self.allow_remote = allow_remote
        self.owner_token = (owner_token or "").strip() or None
        self.verify_app_token = verify_app_token

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        host = request.headers.get("host", "")
        bearer = extract_bearer(request)
        token_principal = self.verify_app_token(bearer) if (bearer and self.verify_app_token) else None
        request.state.token_principal = token_principal

        if not self.allow_remote:
            if bearer and not token_principal:
                return JSONResponse({"error": "unauthorized", "message": "应用令牌无效或已撤销"}, status_code=401)
            if token_principal and path.startswith("/api/") and not path.startswith("/api/v1/"):
                return JSONResponse({"error": "forbidden", "message": "应用令牌不能访问管理界面"}, status_code=403)
            if not is_loopback_host(host):
                return JSONResponse(
                    {"error": "host_not_allowed", "message": "只接受本机地址访问（127.0.0.1 / localhost）"},
                    status_code=421,
                )
            origin = request.headers.get("origin")
            if origin and origin != "null":
                parts = urlsplit(origin)
                if not is_loopback_host(parts.netloc) or parts.netloc.lower() != host.lower():
                    return JSONResponse({"error": "cross_origin", "message": "拒绝跨站请求"}, status_code=403)
            # In local mode, writes need X-Anima-Client OR Bearer token (or /mcp JSON-RPC).
            if (path.startswith("/api/") and request.method not in SAFE_METHODS
                    and CLIENT_HEADER not in request.headers and not bearer):
                return JSONResponse(
                    {"error": "missing_client_header", "message": f"修改类请求需要 {CLIENT_HEADER} 请求头或 Bearer 令牌"},
                    status_code=403,
                )
        else:
            # Remote server mode: /api/health and static WebUI assets are public; API & /mcp require auth.
            if (path.startswith("/api/") or path == "/mcp") and path != "/api/health":
                owner_candidate = request.headers.get(OWNER_HEADER) or bearer or ""
                is_owner = bool(self.owner_token and secrets.compare_digest(owner_candidate, self.owner_token))
                if is_owner:
                    request.state.is_owner = True
                elif token_principal and (path == "/mcp" or path.startswith("/api/v1/")):
                    request.state.is_owner = False
                else:
                    return JSONResponse(
                        {"error": "unauthorized", "message": "服务器模式需要有效的令牌（Authorization: Bearer）"},
                        status_code=401,
                    )

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers.setdefault("Content-Security-Policy", CSP)
        if path.startswith("/api/") or path == "/mcp":
            response.headers["Cache-Control"] = "no-store"
        elif path.startswith("/assets/"):  # Vite file names carry a content hash
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:  # index.html must be revalidated, or an upgraded WebUI keeps loading old scripts
            response.headers["Cache-Control"] = "no-cache"
        return response
