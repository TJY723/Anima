"""Exercise both onboarding modes against a loopback server with a disposable empty library."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[2]


def offline(_: httpx.Request) -> httpx.Response:
    raise RuntimeError("The onboarding smoke test must not use a model")


def check(root: Path, remote: bool) -> None:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Requires Node.js and an existing Playwright installation")
    browser_env = os.environ.copy()
    home = root / "empty"
    home.mkdir()
    os.environ.update(
        HOME=str(home),
        USERPROFILE=str(home),
        LOCALAPPDATA=str(home / "Local"),
        APPDATA=str(home / "Roaming"),
        CODEX_HOME=str(home / ".codex"),
        CLAUDE_CONFIG_DIR=str(home / ".claude"),
        ANIMA_SCAN_DRIVES="0",
        ANIMA_DATA=str(root / "library"),
        XDG_CONFIG_HOME=str(home / ".config"),
    )
    sys.path.insert(0, str(ROOT / "src"))
    from anima import Anima
    from anima.core.secrets import MemorySecretStore
    from anima.server import create_app
    from anima.server.security import OwnerAccess

    ui = ROOT / "src/anima/server/webui"
    if not (ui / "index.html").is_file():
        raise RuntimeError("Build webui first")
    with Anima.open(root / "library", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        access = OwnerAccess()
        app = create_app(a, static_dir=ui, owner_access=access, allow_remote=remote, background_worker=False)
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            thread.start()
            try:
                until = time.monotonic() + 15
                while not server.started:
                    if not thread.is_alive() or time.monotonic() > until:
                        raise RuntimeError("Could not start temporary Anima")
                    time.sleep(0.05)
                data = dict(port=port, remote=remote, key=access.issue_code() if remote else access.issue_ticket())
                subprocess.run(
                    [node, Path(__file__).with_suffix(".cjs")],
                    input=json.dumps(data).encode(),
                    env=browser_env,
                    check=True,
                    timeout=130,
                )
                assert not a.gateway.list_egress()
            finally:
                server.should_exit = True
                thread.join(10)
                if thread.is_alive():
                    raise RuntimeError("Temporary Anima did not stop")


if __name__ == "__main__":
    for mode in (False, True):
        with tempfile.TemporaryDirectory(prefix="anima-ui-") as folder, patch.dict(os.environ):
            for name in list(os.environ):
                if name.upper().startswith("ANIMA_"):
                    os.environ.pop(name)
            check(Path(folder), mode)
