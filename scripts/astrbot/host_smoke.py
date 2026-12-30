"""Load the actual ZIP in AstrBot under a new root. No running bot, model or real account is used."""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import zipfile
from contextlib import contextmanager
from pathlib import Path

import httpx
import uvicorn

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.astrbot import AstrBotLinks, Grant
from anima.server.app import create_app

HERE = Path(__file__).resolve().parent
NAME = "astrbot_plugin_anima"


@contextmanager
def server(a: Anima):
    api = create_app(a, owner_token=secrets.token_urlsafe(), allow_remote=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        config = uvicorn.Config(api, log_level="warning", access_log=False, proxy_headers=False)
        host = uvicorn.Server(config)
        task = threading.Thread(target=host.run, kwargs={"sockets": [sock]}, daemon=True)
        task.start()
        try:
            for _ in range(200):
                if host.started:
                    break
                time.sleep(0.05)
            assert host.started
            yield f"http://127.0.0.1:{port}"
        finally:
            host.should_exit = True
            task.join(15)
            assert not task.is_alive()


def host_environment(root: Path) -> dict[str, str]:
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "SYSTEMROOT",
            "WINDIR",
            "SYSTEMDRIVE",
            "COMSPEC",
            "PATHEXT",
            "PROGRAMFILES",
            "PROGRAMFILES(X86)",
            "PROGRAMW6432",
            "NUMBER_OF_PROCESSORS",
            "PROCESSOR_ARCHITECTURE",
        }
    }
    tmp = root / "temp"
    tmp.mkdir()
    home = str(root)
    env.update(
        ASTRBOT_ROOT=home,
        HOME=home,
        USERPROFILE=home,
        APPDATA=str(root / "Roaming"),
        LOCALAPPDATA=str(root / "Local"),
        TMPDIR=str(tmp),
        TEMP=str(tmp),
        TMP=str(tmp),
        ASTRBOT_DASHBOARD_INITIAL_PASSWORD=secrets.token_urlsafe(24),
        NO_PROXY="localhost,127.0.0.1",
        PATH=os.defpath,
        NO_COLOR="1",
    )
    return env


def exercise(root: Path, python: Path, astrbot: Path, archive: Path, payload: dict, revoke) -> dict:
    folder = root / "host"
    folder.mkdir()
    (folder / "data/plugins").mkdir(parents=True)
    (folder / "data/__init__.py").touch()
    (folder / "data/plugins/__init__.py").touch()
    (folder / "data/config").mkdir()
    # AstrBot consumes the input archive. Never pass the distributor's original.
    shutil.copyfile(archive, folder / "fixture.zip")
    env = host_environment(folder)
    script = HERE / "host_fixture.py"
    with (
        tempfile.TemporaryFile() as logs,
        subprocess.Popen(
            [str(python), "-I", "-B", "-X", "utf8", str(script), str(astrbot)],
            env=env,
            cwd=folder,
            stdin=subprocess.PIPE,
            stdout=logs,
            stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ) as proc,
    ):
        assert proc.stdin
        proc.stdin.write(json.dumps(payload).encode())
        proc.stdin.close()
        until = time.monotonic() + 160
        signaled = False
        while proc.poll() is None:
            if not signaled and (folder / "ready").is_file():
                revoke()
                signaled = True
                (folder / "revoked").touch()
            if time.monotonic() > until:
                proc.terminate()
                raise TimeoutError("Isolated plugin host did not exit")
            time.sleep(0.1)
        logs.seek(0)
        raw = logs.read()
        if proc.returncode:
            # No user data, key material, directory names or returned message bodies in diagnostics.
            trace = re.findall(rb'File "[^"\n]*?([^/\\"]+\.py)", line (\d+)', raw)
            types = re.findall(rb"(?m)^([\w.]+(?:Error|Exception))", raw)
            raise RuntimeError(f"Host exit {proc.returncode}. Types {types[-4:]}. Trace {trace[-9:]}")
        assert signaled
        assert not re.search(rb"(?:anb_|abp_|anm_)[A-Za-z0-9_-]{28,}", raw)
        return json.loads((folder / "summary.json").read_text("utf8"))


def main():
    if not __debug__:
        raise SystemExit("Use Python with assertions enabled.")
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    cli.add_argument("--astrbot", required=True, type=Path, help="Existing AstrBot source root, read only")
    cli.add_argument("--python", type=Path, required=True, help="AstrBot's installed Python")
    args = cli.parse_args()
    astrbot = args.astrbot.resolve(strict=True)
    archive = args.archive.resolve(strict=True)
    assert (astrbot / "astrbot/__init__.py").is_file()
    with zipfile.ZipFile(archive) as z:
        # Only run the local source being reviewed, with no dependency installation.
        source = HERE.parents[1] / "adapters/astrbot" / NAME
        expected = {f"{NAME}/{p.relative_to(source).as_posix()}": p for p in source.rglob("*")
                    if p.is_file() and not p.name.startswith(".") and "__pycache__" not in p.parts}
        assert len(z.namelist()) == len(expected) and set(z.namelist()) == set(expected)
        assert all(z.read(name) == path.read_bytes() for name, path in expected.items())

    def no_model(request: httpx.Request):
        raise AssertionError("Unexpected outbound model request")

    with tempfile.TemporaryDirectory(prefix="anima-host-") as work:
        root = Path(work)
        with Anima.open(
            root / "memory", secret_store=MemorySecretStore(), transport=httpx.MockTransport(no_model)
        ) as a:
            soul = a.characters.create("星舟", share_global=True)
            friend = a.people.save("访客")["id"]
            personal = "湖水标记-" + secrets.token_hex(6)
            a.memories.add(a.owner_id, a.global_namespace_id, personal, pinned=True)
            links = AstrBotLinks(a)
            grants = []
            for platform, bot in (("qq", "demo-qq"), ("wechat", "demo-wx")):
                own = a.people.link(a.owner_id, platform, "00123")["id"]
                other = a.people.link(friend, platform, "00456")["id"]
                grant = Grant(soul_id=soul, adapter_id=bot, account_ids=[own, other], mode="both")
                grants.append(links.create(grant, pair=True))
            with server(a) as url:
                payload = dict(url=url, personal=personal, codes=[x["token"] for x in grants])

                def revoke():
                    for link in grants:
                        a.agents.revoke_token(link["id"])

                result = exercise(root, args.python.absolute(), astrbot, archive, payload, revoke)
            assert not links.list_active()
            assert a.events.count() == 8, a.events.count()
            assert a.relationships.get(a.owner_id, soul)["messages"] == 3
            assert a.relationships.get(friend, soul)["messages"] == 1
            assert not a.gateway.list_egress()
            assert all(personal not in e[0] for e in a.db.query("SELECT content FROM raw_events"))
            print(json.dumps(dict(result, events=8, model_requests=0), indent=2))


if __name__ == "__main__":
    main()
