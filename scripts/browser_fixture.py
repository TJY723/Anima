"""Serve a built WebUI on loopback for a browser test using a synthetic Anima instance."""

import json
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


def run_browser(a: Anima, site: Path, case: str, data: dict, *, preview: bool = True, timeout: int = 180) -> None:
    """Keep tickets out of the URL in the terminal, environment, screenshots and test reports."""
    if not (site / "index.html").is_file():
        raise FileNotFoundError("Build webui before running browser tests")
    script = ROOT / "webui" / "tests" / case
    if not script.is_file() or script.parent != ROOT / "webui" / "tests" or script.suffix != ".cjs":
        raise ValueError("Expected a WebUI browser test filename")
    app = create_app(a, static_dir=site, preview=preview, background_worker=False,
                     update_transport=httpx.MockTransport(offline))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(250):
                if server.started or not thread.is_alive():
                    break
                time.sleep(.02)
            if not server.started:
                raise RuntimeError("Cannot start the temporary loopback service")
            tickets = [app.state.access.issue_ticket() for _ in range(8)]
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
