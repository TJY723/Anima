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


class DesktopServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        if self.started:
            print("ANIMA_READY", flush=True)


def main(port: int) -> int:
    try:
        instance = Anima.open(default_data_dir())
    except InstanceLockedError:
        return 3
    with instance:
        # Headless installations can inject an owner secret through the parent environment.
        owner = os.environ.get("ANIMA_OWNER_TOKEN") if os.environ.get("ANIMA_NO_BROWSER") == "1" else None
        app = create_app(instance, static_dir=WEBUI_DIR, background_worker=True, owner_token=owner)
        server = DesktopServer(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning",
                                               access_log=False, server_header=False, proxy_headers=False))

        def watch_parent():
            try:
                for request in sys.stdin.buffer:
                    if request.strip() == b"open":
                        # stdout is the private, redirected pipe to the tray, never a log.
                        print("ANIMA_OPEN " + app.state.access.issue_ticket(), flush=True)
            finally:
                server.should_exit = True

        threading.Thread(target=watch_parent, daemon=True).start()
        server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(int(sys.argv[1])))
