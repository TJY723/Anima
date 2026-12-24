"""Round-trip a fictitious library through two Windows installs and an offline Linux archive.

Use only trusted, checksum-verified release files. Run from the repository root with
a local Docker engine. No real application profile, bot, or model service is involved.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import io
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import contextmanager
from pathlib import Path

import httpx
from distribution_smoke import unpack
from smoke import SECRET, docker, pair, start

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "windows"))
from endurance import desktop, install, private_environment  # noqa: E402


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def client(port: int) -> httpx.Client:
    return httpx.Client(
        base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=20, headers={"X-Anima-Client": "transfer"}
    )


def verify(path: Path):
    expected = path.with_suffix(".exe.sha256").read_text("ascii").split()[0]
    if path.suffix.lower() != ".exe" or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError("Installer checksum mismatch")


@contextmanager
def original(installer: Path, home: Path):
    port = free_port()
    env = private_environment(home, port)
    env["ANIMA_OWNER_TOKEN"] = secrets.token_urlsafe(40)
    local = Path(env["LOCALAPPDATA"])
    folder = local / "Programs/Anima"
    options = dict(env=env, cwd=home, creationflags=subprocess.CREATE_NO_WINDOW, check=True, timeout=120)
    with client(port) as c:
        try:
            subprocess.run([installer], **options)
            for _ in range(200):
                try:
                    h = {SECRET: env["ANIMA_OWNER_TOKEN"]}
                    view = c.get("/api/overview", headers=h).raise_for_status().json()
                    assert Path(view["data_dir"]).resolve() == (local / "Anima").resolve()
                    version = c.get("/api/health").json()["version"]
                    assert (folder / version.replace("rc", "-rc.") / "Anima.exe").is_file()
                    print("Isolated source", version, flush=True)
                    break
                except httpx.ConnectError:
                    time.sleep(0.25)
            else:
                raise TimeoutError("Source service not ready")
            yield c, h
        finally:
            for exe in folder.glob("*/Anima.exe"):
                subprocess.run([exe, "--exit"], **options)
            for _ in range(100):
                try:
                    c.get("/api/health", timeout=1)
                except httpx.TransportError:
                    time.sleep(0.5)
                    break
                time.sleep(0.25)
            else:
                raise TimeoutError("Source service still running")


@contextmanager
def server(directory: Path, archive: bytes):
    project = "anima-transfer-" + secrets.token_hex(8)
    port = free_port()
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("ANIMA_", "COMPOSE_"))}
    env.update(COMPOSE_DISABLE_ENV_FILE="1", ANIMA_PORT=str(port))
    args = ("compose", "-p", project, "-f", str(directory / "compose.yaml"))

    def compose(*action, **kw):
        return docker(*args, *action, env=env, **kw)

    assert not compose("ps", "-aq")
    assert not docker("volume", "ls", "-q", "--filter", f"name=^{project}_memory$")
    cfg = json.loads(compose("config", "--format", "json"))
    assert cfg["volumes"]["memory"]["name"] == project + "_memory"
    app = cfg["services"]["anima"]
    assert app["pull_policy"] == "never" and app["ports"][0]["host_ip"] == "127.0.0.1"
    expected = (directory / "deploy/image-id.txt").read_text("ascii").strip()
    assert docker("image", "inspect", "--format", "{{.Id}}", app["image"]).decode().strip() == expected
    try:
        command = ("run", "--rm", "-T", "--no-deps", "anima", "restore-anima")
        compose(*command, data=archive)
        compose(*command, data=archive, expect=2)
        with client(port) as c:
            start(compose, c)
            yield c, pair(compose, c)
    finally:
        compose("down", "--volumes")


def api(c, owner):
    def send(path, method="GET", **body):
        return (
            c.request(method, "/api/" + path, headers=owner, json=body if method != "GET" else None)
            .raise_for_status()
            .json()
        )

    return send


def snapshot(c, h, attachment):
    data = c.get("/api/archive/backup", headers=h).raise_for_status().content
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        meta = json.loads(z.read("manifest.json"))
        [path] = [n for n in z.namelist() if n.startswith("files/") and not n.endswith("/")]
        assert z.read(path) == attachment.encode()
        assert meta["checksums"][path] == hashlib.sha256(attachment.encode()).hexdigest()
        return data, meta


def round_trip(old, new, server_dir, folder):
    example = "我喜欢先看一个例子 " + secrets.token_hex(6)
    attachment = "# 潮汐笔记\n样本编号 " + secrets.token_hex(6)
    with original(old, folder / "旧库 Sample") as (c, h):
        send = api(c, h)
        view = send("overview")
        assert not view["stats"]["memories"]
        soul = send("characters", "POST", name="星舟", preset="full_soul", share_global=True)["id"]
        memo = send("memories", "POST", namespace_id=view["global_namespace_id"], content=example, pinned=True)["id"]
        collection = send("knowledge/collections", "POST", title="说明")["id"]
        doc = send("knowledge/documents", "POST", title="潮汐", content=attachment, collection_ids=[collection])["id"]
        ids = []
        guest = send("people", "POST", name="友人")["id"]
        for person, sender, name in ((view["owner_id"], "00123", "主理人"), (guest, "00456", "小船")):
            path = f"people/{person}/"
            ids.append(send(path + "accounts", "POST", platform="qq", external_id=sender, confirmed=True)["id"])
            send(path + "addresses/" + soul, "PUT", dm=name)
        aid = send("agents", "POST", name="Example", platform="custom")["id"]
        app = send(f"agents/{aid}/tokens", "POST")["token"]
        project = send("namespaces/projects", "POST", title="潮汐调查")["id"]
        task = send(f"projects/{project}/tasks", "POST", title="取样", progress=35, requirements="保留编号")
        win, source_meta = snapshot(c, h, attachment)
        with zipfile.ZipFile(io.BytesIO(win)) as backup:
            assert app.encode() not in backup.read("anima.db")
        print("PASS desktop export, attachment and synthetic profiles", flush=True)

    def check(send, progress):
        assert send("memories/" + memo)["content"] == example
        assert send("knowledge/documents/" + doc)["title"] == "潮汐"
        [row] = send("projects/" + project)["tasks"]
        assert row["id"] == task["id"] and row["progress"] == progress and row["requirements"] == "保留编号"
        assert not send("astrbot/links")
        assert not send("overview")["dreaming"]["configured"]

    def check_auth(c, token, status):
        h = {"Authorization": "Bearer " + token}
        assert c.get("/api/v1/astrbot/status", headers=h).status_code == status

    with server(server_dir, win) as (c, h):
        send = api(c, h)
        check(send, 35)
        assert c.post("/mcp", headers={"Authorization": "Bearer " + app}, json={}).status_code == 401
        send(f"projects/{project}/tasks/{task['id']}", "PATCH", revision=task["revision"], progress=67)
        grant = dict(soul_id=soul, adapter_id="demo", account_ids=ids, mode="both")
        key = send("astrbot/links", "POST", **grant)["token"]
        check_auth(c, key, 200)
        bearer = {"Authorization": "Bearer " + key}
        for sender, known in [("00123", "主理人"), ("00456", "小船")]:
            tag = hmac.digest(key.encode(), f"qq\ndemo\n{sender}".encode(), "sha256").hex()
            data = dict(platform="qq", audience="dm", adapter_id="demo", sender_tag=tag, message="举例说明潮汐")
            reference = c.post("/api/v1/astrbot/recall", json=data, headers=bearer).raise_for_status().json()["context"]
            assert known in reference and (example in reference) == (sender == "00123")
            data.update(message_id="1", conversation_id="abc", reply="这是一个例子。")
            c.post("/api/v1/astrbot/capture", json=data, headers=bearer).raise_for_status()
        linux, exported = snapshot(c, h, attachment)
        assert exported["instance_id"] != source_meta["instance_id"] and exported["counts"]["events"] == 4
        print(
            "PASS Linux restore, overwrite denied, project edit, old token rejected, owner and friend isolated",
            flush=True,
        )

    port = free_port()
    env = private_environment(folder / "新库 Sample", port)
    with client(port) as c:
        runtime = install(new, env, c)
        with desktop(runtime, env, c) as unlock:
            h = unlock()
            send = api(c, h)
            upload = c.post("/api/uploads", params={"filename": "library.zip"}, headers=h, content=linux)
            plan = send("archive/restore/preview", "POST", upload_id=upload.raise_for_status().json()["upload_id"])
            assert plan["sha256"] == hashlib.sha256(linux).hexdigest() and plan["counts"]["events"] == 4
            result = send("archive/restore/confirm", "POST", preview_id=plan["preview_id"], confirm=True)
            assert result["auto_restart"]
            for _ in range(180):
                try:
                    if c.get("/api/health", timeout=1).json().get("generation") == result["generation"]:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(0.25)
            else:
                raise TimeoutError("Desktop failed to restart after restore")
            assert c.get("/api/overview", headers=h).status_code == 401
            # The restored UI exchanges its one-use ticket after the next service generation starts.
            ticket = {"ticket": result["ticket"]}
            session = c.post("/api/access/exchange", json=ticket).raise_for_status().json()["session"]
            assert c.post("/api/access/exchange", json=ticket).status_code == 401
            h = {SECRET: session}
            send = api(c, h)
            check(send, 67)
            check_auth(c, key, 401)
            assert send("archive/restore")["state"] == "complete"
            assert send("overview")["stats"]["events"] == 4
            for person in (view["owner_id"], guest):
                assert send(f"people/{person}/relationships/{soul}")["messages"] == 1
            fresh = send("astrbot/links", "POST", **grant)["token"]
            check_auth(c, fresh, 200)
            _, final = snapshot(c, h, attachment)
            assert final["instance_id"] not in (source_meta["instance_id"], exported["instance_id"])
            print("PASS Windows restore, attachment, project 35 -> 67, 4 events, new instance and fresh grant")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("windows", type=Path)
    cli.add_argument("offline_zip", type=Path, help="Run the bundle's --load-only step first.")
    cli.add_argument("--previous", type=Path)
    args = cli.parse_args()
    if sys.platform != "win32" or not __debug__:
        raise SystemExit("Requires Windows with assertions enabled.")
    host = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if os.environ.get("DOCKER_HOST") or not host.startswith("npipe://"):
        raise SystemExit("Only a local Linux engine on Windows is supported.")
    old = (args.previous or args.windows).resolve(strict=True)
    new = args.windows.resolve(strict=True)
    for file in {old, new}:
        verify(file)
    with tempfile.TemporaryDirectory(prefix="anima-transfer-") as temp:
        folder = Path(temp).resolve()
        extracted = unpack(args.offline_zip.resolve(strict=True), folder)
        round_trip(old, new, extracted, folder)


if __name__ == "__main__":
    main()
