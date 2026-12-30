"""Validate plugin packaging from the public repository."""

import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAME = "astrbot_plugin_anima"
SCRIPTS = ROOT / "scripts/astrbot"


def run(script: str, *files: Path, success=True):
    result = subprocess.run(
        [sys.executable, "-B", "-X", "utf8", str(SCRIPTS / script), *files],
        cwd=ROOT,
        capture_output=True,
        timeout=30,
    )
    assert (result.returncode == 0) is success, result.stderr.decode("utf8", "replace")
    return result


def build(folder: Path) -> Path:
    run("package.py", folder)
    [plugin] = folder.glob("*.zip")
    return plugin


def test_install_archive_deterministic_minimal_and_no_overwrite(tmp_path):
    plugin = build(tmp_path / "first")
    reference = plugin.read_bytes()
    assert reference == build(tmp_path / "repeat").read_bytes()
    run("package.py", plugin.parent, success=False)
    assert plugin.read_bytes() == reference and len(reference) < 16_000_000
    files = {
        "LICENSE",
        "NOTICE.md",
        "README.md",
        "_conf_schema.json",
        "bridge.py",
        "logo.png",
        "main.py",
        "metadata.yaml",
        *(f"views/home/{name}" for name in ("index.html", "style.css", "app.js", "flame.js", "icon.svg")),
    }
    with zipfile.ZipFile(plugin) as z:
        assert len(z.namelist()) == len(files) and z.testzip() is None
        for name in files:
            assert z.read(f"{NAME}/{name}") == (ROOT / "adapters/astrbot" / NAME / name).read_bytes()


def test_plugin_does_not_package_a_local_database_or_configuration(tmp_path):
    isolated = tmp_path / "checkout"
    source = isolated / "adapters/astrbot" / NAME
    shutil.copytree(ROOT / "adapters/astrbot" / NAME, source)
    (source / "sample.db").write_text("test fixture", encoding="utf8")
    (source / ".env").write_text("fixture=true", encoding="utf8")
    script = isolated / "scripts/astrbot/package.py"
    script.parent.mkdir(parents=True)
    shutil.copyfile(SCRIPTS / "package.py", script)
    out = tmp_path / "artifacts"
    run(str(script), out)
    [file] = out.glob("*.zip")
    assert file.read_bytes() == build(tmp_path / "reference").read_bytes()


def test_plugin_has_no_default_connections_and_matching_digest(tmp_path):
    plugin = build(tmp_path / "plugin")
    digest = plugin.with_suffix(".zip.sha256").read_text("ascii").split()
    assert digest == [hashlib.sha256(plugin.read_bytes()).hexdigest(), plugin.name]
    with zipfile.ZipFile(plugin) as z:
        config = json.loads(z.read(f"{NAME}/_conf_schema.json"))
        assert config["connections"]["default"] == ""
        meta = z.read(f"{NAME}/metadata.yaml").decode()
        assert "version: " + plugin.stem.removeprefix(NAME + "-") in meta
        assert z.read(f"{NAME}/LICENSE") == (ROOT / "LICENSE").read_bytes()
