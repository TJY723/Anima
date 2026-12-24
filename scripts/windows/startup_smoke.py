"""Exercise the installed Windows tray with a disposable, non-login profile."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx
from endurance import private_environment

GENERAL = "/api/general"
STARTUP = GENERAL + "/startup"


def inspect_fixture(env: dict[str, str], *, older: Path | None = None) -> dict:
    # Read the real WSH shortcut in the fixture. For upgrade testing, point
    # that shortcut at a disposable previous version in the same profile.
    source = r"""
$ErrorActionPreference = "Stop"
$here = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Anima.lnk'
if (-not (Test-Path -LiteralPath $here -PathType Leaf)) { throw 'Missing test shortcut' }
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($here)
if ($env:ANIMA_FIXTURE_PREVIOUS) {
    $link.TargetPath = $env:ANIMA_FIXTURE_PREVIOUS
    $link.WorkingDirectory = [IO.Path]::GetDirectoryName($env:ANIMA_FIXTURE_PREVIOUS)
    $link.IconLocation = $env:ANIMA_FIXTURE_PREVIOUS + ',0'
    $link.Save()
}
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[PSCustomObject]@{target=$link.TargetPath; arguments=$link.Arguments; working=$link.WorkingDirectory} | ConvertTo-Json -Compress
"""
    powershell = Path(env["WINDIR"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run(
        [powershell, "-NoProfile", "-NonInteractive", "-Command", source], check=True, capture_output=True,
        timeout=20, creationflags=subprocess.CREATE_NO_WINDOW,
        env={**env, "ANIMA_FIXTURE_PREVIOUS": str(older or "")},
    )
    return json.loads(result.stdout.decode("utf-8-sig"))


def exercise(setup: Path, home: Path, *, browser=False, screenshots: Path | None = None):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = private_environment(home, port)
    owner = secrets.token_urlsafe()
    env["ANIMA_OWNER_TOKEN"] = owner
    start = Path(env["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Startup"
    programs = Path(env["LOCALAPPDATA"]) / "Programs/Anima"
    assert all(folder.resolve().is_relative_to(home.resolve()) for folder in (start, programs))
    assert env["ANIMA_NO_BROWSER"] == "1"
    assert start.resolve() != (Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Startup").resolve()
    assert not start.exists()
    shortcut = start / "Anima.lnk"

    def invoke(exe: Path, *args: str, wait=True):
        proc = subprocess.Popen([exe, *args], env=env, cwd=home, creationflags=subprocess.CREATE_NO_WINDOW)
        if wait:
            assert proc.wait(120) == 0
        return proc

    with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10, trust_env=False,
                      headers={"X-Anima-Client": "test", "X-Anima-Owner-Token": owner}) as client:
        def ready():
            for _ in range(180):
                try:
                    return client.get("/api/health").raise_for_status().json()
                except httpx.TransportError:
                    time.sleep(0.2)
            raise TimeoutError("Startup timeout")

        def check(want):
            reply = client.get(GENERAL).raise_for_status().json()
            assert reply["host"] == "windows" and reply["startup"] == want, reply["startup"]

        def change(before, after, expected=200):
            reply = client.patch(STARTUP, json={"mode": after, "expected": before})
            assert reply.status_code == expected, reply.status_code
            if expected == 200:
                assert reply.json()["startup"] == after
                check(after)

        def stop():
            invoke(exe, "--exit")
            for _ in range(100):
                with socket.socket() as sock:
                    sock.settimeout(0.2)
                    if sock.connect_ex(("127.0.0.1", port)):
                        time.sleep(0.5)
                        return
                time.sleep(0.2)
            raise TimeoutError("Shutdown timeout")

        invoke(setup)
        [exe] = programs.glob("*/Anima.exe")
        try:
            first = ready()
            check("off")
            assert not shortcut.exists()
            if browser:
                node = shutil.which("node")
                if not node:
                    raise RuntimeError("Install Node and Playwright before requesting the browser check.")
                data = {"port": port, "key": owner, "shots": str(screenshots) if screenshots else ""}
                subprocess.run(
                    [node, Path(__file__).with_suffix(".cjs")], input=json.dumps(data).encode(), check=True, timeout=135
                )
                check("off")
                assert not shortcut.exists()
            change("off", "quiet")
            data = inspect_fixture(env)
            assert Path(data["target"]).samefile(exe) and Path(data["working"]).samefile(exe.parent)
            assert data["arguments"] == "--login-quiet" and list(start.iterdir()) == [shortcut]
            change("off", "window", 409)
            check("quiet")
            stop()
            host = invoke(exe, data["arguments"], wait=False)
            second = ready()
            assert second["generation"] != first["generation"]
            check("quiet")
            invoke(exe, "--login-quiet")
            invoke(exe)
            assert ready()["generation"] == second["generation"]
            print("PASS default off, opt-in, stale update, quiet login and single instance")
            change("quiet", "window")
            assert inspect_fixture(env)["arguments"] == "--login"
            previous = programs / "1.0.0-rc.2/Anima.exe"
            previous.parent.mkdir()
            shutil.copyfile(exe, previous)
            assert Path(inspect_fixture(env, older=previous)["target"]).samefile(previous)
            check("old_window")
            invoke(setup)
            check("window")
            newer = inspect_fixture(env)
            assert Path(newer["target"]).samefile(exe) and newer["arguments"] == "--login"
            stop()
            assert host.wait(10) == 0
            host = invoke(exe, newer["arguments"], wait=False)
            ready()
            check("window")
            change("window", "off")
            assert not list(start.iterdir())
            invoke(setup)
            check("off")
            print("PASS retained setting after upgrade fixture, windowed login, disable and reinstall")
            foreign = b"This is not an Anima shortcut"
            shortcut.write_bytes(foreign)
            check("foreign")
            change("off", "quiet", 409)
            change("window", "off", 409)
            assert shortcut.read_bytes() == foreign
            print("PASS conflicting file kept intact")
        finally:
            stop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("setup", type=Path)
    parser.add_argument("--browser", action="store_true", help="Also drive the packaged WebUI using Playwright")
    parser.add_argument("--screenshots", type=Path, help="New output directory for anonymous WebUI screenshots")
    args = parser.parse_args()
    setup = args.setup.resolve(strict=True)
    if sys.platform != "win32" or not __debug__:
        raise SystemExit("Use Windows with assertions enabled.")
    assert setup.name == "Anima-Setup-x64.exe"
    assert hashlib.sha256(setup.read_bytes()).hexdigest() == setup.with_suffix(".exe.sha256").read_text("ascii").split()[0]
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix="anima-login-") as base:
        exercise(setup, Path(base) / "临时用户 Test", browser=args.browser or bool(args.screenshots),
                 screenshots=args.screenshots)


if __name__ == "__main__":
    main()
