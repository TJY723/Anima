"""Verify that the trial and normal install coexist in a temporary Windows profile."""

from __future__ import annotations

import argparse
import hashlib
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
from contextlib import ExitStack
from pathlib import Path

import httpx
from endurance import private_environment


def run(setup: Path, preview_setup: Path, home: Path):
    version = tomllib.loads((Path(__file__).resolve().parents[2] / "pyproject.toml").read_text("utf8"))["project"][
        "version"
    ]
    folder = version.replace("rc", "-rc.")
    with socket.socket() as a, socket.socket() as b:
        for stream in (a, b):
            stream.bind(("127.0.0.1", 0))
        normal_port, trial_port = a.getsockname()[1], b.getsockname()[1]
    env = private_environment(home, normal_port)
    env["CODEX_HOME"] = str(home / ".codex")
    env["ANIMA_PREVIEW_PORT"] = str(trial_port)
    normal_token, trial_token = secrets.token_urlsafe(), secrets.token_urlsafe()
    local = Path(env["LOCALAPPDATA"])
    normal_exe = local / "Programs/Anima" / folder / "Anima.exe"
    trial_exe = local / "AnimaPreview/Programs" / folder / "Anima.exe"
    trial_data = local / "AnimaPreview/Profiles" / folder
    shortcut = Path(env["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Anima.lnk"
    config = home / ".codex/config.toml"
    config.parent.mkdir()
    config.write_bytes(b"# independent profile\n")

    def launch(cmd, *args, trial=False):
        private = {**env, "ANIMA_OWNER_TOKEN": trial_token if trial else normal_token}
        subprocess.run(
            [cmd, *args], cwd=home, env=private, check=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=120
        )

    def stop(exe, client):
        if not exe.is_file():
            return
        launch(exe, "--exit")
        for _ in range(100):
            try:
                client.get("/api/health", timeout=1)
            except httpx.TransportError:
                time.sleep(0.4)
                return
            time.sleep(0.15)
        raise TimeoutError("Desktop did not stop")

    def ready(client, preview):
        for _ in range(220):
            try:
                state = client.get("/api/overview").raise_for_status().json()
                assert state["preview_mode"] is preview
                expected = trial_data if preview else Path(env["ANIMA_DATA"])
                assert Path(state["data_dir"]).resolve() == expected.resolve()
                return state
            except httpx.TransportError:
                time.sleep(0.25)
        raise TimeoutError("Desktop did not start")

    def remember(client, overview, marker):
        client.post(
            "/api/memories", json={"namespace_id": overview["global_namespace_id"], "content": marker}
        ).raise_for_status()

    def data(client):
        return [i["content"] for i in client.get("/api/memories/feed").raise_for_status().json()["items"]]

    with ExitStack() as stack:

        def connect(port, token):
            return stack.enter_context(
                httpx.Client(
                    base_url=f"http://127.0.0.1:{port}",
                    trust_env=False,
                    timeout=10,
                    headers={"X-Anima-Client": "test", "X-Anima-Owner-Token": token},
                )
            )

        normal = connect(normal_port, normal_token)
        trial = connect(trial_port, trial_token)
        try:
            launch(setup)
            primary = ready(normal, False)
            remember(normal, primary, "original library")
            generation = normal.get("/api/health").json()["generation"]
            original = shortcut.read_bytes()
            launch(preview_setup, trial=True)
            preview = ready(trial, True)
            launch(setup, "--preview", trial=True)
            assert ready(trial, True)["owner_id"] == preview["owner_id"]
            assert primary["owner_id"] != preview["owner_id"] and data(trial) == []
            assert trial.get("/api/overview", headers={"X-Anima-Owner-Token": normal_token}).status_code == 401
            assert trial.get("/api/vessels/detect").json() == []
            assert trial.get("/api/general").json()["startup"] == "unsupported"
            assert trial.patch("/api/general/startup", json={"mode": "quiet", "expected": "off"}).status_code == 403
            assert normal.get("/api/general").json()["startup"] == "off"
            assert not (shortcut.parent / "Startup/Anima.lnk").exists()
            assert trial.post("/api/vessels/codex/infuse", json={"server_url": str(trial.base_url)}).status_code == 403
            assert trial.get("/api/models/config").json()["secret_backend"] == "memory"
            trial.post(
                "/api/models/providers",
                json={
                    "name": "Test",
                    "kind": "openai_compatible",
                    "api_key": "sample-placeholder",
                    "base_url": "https://demo.invalid",
                },
            ).raise_for_status()
            assert trial.get("/api/models/config").json()["providers"][0]["has_api_key"]
            remember(trial, preview, "trial library")
            assert data(trial) == ["trial library"] and data(normal) == ["original library"]
            assert normal.get("/api/models/config").json()["providers"] == []
            assert not (trial_data / ".secrets.json").exists()
            stop(trial_exe, trial)

            # Directly launching the installed trial must not require the flag.
            with subprocess.Popen(
                [trial_exe],
                env={**env, "ANIMA_OWNER_TOKEN": trial_token},
                cwd=home,
                creationflags=subprocess.CREATE_NO_WINDOW,
            ) as process:
                try:
                    assert ready(trial, True)["owner_id"] == preview["owner_id"]
                    assert data(trial) == ["trial library"]
                    assert not trial.get("/api/models/config").json()["providers"][0]["has_api_key"]
                finally:
                    stop(trial_exe, trial)
                    process.wait(timeout=20)
            assert normal.get("/api/health").json()["generation"] == generation
            assert config.read_bytes() == b"# independent profile\n"
            assert shortcut.read_bytes() == original and not list(home.rglob("*.anima.bak"))
            assert data(normal) == ["original library"]
            print("PASS separate database, client config, shortcut, process, memory-only test key and direct reopen")
        finally:
            stop(trial_exe, trial)
            stop(normal_exe, normal)


if __name__ == "__main__":
    if os.name != "nt" or not __debug__:
        sys.exit("Use Windows with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("setup", type=Path)
    args = parser.parse_args()
    installer = args.setup.resolve(strict=True)
    preview = installer.with_name("Anima-Preview-x64.exe").resolve(strict=True)
    for setup in [installer, preview]:
        with setup.open("rb") as file:
            print(setup.name, "SHA-256", hashlib.file_digest(file, "sha256").hexdigest(), flush=True)
    with tempfile.TemporaryDirectory(prefix="anima-preview-") as path:
        run(installer, preview, Path(path) / "Preview Test")
