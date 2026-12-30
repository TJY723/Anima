"""An encrypted door for the owner's phone, closed unless the owner opens it.

Anima itself keeps listening on this computer only. This second listener answers private network
addresses, passes on nothing but the DeepSeek Harness plugin's own requests, and every one of them
still needs a one-time code or a revocable workspace token. There is no public certificate for a
computer at home, so the pairing code carries the one made here, and the phone trusts no other.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import ipaddress
import json
import logging
import os
import socket
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from pydantic import BaseModel, ConfigDict

from anima.core.db import utcnow
from anima.core.errors import AnimaError

if TYPE_CHECKING:
    from anima.core.instance import Anima

KEY = "nearby"
NAME = "anima.internal"  # Addresses at home change, so the certificate is for this name. It leads nowhere by itself.
PORT = 8740
BODY_LIMIT = 16_384
HEAR_OUT = 2.0  # Seconds.
PATHS = frozenset({"/api/access/dsh"} | {
    "/api/v1/dsh/" + name for name in ("status", "recall", "capture", "project", "progress", "disconnect")})
HEADERS = frozenset({b"content-type", b"content-length", b"authorization", b"x-anima-client", b"x-anima-pairing"})
HOME = tuple(ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "127.0.0.0/8"))
log = logging.getLogger("anima")


class DoorChange(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    open: bool


class DoorError(AnimaError):
    pass


def is_home(address: str) -> bool:
    """A home or private network address. Tailscale's own range counts, public addresses never do."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return ip.version == 4 and any(ip in net for net in HOME)


def addresses() -> list[str]:
    """Where a phone can find this computer. The address used to go online comes first."""
    found: list[str] = []
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))  # Picks a route. A datagram socket sends nothing here.
        found.append(s.getsockname()[0])
    with contextlib.suppress(OSError):
        found += [row[4][0] for row in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    return [a for a in dict.fromkeys(found) if is_home(a) and not a.startswith("127.")][:4]


def make_identity() -> tuple[bytes, bytes]:
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Anima")])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            # Wide apart, so that a phone with a wrong clock still gets in. It ends when the owner disconnects it.
            .not_valid_before(datetime(2020, 1, 1, tzinfo=timezone.utc)).not_valid_after(datetime(2049, 12, 31, tzinfo=timezone.utc))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(NAME)]), critical=False).sign(key, hashes.SHA256()))
    return (cert.public_bytes(serialization.Encoding.PEM),
            key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                              serialization.NoEncryption()))


def in_code(cert_pem: bytes) -> str:
    """The certificate as it stands in a pairing code. It holds a public key and a name, nothing secret."""
    der = x509.load_pem_x509_certificate(cert_pem).public_bytes(serialization.Encoding.DER)
    return base64.urlsafe_b64encode(der).rstrip(b"=").decode()


def is_ours(cert_pem: bytes) -> bool:
    try:
        names = x509.load_pem_x509_certificate(cert_pem).extensions.get_extension_for_class(x509.SubjectAlternativeName)
        return NAME in names.value.get_values_for_type(x509.DNSName)
    except (ValueError, x509.ExtensionNotFound):
        return False


class Doorway:
    """Lets the plugin's requests through to the app and answers everything else itself."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            return
        headers = scope["headers"]
        names = [name for name, _ in headers]
        size = next((value for name, value in headers if name == b"content-length"), b"")
        if not is_home((scope.get("client") or ("", 0))[0]):
            return await self._refuse(send, 403)
        # A browser always names the page it comes from. The plugin is not a browser.
        if (scope["method"] != "POST" or scope["path"] not in PATHS or scope.get("query_string")
                or b"origin" in names or b"cookie" in names):
            return await self._refuse(send, 404, receive)
        if b"transfer-encoding" in names or not size.isdigit() or int(size) > BODY_LIMIT:
            return await self._refuse(send, 413, receive)
        inner = [(name, value) for name, value in headers if name in HEADERS]
        await self.app({**scope, "scheme": "http", "server": ("127.0.0.1", PORT),
                        "headers": [(b"host", b"127.0.0.1"), *inner]}, receive, send)

    @staticmethod
    async def _refuse(send, status: int, receive=None) -> None:
        # Hanging up on someone who is still talking loses the answer too, so a little of it is heard out first.
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(HEAR_OUT):
                left = 4 * BODY_LIMIT
                while receive and left > 0:
                    part = await receive()
                    left -= len(part.get("body", b"")) + 1
                    if not part.get("more_body"):
                        break
        body = b'{"error":"not_here"}'
        await send({"type": "http.response.start", "status": status, "headers": [
            (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()),
            (b"connection", b"close")]})
        await send({"type": "http.response.body", "body": body})


class _Server(uvicorn.Server):
    @contextlib.contextmanager
    def capture_signals(self):
        yield  # Only the main server answers Ctrl+C.


class Door:
    def __init__(self, core: Anima, app, *, available: bool = True, bind: str = "0.0.0.0") -> None:
        self.core, self.app, self.available, self.bind = core, app, available, bind
        self._server: _Server | None = None
        self._task: asyncio.Task | None = None
        self._port = 0
        self._lock = asyncio.Lock()

    @property
    def _files(self):
        return self.core.data_dir / "nearby-cert.pem", self.core.data_dir / "nearby-key.pem"

    def _wanted(self) -> dict[str, Any]:
        row = self.core.db.query_one("SELECT value_json FROM settings WHERE key=?", (KEY,))
        return json.loads(row["value_json"]) if row else {}

    def _remember(self, **changes: Any) -> None:
        with self.core.db.tx() as c:
            c.execute("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key)"
                      " DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
                      (KEY, json.dumps({**self._wanted(), **changes}), utcnow()))

    def _identity(self) -> str:
        """The same certificate every time, or phones that are already paired would turn away."""
        cert, key = self._files
        if not cert.is_file() or not key.is_file() or not is_ours(cert.read_bytes()):
            cert_pem, key_pem = make_identity()
            with os.fdopen(os.open(key, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
                f.write(key_pem)
            cert.write_bytes(cert_pem)
        return in_code(cert.read_bytes())

    @property
    def is_open(self) -> bool:
        return bool(self._server and self._server.started and self._task and not self._task.done())

    def state(self) -> dict[str, Any]:
        out: dict[str, Any] = {"available": self.available, "open": self.is_open, "addresses": [], "origin": "", "certificate": ""}
        if self.is_open:
            where = addresses() if self.bind == "0.0.0.0" else [self.bind]
            out |= {"addresses": where, "origin": ",".join(f"https://{a}:{self._port}" for a in where),
                    "certificate": self._identity()}
        return out

    def _listen(self) -> socket.socket:
        # Paired phones remember the port, so the last one is tried first.
        last = self._wanted().get("port")
        for port in dict.fromkeys([*([last] if isinstance(last, int) else []), *range(PORT, PORT + 6)]):
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            if os.name == "nt":
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((self.bind, port))
                return s
            except OSError:
                s.close()
        raise DoorError("给手机用的入口没能打开，端口都被别的程序占用了。")

    async def open(self) -> None:
        async with self._lock:
            if self.is_open:
                return
            if not self.available:
                raise DoorError("服务器版请直接用 HTTPS 地址连接。")
            await asyncio.to_thread(self._identity)
            sock = self._listen()
            self._port = sock.getsockname()[1]
            cert, key = self._files
            config = uvicorn.Config(Doorway(self.app), log_level="warning", access_log=False, server_header=False,
                                    proxy_headers=False, lifespan="off", ws="none", limit_concurrency=32, timeout_keep_alive=5,
                                    timeout_graceful_shutdown=2, ssl_certfile=str(cert), ssl_keyfile=str(key))
            server = _Server(config)
            task = asyncio.create_task(server.serve(sockets=[sock]))
            while not server.started and not task.done():
                await asyncio.sleep(.02)
            if task.done():
                sock.close()
                raise DoorError("给手机用的入口没能打开。")
            self._server, self._task = server, task
            await asyncio.to_thread(self._remember, open=True, port=self._port)

    async def stop(self) -> None:
        async with self._lock:
            if self._server and self._task:
                self._server.should_exit = True
                with contextlib.suppress(Exception):
                    await asyncio.wait_for(self._task, 5)
            self._server = self._task = None

    async def close(self) -> None:
        await self.stop()
        await asyncio.to_thread(self._remember, open=False)

    async def resume(self) -> None:
        """Open again after a restart when the owner left it open. A failure must not stop Anima."""
        if self.available and await asyncio.to_thread(lambda: self._wanted().get("open")):
            try:
                await self.open()
            except Exception:
                log.warning("给手机用的入口没能打开", exc_info=True)
