"""Request guards for the local server (docs/security/principles.md).

P0 only serves loopback. Three checks keep other websites in the user's browser out:
1. Host header must be a loopback name — blocks DNS-rebinding attacks.
2. Cross-origin requests are refused — no CORS headers are ever sent.
3. State-changing API calls must carry ``X-JiuRecall-Client`` — a plain HTML form or
   ``fetch`` from another site cannot add it without a CORS preflight we never approve.
"""

from __future__ import annotations

from urllib.parse import urlsplit

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CLIENT_HEADER = "x-jiurecall-client"

CSP = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


def _hostname(value: str) -> str:
    value = value.strip().lower()
    if value.startswith("["):  # [::1]:8000
        return value[1:value.find("]")]
    return value.rsplit(":", 1)[0] if value.count(":") == 1 else value


def is_loopback_host(host: str) -> bool:
    return _hostname(host) in LOOPBACK_HOSTS


class LocalOnlyGuard(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        if not is_loopback_host(request.headers.get("host", "")):
            return JSONResponse({"error": "host_not_allowed", "message": "只接受本机地址访问（127.0.0.1 / localhost）"},
                                status_code=421)
        origin = request.headers.get("origin")
        if origin and origin != "null":
            parts = urlsplit(origin)
            if not is_loopback_host(parts.netloc) or parts.netloc.lower() != request.headers["host"].lower():
                return JSONResponse({"error": "cross_origin", "message": "拒绝跨站请求"}, status_code=403)
        if (request.url.path.startswith("/api/") and request.method not in SAFE_METHODS
                and CLIENT_HEADER not in request.headers):
            return JSONResponse({"error": "missing_client_header",
                                 "message": f"修改类请求需要 {CLIENT_HEADER} 请求头"}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers.setdefault("Content-Security-Policy", CSP)
        path = request.url.path
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif path.startswith("/assets/"):  # Vite file names carry a content hash
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:  # index.html must be revalidated, or an upgraded WebUI keeps loading old scripts
            response.headers["Cache-Control"] = "no-cache"
        return response
