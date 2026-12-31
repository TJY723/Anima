"""Start an Anima package in a new local Compose project, from the ZIP as delivered.

Only run this on a package and checksum you built or obtained from a trusted source.
The checksum detects corruption. It does not establish the identity of the publisher.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

import httpx
from smoke import SECRET, docker, pair


def unpack(source: Path, folder: Path) -> Path:
    with source.open("rb") as file:
        expected = hashlib.file_digest(file, "sha256").hexdigest()
    if expected != source.with_suffix(".zip.sha256").read_text("ascii").split()[0]:
        raise ValueError("Invalid checksum")
    with zipfile.ZipFile(source) as z:
        seen = set()
        for item in z.infolist():
            path = item.filename
            if not path.startswith("anima-server/") or any(p in ("", ".", "..") for p in path.split("/")):
                raise ValueError("Invalid member path")
            if "\\" in path or ":" in path or path.casefold() in seen or item.external_attr >> 28 == 10:
                raise ValueError("Unexpected link, duplicate or drive")
            if not (folder / path).resolve().is_relative_to(folder):
                raise ValueError("Unexpected path")
            seen.add(path.casefold())
        if sum(item.file_size for item in z.infolist()) > 512 * 1024**2 or z.testzip():
            raise ValueError("Unexpected size or CRC")
        z.extractall(folder)
    print("Verified", len(seen), "members", expected, flush=True)
    return folder / "anima-server"


def verify(directory: Path) -> None:
    name = "anima-bundle-" + secrets.token_hex(8)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    sh = shutil.which("sh")
    if os.name == "nt" and shutil.which("git"):
        git_shell = Path(shutil.which("git")).parents[1] / "bin/sh.exe"
        if git_shell.is_file():
            sh = str(git_shell)
    if not sh:
        raise RuntimeError("A POSIX shell is required.")
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("COMPOSE_", "ANIMA_"))}
    env.update(COMPOSE_PROJECT_NAME=name, ANIMA_PORT=str(port), COMPOSE_DISABLE_ENV_FILE="1")
    manifest = str(directory / "compose.yaml")
    offline = (directory / "image.tar").exists()

    def compose(*args):
        return docker("compose", "-f", manifest, "-p", name, *args, env=env)

    def launch(*args, corrupt=False):
        proc = subprocess.run(
            [sh, "deploy/start-server.sh", *args],
            env=env,
            cwd=directory,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=900,
        )
        if corrupt:
            assert proc.returncode != 0 and not compose("ps", "-aq")
        elif proc.returncode or re.search(rb"(?m)^[\w-]{43}\r?$", proc.stdout):
            raise RuntimeError(f"Startup failed or printed a code. Exit {proc.returncode}. Inspect the deployment.")
        elif "--load-only" not in args:
            assert f"http://127.0.0.1:{port}/".encode() in proc.stdout

    assert not docker("volume", "ls", "-q", "--filter", f"name=^{name}_memory$")
    assert not compose("ps", "-aq")
    cfg = json.loads(compose("config", "--format", "json"))
    assert set(cfg["services"]) == {"anima"} and cfg["volumes"]["memory"]["name"] == name + "_memory"
    app = cfg["services"]["anima"]
    assert app["read_only"] and app.get("user", "10001:10001") == "10001:10001"
    assert app["ports"][0]["host_ip"] == "127.0.0.1" and str(app["ports"][0]["published"]) == str(port)
    assert app["volumes"][0]["type"] == "volume" and app["volumes"][0]["source"] == "memory"
    try:
        if offline:
            assert "build" not in app and app["pull_policy"] == "never"
            checksum = directory / "image.tar.sha256"
            original = checksum.read_bytes()
            checksum.write_text("0" * 64 + "  image.tar\n", encoding="ascii")
            launch(corrupt=True)
            checksum.write_bytes(original)
            print("PASS corrupt image digest refused before starting", flush=True)
        else:
            assert "build" in app
        started = time.monotonic()
        launch("--load-only")
        assert not compose("ps", "-aq")
        prepared = time.monotonic()
        launch()
        launched = time.monotonic()
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=15) as client:
            assert client.get("/").status_code == 200
            health = client.get("/api/health").raise_for_status().json()
            assert health["remote_mode"]
            expected = (directory / "VERSION.txt").read_text("ascii").splitlines()[0].split()[1]
            assert health["version"].replace("rc", "-rc.") == expected
            h = pair(compose, client)
            assert h[SECRET]
            general = client.get("/api/general", headers=h).raise_for_status().json()
            assert general["host"] == "server" and general["startup"] == "unsupported"
            result = client.patch("/api/general/startup", headers={**h, "X-Anima-Client": "local-smoke"},
                                  json={"mode": "quiet", "expected": "off"})
            assert result.status_code == 403
            print("PASS server status, Windows startup settings unavailable")
            package = client.get("/api/dsh/package", headers=h).raise_for_status().json()
            assert package["local_path"] is None and package["version"] == expected
            artifact = client.get("/api/dsh/package/download", headers=h).raise_for_status()
            assert package["filename"] in artifact.headers["Content-Disposition"]
            assert hashlib.sha256(artifact.content).hexdigest() == package["sha256"]
            print("PASS paired DSH download", package["sha256"], flush=True)
            plugin = client.get("/api/astrbot/package", headers=h).raise_for_status().json()
            bundle = client.get("/api/astrbot/package/download", headers=h).raise_for_status()
            assert plugin["filename"] in bundle.headers["Content-Disposition"]
            assert hashlib.sha256(bundle.content).hexdigest() == plugin["sha256"]
            with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
                assert archive.testzip() is None
                assert "astrbot_plugin_anima/views/home/index.html" in archive.namelist()
            print("PASS paired AstrBot download", plugin["sha256"], flush=True)
            overview = client.get("/api/overview", headers=h).raise_for_status().json()
            assert not overview["preview_mode"]
            assert not overview["stats"]["memories"] and not overview["stats"]["events"]
            assert compose("exec", "-T", "anima", "id", "-u").strip() == b"10001"
            if offline:
                image_id = (directory / "deploy/image-id.txt").read_text("ascii").strip()
                cid = compose("ps", "-q", "anima").decode().strip()
                assert docker("inspect", "--format", "{{.Image}}", cid).decode().strip() == image_id
            print(
                "PASS",
                "offline" if offline else "source",
                "prepare",
                round(prepared - started, 2),
                "start",
                round(launched - prepared, 2),
                "seconds, UI, one-time pairing, empty library and non-root user",
            )
    finally:
        compose("down", "--volumes")


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled.")
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("zip", type=Path)
    args = cli.parse_args()
    ctx = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if not ctx.startswith(("unix://", "npipe://")) or os.environ.get("DOCKER_HOST"):
        raise SystemExit("Only a local Linux Docker engine is supported.")
    with tempfile.TemporaryDirectory(prefix="anima-distribution-") as temp:
        verify(unpack(args.zip, Path(temp).resolve()))


if __name__ == "__main__":
    main()
