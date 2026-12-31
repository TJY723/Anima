"""The local release, download endpoint and two operating systems share one DSH artifact."""

import argparse
import hashlib
import json
import runpy
import tomllib
from pathlib import Path

import pytest

from anima import __version__
from anima.server import astrbot_package, dsh_package

ROOT = Path(__file__).resolve().parents[1]
kit = runpy.run_path(str(ROOT / "scripts/release/assemble.py"))


def test_server_build_includes_both_complete_plugin_manifests():
    export = runpy.run_path(str(ROOT / "scripts/server/package.py"))
    rules = (ROOT / ".dockerignore").read_text("utf8").splitlines()
    assert export["BOT"] == f"adapters/astrbot/{astrbot_package.NAME}"
    assert export["BOT"] in export["INPUTS"]
    dsh = {f"adapters/dsh/{name}" for name in dsh_package.FILES}
    bot = {f"{export['BOT']}/{name}" for name in astrbot_package.FILES}
    assert {path for path in export["INPUTS"] if path.startswith("adapters/dsh/")} == dsh
    assert {rule[1:] for rule in rules if rule.startswith("!adapters/")} == dsh | bot


def test_host_and_bundle_versions_agree():
    release = kit["VERSION"]
    assert release == dsh_package.VERSION == __version__.replace("rc", "-rc.")
    assert json.loads((ROOT / "webui/package.json").read_text("utf8"))["version"] == release
    assert json.loads((ROOT / "webui/package-lock.json").read_text("utf8"))["packages"][""]["version"] == release
    locked = tomllib.loads((ROOT / "uv.lock").read_text("utf8"))
    assert next(pkg["version"] for pkg in locked["package"] if pkg["name"] == "anima") == __version__
    assert f'AssemblyInformationalVersion("{release}")' in (ROOT / "scripts/windows/Anima.cs").read_text("utf8")


def test_dsh_is_a_first_class_download_in_the_offline_guide(tmp_path):
    paths = kit["files"](argparse.Namespace(windows=tmp_path, server=tmp_path, plugin=tmp_path, dsh=tmp_path))
    assert paths["dsh"] == tmp_path / dsh_package.FILENAME
    assert len(paths) == 6
    sample = {key: dict(name=p.name, sha="a" * 64, size=120, label="120 bytes") for key, p in paths.items()}
    html = kit["render"](sample).decode()
    for item in [
        'href="#dsh"',
        'id="dsh"',
        f'href="{dsh_package.FILENAME}" download',
        "连接 Anima",
        "只补记忆",
        "刷新并继续",
        ".tgz",
        "角色与记忆",
    ]:
        assert item in html
    assert "1.0.0-rc" not in html and "预发布版" not in html


def test_dsh_archive_cannot_be_substituted_even_with_a_matching_checksum(tmp_path):
    def match(data):
        path = tmp_path / dsh_package.FILENAME
        path.write_bytes(data)
        path.with_name(path.name + ".sha256").write_text(
            hashlib.sha256(data).hexdigest() + "  " + path.name + "\n", encoding="ascii"
        )
        return kit["verify"]({"dsh": path})

    with pytest.raises(ValueError, match="DSH"):
        match(b"not the reviewed plugin")
    data = dsh_package.build(ROOT / "adapters/dsh")
    assert match(data)["dsh"]["sha"] == hashlib.sha256(data).hexdigest()


def test_offline_dsh_help_separates_installing_pairing_and_receiving_memory():
    help_text = (
        (ROOT / "scripts/release/guide.html").read_text("utf8").split('id="dsh"', 1)[1].split("</section>", 1)[0]
    )
    for step in (
        "添加插件",
        "添加索引源",
        "dsh-anima-memory",
        "已配对",
        "也能读取「关于我」",
        "查看连接结果",
        "已返回 1 条记忆",
        "不要写入记忆",
    ):
        assert step in help_text
