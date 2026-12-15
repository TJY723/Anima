"""Exercise an installer in an isolated per-process profile without a model or a browser."""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.request
from pathlib import Path


def smoke(setup: Path, base: Path):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    root = f"http://127.0.0.1:{port}"
    home = base / "Sample User"
    local = home / "AppData/Local"
    roaming = home / "AppData/Roaming"
    codex = home / ".codex"
    codex.mkdir(parents=True)
    config = codex / "config.toml"
    config.write_text("# keep\n", encoding="utf8")
    safe = {k: v for k, v in os.environ.items() if not k.upper().startswith(
        ("ANIMA_", "PYTHON", "CODEX_", "OPENAI_", "ANTHROPIC_", "GITHUB_", "VIRTUAL_ENV"))}
    windows = Path(os.environ["SystemRoot"])
    safe.update(USERPROFILE=str(home), HOME=str(home), CODEX_HOME=str(codex), LOCALAPPDATA=str(local),
                APPDATA=str(roaming), ANIMA_NO_BROWSER="1", ANIMA_SCAN_DRIVES="0", ANIMA_PORT=str(port), ANIMA_OWNER_TOKEN=secrets.token_urlsafe(),
                PATH=os.pathsep.join([str(windows / "System32"), str(windows)]))
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def api(path, data=None, headers=None):
        req = urllib.request.Request(root + path, data=None if data is None else json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json", "X-Anima-Client": "qa",
                                              **(headers if headers is not None else {"X-Anima-Owner-Token": safe["ANIMA_OWNER_TOKEN"]})})
        with opener.open(req, timeout=4) as response:
            return json.load(response)

    def wait_up():
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            try:
                overview = api("/api/overview")
                assert Path(overview["data_dir"]).resolve() == (local / "Anima").resolve()
                with opener.open(root, timeout=4) as page:
                    assert b'<div id="root">' in page.read()
                return overview
            except OSError:
                time.sleep(0.25)
        raise RuntimeError("Service did not become ready")

    def stop(exe):
        subprocess.run([exe, "--exit"], cwd=base, env=safe, check=True, timeout=10)
        for _ in range(100):
            with socket.socket() as sock:
                sock.settimeout(0.1)
                if sock.connect_ex(("127.0.0.1", port)):
                    time.sleep(0.5)
                    return
            time.sleep(0.15)
        raise RuntimeError("Service still running")

    start = time.monotonic()
    subprocess.run([setup], cwd=base, env=safe, check=True, timeout=120)
    exe, = (local / "Programs/Anima").glob("*/Anima.exe")
    try:
        assert (roaming / "Microsoft/Windows/Start Menu/Programs/Anima.lnk").exists()
        overview = wait_up()
        print(f"First launch in {time.monotonic() - start:.2f}s")
        try:
            api("/api/overview", headers={})
        except urllib.error.HTTPError as exc:
            assert exc.code == 401
        else:
            raise AssertionError("Anonymous access to the memory dashboard")
        assert overview["stats"]["memories"] == 0
        api("/api/characters", {"name": "Sample", "preset": "full_soul", "share_global": True})
        api("/api/memories", {"namespace_id": overview["global_namespace_id"],
                              "content": "讲解时先举例再谈原理", "kind": "preference"})
        app = next(v for v in api("/api/vessels/detect") if v["id"] == "codex")
        assert Path(app["config_path"]).resolve() == config.resolve()
        api("/api/vessels/codex/infuse", {"server_url": root, "share_global": True})
        entry = tomllib.loads(config.read_text(encoding="utf8"))["mcp_servers"]["anima"]
        url = entry["url"]
        assert url == root + "/mcp?agent=codex&platform=codex"
        assert config.read_bytes().startswith(b"# keep")
        response = api(url.removeprefix(root), {"jsonrpc": "2.0", "method": "tools/call", "id": 1,
                       "params": {"name": "recall_memory", "arguments": {"query": "先举例", "mode": "eco"}}}, entry["http_headers"])
        assert "谈原理" in response["result"]["structuredContent"]["about_me"][0]["content"]
        assert api("/api/first-run/progress")["clients"]["codex"]["recalled"]
    finally:
        stop(exe)

    with subprocess.Popen([exe], cwd=base, env=safe) as process:
        try:
            assert wait_up()["stats"]["memories"] == 1
        finally:
            stop(exe)
            process.wait(20)
    print("PASS - shortcut, isolated UI, MCP, persistence and exit")


if __name__ == "__main__":
    if sys.platform != "win32" or not __debug__:
        raise SystemExit("Requires Windows and Python with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="anima-desktop-") as directory:
        smoke(Path(sys.argv[1]).resolve(strict=True), Path(directory))
