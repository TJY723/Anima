"""Serve a built WebUI on loopback for a browser test using a synthetic Anima instance."""

import asyncio
import json
import secrets
import socket
import subprocess
import threading
import time
from pathlib import Path

import httpx
import uvicorn

from anima import Anima
from anima.server import create_app

ROOT = Path(__file__).resolve().parents[1]
WEBUI = ROOT / "src" / "anima" / "server" / "webui"


def offline(request):
    raise AssertionError("Browser fixtures do not use external services")


def _serve(server: uvicorn.Server, sock: socket.socket) -> None:
    # Match the desktop host. A reset from a closing frame can interrupt
    # Proactor's socket shutdown before it detaches from the server on Windows.
    with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
        runner.run(server.serve(sockets=[sock]))


def run_browser(
    a: Anima, site: Path, case: str, data: dict, *, preview: bool = True, timeout: int = 180, remote: bool = False,
) -> None:
    """Use single-use tickets or pairing codes. The server always listens on loopback only."""
    if not (site / "index.html").is_file():
        raise FileNotFoundError("Build webui before running browser tests")
    script = ROOT / "webui" / "tests" / case
    if not script.is_file() or script.parent != ROOT / "webui" / "tests" or script.suffix != ".cjs":
        raise ValueError("Expected a WebUI browser test filename")
    app = create_app(
        a, static_dir=site, preview=preview and not remote, background_worker=False,
        allow_remote=remote, owner_token=secrets.token_urlsafe(32) if remote else None,
        update_transport=httpx.MockTransport(offline),
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
        thread = threading.Thread(target=_serve, args=(server, sock), daemon=True)
        thread.start()
        try:
            for _ in range(250):
                if server.started or not thread.is_alive():
                    break
                time.sleep(.02)
            if not server.started:
                raise RuntimeError("Cannot start the temporary loopback service")
            issue = app.state.access.issue_code if remote else app.state.access.issue_ticket
            tickets = [issue() for _ in range(8)]
            settings = {**data, "root": f"http://127.0.0.1:{sock.getsockname()[1]}/", "tickets": tickets}
            result = subprocess.run(["node", str(script)], input=json.dumps(settings), text=True, encoding="utf-8",
                                    capture_output=True, timeout=timeout)
            logs = result.stdout + result.stderr
            for token in tickets:
                logs = logs.replace(token, "[ticket]")
            print(logs, flush=True)
            result.check_returncode()
        finally:
            server.should_exit = True
            thread.join(timeout=6)
            if thread.is_alive():
                raise RuntimeError("Loopback test service did not stop")
