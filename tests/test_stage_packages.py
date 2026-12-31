"""Allowlist public viewer sources and reject local runtime or model files before distribution."""

import io
import runpy
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
VIEWER = {f"anima-stage/{n}" for n in ("index.html", "motion.js", "renderer.js", "stage.js", "viewer.css")}
PRIVATE = ("anima-stage/vendor/live2dcubismcore.min.js", "Live2DCubismCore.min.js", "private/a.moc3",
           "private/person.model3.json", "anima-stage/texture.png", "anima-stage/new.js")


def test_docker_build_has_exactly_five_public_viewer_files():
    rules = (ROOT / ".dockerignore").read_text("utf8").splitlines()
    assert {r.removeprefix("!webui/public/") for r in rules if r.startswith("!webui/public/anima-stage")} == VIEWER
    assert all((ROOT / "webui/public" / p).is_file() for p in VIEWER)
    assert not any("vendor" in r for r in rules if r.startswith("!webui/public/"))


def test_windows_rechecks_the_final_archive(tmp_path):
    build = runpy.run_path(str(ROOT / "scripts/windows/build.py"))
    file = tmp_path / "fixture.zip"

    def check(names):
        with zipfile.ZipFile(file, "w") as z:
            for name in names:
                z.writestr("runtime/anima/server/webui/" + name, b"test")
        build["verify"](file)

    check(VIEWER | {"index.html", "assets/home.js"})
    for name in PRIVATE:
        with pytest.raises(ValueError, match="public"):
            check(VIEWER | {name})
    with pytest.raises(ValueError, match="incomplete"):
        check(VIEWER - {"anima-stage/stage.js"})


@pytest.mark.parametrize("name", PRIVATE)
def test_server_export_checks_sources_even_if_a_private_file_was_force_added(name, tmp_path, monkeypatch):
    export = runpy.run_path(str(ROOT / "scripts/server/package.py"))
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as z:
        for path in ("docs/product/server.md", "pyproject.toml", "webui/package.json", "compose.yaml",
                     export["BOT"] + "/README.md"):
            z.writestr(path, (ROOT / path).read_bytes().replace(b"\r\n", b"\n"))
        for path in VIEWER | {name}:
            z.writestr("webui/public/" + path, b"test")

    def git(*args):
        return {"status": b"", "rev-parse": b"0" * 40, "archive": raw.getvalue()}[args[0]]

    write = export["committed_inputs"]
    monkeypatch.setitem(write.__globals__, "git", git)
    with pytest.raises(ValueError, match="public"):
        write(tmp_path)
    assert not (tmp_path / "webui/public" / name).exists()
