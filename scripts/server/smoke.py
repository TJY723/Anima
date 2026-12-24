"""Exercise the local Compose deployment and restore into a separate, disposable volume."""

from __future__ import annotations

import io
import json
import os
import re
import secrets
import socket
import subprocess
import zipfile
from contextlib import contextmanager
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
DOCKER = ["docker"]
SECRET = "X-Anima-Owner-Token"


def docker(*args: str, env: dict | None = None, data: bytes = b"", expect: int = 0) -> bytes:
    proc = subprocess.run(
        [*DOCKER, *args],
        cwd=ROOT,
        env=env,
        input=data,
        capture_output=True,
        timeout=600,
    )
    if proc.returncode != expect:
        # stdout can contain a live code, stderr is intentionally limited to diagnostics.
        tail = proc.stderr.decode("utf8", "replace")[-1400:] if "pair" not in args else ""
        raise RuntimeError(f"Docker command returned {proc.returncode} instead of {expect}. {tail}")
    return proc.stdout


@contextmanager
def isolated(offline: Path | None = None):
    name = "anima-check-" + secrets.token_hex(8)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, ANIMA_PORT=str(port), COMPOSE_DISABLE_ENV_FILE="1")
    manifest = str(offline / "compose.yaml") if offline else "compose.yaml"
    args = ["compose", "-f", manifest, "-p", name]

    def compose(*action, **kwargs):
        return docker(*args, *action, env=env, **kwargs)

    assert not docker("volume", "ls", "-q", "--filter", f"name=^{name}_memory$")
    assert not compose("ps", "-aq")
    cfg = json.loads(compose("config", "--format", "json"))
    assert set(cfg["services"]) == {"anima"} and cfg["volumes"]["memory"]["name"] == name + "_memory"
    app = cfg["services"]["anima"]
    assert app["read_only"] and app["cap_drop"] == ["ALL"]
    [binding] = app["ports"]
    assert binding["host_ip"] == "127.0.0.1" and str(binding["published"]) == str(port)
    if offline:
        assert app["pull_policy"] == "never" and "build" not in app
        expected = (offline / "deploy/image-id.txt").read_text("ascii").strip()
        actual = docker("image", "inspect", "--format", "{{.Id}}", app["image"]).decode().strip()
        if actual != expected:
            raise RuntimeError("Load the matching offline image before running this test.")
    try:
        if not offline:
            compose("build")
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=15) as client:
            yield compose, client
    finally:
        # Only the random test project and its own test volume are removed.
        compose("down", "--volumes")


def pair(compose, c):
    code = compose("exec", "-T", "anima", "pair").decode().strip()
    assert re.fullmatch("[A-Za-z0-9_-]{43}", code)
    login = {SECRET: code, "X-Anima-Client": "local-smoke", "Origin": str(c.base_url).rstrip("/")}
    result = c.post("/api/access/login", headers=login)
    assert result.status_code == 200
    assert c.post("/api/access/login", headers=login).status_code == 401
    session = result.json()["session"]
    assert session != code
    logs = compose("logs", "--no-color")
    assert code.encode() not in logs and session.encode() not in logs
    return {SECRET: session}


def start(compose, c):
    compose("up", "-d", "--no-build", "--force-recreate", "--wait", "--wait-timeout", "90")
    assert c.get("/api/health").json()["remote_mode"]
    assert c.get("/api/overview").status_code == 401
    assert c.get("/").is_success and "Anima" in c.get("/").text
    assert compose("exec", "-T", "anima", "id", "-u").strip() == b"10001"
    return compose("ps", "-q", "anima").strip()


def export_sample():
    with isolated() as (compose, c):
        first = start(compose, c)
        h = pair(compose, c)
        assert c.get("/api/vessels/detect", headers=h).json() == []
        view = c.get("/api/overview", headers=h).json()
        assert not view["stats"]["memories"]
        sample = "偏好演示 " + secrets.token_hex(8)
        row = c.post(
            "/api/memories",
            headers=h,
            json={
                "namespace_id": view["global_namespace_id"],
                "content": sample,
            },
        )
        assert row.status_code == 201
        aid = c.post("/api/agents", headers=h, json={"name": "Example", "platform": "custom"}).json()["id"]
        key = c.post(f"/api/agents/{aid}/tokens", headers=h, json={}).json()["token"]
        token = {"Authorization": f"Bearer {key}"}
        assert c.post("/api/v1/recall", headers=token, json={"query": sample}).is_success
        assert c.get("/api/archive/backup", headers=token).status_code == 401
        snapshot = c.get("/api/archive/backup", headers=h).raise_for_status().content
        assert zipfile.is_zipfile(io.BytesIO(snapshot)) and sample.encode() not in compose("logs")
        assert first and first != start(compose, c)
        assert c.get("/api/overview", headers=h).status_code == 401
        read = "/api/memories/" + row.json()["id"]
        assert c.get(read, headers=pair(compose, c)).json()["content"] == sample
        assert c.post("/api/v1/recall", headers=token, json={"query": sample}).is_success
        print("PASS loopback, unprivileged container, one-use pairing, backup, restart and app permissions", flush=True)
        return snapshot, token, read, sample


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled.")
    ctx = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if not ctx.startswith(("unix://", "npipe://")) or os.environ.get("DOCKER_HOST"):
        raise SystemExit("Run with a local Linux Docker engine. Remote targets are not used.")
    assert docker("version", "--format", "{{.Server.Os}}").strip() == b"linux"
    snapshot, token, read, sample = export_sample()
    with isolated() as (compose, c):
        restore = ("run", "--rm", "-T", "--no-deps", "anima", "restore-anima")
        compose(*restore, data=b"bad zip", expect=1)
        compose(*restore, data=snapshot)
        compose(*restore, data=snapshot, expect=2)
        start(compose, c)
        assert c.get(read, headers=pair(compose, c)).json()["content"] == sample
        assert c.post("/api/v1/recall", headers=token, json={"query": sample}).status_code == 401
        print("PASS corrupt backup refused, fresh-volume restore, overwrite refused and old token invalidated")


if __name__ == "__main__":
    main()
