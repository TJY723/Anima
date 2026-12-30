"""Exercise an installer in an isolated per-process profile without a model or a browser."""

import hashlib
import io
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.error
import urllib.request
import zipfile
from pathlib import Path


def smoke(setup: Path, base: Path, previous: Path | None = None):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    root = f"http://127.0.0.1:{port}"
    home = base / "示例 Sample User"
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

    def api(path, data=None, headers=None, *, binary=False):
        req = urllib.request.Request(root + path, data=data if isinstance(data, bytes) or data is None else json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json", "X-Anima-Client": "qa",
                                              **(headers if headers is not None else {"X-Anima-Owner-Token": safe["ANIMA_OWNER_TOKEN"]})})
        with opener.open(req, timeout=4) as response:
            return response.read() if binary else json.load(response)

    def wait_up(*, version=None):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            try:
                health = api("/api/health")
                if version and health["version"] != version:
                    raise RuntimeError("Previous version is still serving requests")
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

    def install(installer):
        subprocess.run([installer], cwd=base, env=safe, check=True, timeout=120)

    def remember(overview):
        api("/api/characters", {"name": "Sample", "preset": "full_soul", "share_global": True})
        api("/api/memories", {"namespace_id": overview["global_namespace_id"],
                              "content": "讲解时先举例再谈原理", "kind": "preference"})

    def client():
        app = next(v for v in api("/api/vessels/detect") if v["id"] == "codex")
        assert Path(app["config_path"]).resolve() == config.resolve()
        return app

    manifest = Path(__file__).resolve().parents[2] / "pyproject.toml"
    version = tomllib.loads(manifest.read_text(encoding="utf8"))["project"]["version"]
    programs = local / "Programs/Anima"
    exe = programs / version.replace("rc", "-rc.") / "Anima.exe"
    old_exe = programs / "0.1.1/Anima.exe"
    previous_schemas = {"0.1.1": 9, "1.0.0rc1": 14, "1.0.0rc2": 15, "1.3.0": 34}
    earlier = ""
    try:
        if previous:
            install(previous)
            old = wait_up()
            earlier = api("/api/health")["version"]
            assert earlier in previous_schemas and earlier != version
            old_exe = programs / earlier.replace("rc", "-rc.") / "Anima.exe"
            assert old_exe.is_file()
            remember(old)
            client()
            api("/api/vessels/codex/infuse", {"server_url": root, "share_global": True})
            original = config.read_bytes()
            assert (b"http_headers" in original) == (earlier != "0.1.1")
            api("/api/namespaces/projects", {"title": "旧版计划"})
            backup = api("/api/archive/backup", binary=True)
            assert zipfile.is_zipfile(io.BytesIO(backup))
        start = time.monotonic()
        install(setup)
        assert exe.is_file() and (roaming / "Microsoft/Windows/Start Menu/Programs/Anima.lnk").exists()
        overview = wait_up(version=version)
        print(f"First launch in {time.monotonic() - start:.2f}s", flush=True)
        try:
            api("/api/overview", headers={})
        except urllib.error.HTTPError as exc:
            assert exc.code == 401
        else:
            raise AssertionError("Anonymous access to the memory dashboard")
        if previous:
            assert old["owner_id"] == overview["owner_id"] and old_exe.is_file()
            assert overview["stats"]["projects"] == overview["stats"]["memories"] == 1
            assert client()["connection"] == ("legacy" if earlier == "0.1.1" else "ready")
            assert config.read_bytes() == original
            points = api("/api/archive/restore")["points"]
            assert len(points) == 1 and points[0]["kind"] == "upgrade"
            upload = api("/api/uploads?filename=previous.zip", backup)
            plan = api("/api/archive/restore/preview", {"upload_id": upload["upload_id"]})
            assert plan["schema_version"] == previous_schemas[earlier]
            assert plan["counts"]["projects"] == 1
            api("/api/archive/restore/cancel", {"preview_id": plan["preview_id"]})
            print(f"PASS - running {earlier} upgrade, backup, upgrade point, client state", flush=True)
        else:
            assert overview["stats"]["memories"] == 0
            remember(overview)
            assert client()["connection"] == "missing"
        metadata = api("/api/dsh/package")
        installed_plugin = exe.parent / "runtime/anima/server" / metadata["filename"]
        assert Path(metadata["local_path"]).samefile(installed_plugin)
        plugin = api("/api/astrbot/package")
        zipped = api("/api/astrbot/package/download", binary=True)
        assert hashlib.sha256(zipped).hexdigest() == plugin["sha256"] and zipped.startswith(b"PK")
        data = api("/api/dsh/package/download", binary=True)
        assert metadata["version"] == version and data == installed_plugin.read_bytes()
        assert metadata["sha256"] == hashlib.sha256(data).hexdigest()
        print("PASS - bundled DSH path, download and SHA-256", flush=True)
        # Existing scoped credentials must keep working across a schema-only upgrade.
        if earlier in ("", "0.1.1"):
            api("/api/vessels/codex/infuse", {"server_url": root, "share_global": True})
        entry = tomllib.loads(config.read_text(encoding="utf8"))["mcp_servers"]["anima"]
        url = entry["url"]
        assert url == root + "/mcp?agent=codex&platform=codex"
        assert config.read_bytes().startswith(b"# keep")
        response = api(url.removeprefix(root), {"jsonrpc": "2.0", "method": "tools/call", "id": 1,
                       "params": {"name": "recall_memory", "arguments": {"query": "先举例", "mode": "eco"}}}, entry["http_headers"])
        assert "谈原理" in response["result"]["structuredContent"]["about_me"][0]["content"]
        assert api("/api/first-run/progress")["clients"]["codex"]["recalled"]
        expected = hashlib.sha256(config.read_bytes()).digest()
        generation = api("/api/health")["generation"]
        install(setup)
        assert wait_up(version=version)["stats"]["memories"] == 1
        assert api("/api/health")["generation"] == generation
        asset = exe.parent / "runtime/anima/server/webui/index.html"
        original = asset.read_bytes()
        asset.write_bytes(b"damaged UI")
        install(setup)
        assert asset.read_bytes() == original
        assert wait_up(version=version)["stats"]["memories"] == 1
        assert api("/api/health")["generation"] != generation
        assert client()["connection"] == "ready" and hashlib.sha256(config.read_bytes()).digest() == expected
        assert len(api("/api/archive/restore")["points"]) == int(previous is not None)
        print("PASS - same-version reinstall, integrity repair, client grants", flush=True)
    finally:
        if exe.is_file():
            stop(exe)
        elif old_exe.is_file():
            stop(old_exe)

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
        smoke(Path(sys.argv[1]).resolve(strict=True), Path(directory),
              Path(sys.argv[2]).resolve(strict=True) if len(sys.argv) > 2 else None)
