"""Windows desktop host. The tray owns our stdin pipe and the lifetime of the service."""

from __future__ import annotations

import os
import sys
import threading

import uvicorn

from anima.cli import WEBUI_DIR, default_data_dir
from anima.core.errors import InstanceLockedError
from anima.core.instance import Anima
from anima.server.app import create_app
from anima.server.security import OwnerAccess


class DesktopServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        if self.started:
            print("ANIMA_READY", flush=True)


def main(port: int) -> int:
    closed = threading.Event()
    restart = threading.Event()
    # Keep one tray pipe across the hand-off, but never carry over arbitrary browser sessions.
    owner = os.environ.get("ANIMA_OWNER_TOKEN") if os.environ.get("ANIMA_NO_BROWSER") == "1" else None
    access = OwnerAccess(owner)
    server: DesktopServer | None = None

    def watch_parent():
        try:
            for request in sys.stdin.buffer:
                if request.strip() == b"open" and not restart.is_set():
                    print("ANIMA_OPEN " + access.issue_ticket(), flush=True)
        finally:
            closed.set()
            if server:
                server.should_exit = True

    def request_restart():
        restart.set()
        if server:
            server.should_exit = True

    threading.Thread(target=watch_parent, daemon=True).start()
    while not closed.is_set():
        try:
            instance = Anima.open(default_data_dir())
        except InstanceLockedError:
            return 3
        with instance:
            app = create_app(instance, static_dir=WEBUI_DIR, background_worker=True, owner_token=owner,
                             restart_desktop=request_restart, owner_access=access)
            server = DesktopServer(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning",
                                                   access_log=False, server_header=False, proxy_headers=False))
            if closed.is_set():
                break
            restart.clear()
            server.run()
            if not restart.is_set():
                break
            access = app.state.next_access
    return 0


if __name__ == "__main__":
    raise SystemExit(main(int(sys.argv[1])))
