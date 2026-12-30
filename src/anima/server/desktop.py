"""Windows desktop host. The tray owns our stdin pipe and the lifetime of the service."""

from __future__ import annotations

import asyncio
import os
import socket
import sqlite3
import sys
import threading
from datetime import datetime

import uvicorn

from anima.cli import WEBUI_DIR, default_data_dir
from anima.core.errors import InstanceLockedError, PolicyViolation
from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services import backups
from anima.server.app import create_app
from anima.server.preferences import TrayBridge, connections
from anima.server.security import OwnerAccess


class DesktopServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        if self.started:
            print("ANIMA_READY", flush=True)


def main(port: int, *, with_tray: bool = False) -> int:
    # Reserve the endpoint before touching the database, and keep it until the
    # desktop exits. Restoring a snapshot cannot release it to another process.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        if os.name != "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", port))
            listener.listen()
        except OSError:
            return 4
        # Proactor tries to register each duplicate listener with IOCP again
        # on restore (WinError 87). The tray only needs socket-based I/O.
        with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
            return runner.run(_serve(port, listener, with_tray=with_tray))


async def _serve(port: int, listener: socket.socket, *, with_tray: bool = False) -> int:
    closed = threading.Event()
    restart = threading.Event()
    # Keep one tray pipe across the hand-off, but never carry over arbitrary browser sessions.
    owner = os.environ.get("ANIMA_OWNER_TOKEN") if os.environ.get("ANIMA_NO_BROWSER") == "1" else None
    access = OwnerAccess(owner)
    preview = os.environ.get("ANIMA_ISOLATED_PREVIEW") == "1"
    server: DesktopServer | None = None

    def send(line: str) -> None:
        # Startup replies can race a menu click. Write each message as a single line.
        sys.stdout.write(line + "\n")
        sys.stdout.flush()

    tray = TrayBridge(send) if with_tray and not preview else None

    def watch_parent():
        try:
            for raw in sys.stdin.buffer:
                request = raw.strip()
                if tray and request.startswith(b"startup "):
                    tray.receive(request.decode("ascii", errors="replace"))
                elif restart.is_set():
                    continue
                elif request == b"open":
                    send("ANIMA_OPEN " + access.issue_ticket())
                elif with_tray and request == b"settings":
                    send("ANIMA_SETTINGS " + access.issue_ticket())
                elif with_tray and request == b"status":
                    try:
                        counts = connections(instance)
                    except sqlite3.Error:
                        send("ANIMA_BUSY")
                    else:
                        send("ANIMA_LINKS {dsh} {astrbot} {managed}".format(**counts))
        finally:
            closed.set()
            if server:
                server.should_exit = True

    def request_restart():
        restart.set()
        if server:
            server.should_exit = True

    async def offer_way_back() -> None:
        """A library that no longer opens cannot show a page, so the tray asks before anything is touched."""
        state = await asyncio.to_thread(backups.ailing, data)
        copies = backups.way_back(data) if state else []
        if not copies or not with_tray:
            return
        send(f"ANIMA_RESCUE {state} {datetime.fromisoformat(copies[0].at).astimezone():%Y-%m-%dT%H:%M}")
        if (await asyncio.to_thread(sys.stdin.buffer.readline)).strip() == b"rescue":
            done = await asyncio.to_thread(backups.bring_back, data)
            send("ANIMA_RESCUED " + ("yes" if done else "no"))

    data = default_data_dir()
    try:
        await offer_way_back()
    except InstanceLockedError:
        return 3
    watcher = threading.Thread(target=watch_parent, daemon=True)
    while not closed.is_set():
        try:
            instance = Anima.open(data, secret_store=MemorySecretStore() if preview else None)
        except InstanceLockedError:
            return 3
        except (PolicyViolation, OSError):
            return 5
        except sqlite3.DatabaseError:
            return 6
        with instance:
            if watcher.ident is None:
                watcher.start()
            app = create_app(instance, static_dir=WEBUI_DIR, background_worker=True, owner_token=owner,
                             restart_desktop=request_restart, owner_access=access, preview=preview, tray=tray)
            server = DesktopServer(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning",
                                                   access_log=False, server_header=False, proxy_headers=False))
            if closed.is_set():
                break
            restart.clear()
            with listener.dup() as endpoint:
                await server.serve(sockets=[endpoint])
            if not restart.is_set():
                break
            access = app.state.next_access
    return 0


if __name__ == "__main__":
    raise SystemExit(main(int(sys.argv[1]), with_tray=sys.argv[2:] == ["--tray"]))
