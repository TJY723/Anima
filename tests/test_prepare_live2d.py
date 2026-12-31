"""No vendor code or external connections are needed to check the local installer."""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "prepare_live2d.py"
CORE = "live2dcubismcore.min.js"


def run(source, site):
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(source), "--site", str(site)],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
    )


def test_prepare_copies_only_the_named_core_and_never_overwrites_another_version(tmp_path):
    dest = tmp_path / "site"
    sender = tmp_path / "授权 测试"
    sender.mkdir()
    core = sender / CORE
    data = b"/* Live2D Cubism Core - synthetic test */ var Live2DCubismCore = {Moc: 1, Model: 2};"
    core.write_bytes(data)
    (sender / "private.moc3").write_bytes(b"test")
    first = run(core, dest)
    assert first.returncode == 0, first.stderr
    vendor = dest / "anima-stage" / "vendor"
    assert [p.name for p in vendor.iterdir()] == [CORE]
    assert (vendor / CORE).read_bytes() == data and run(core, dest).returncode == 0
    core.write_bytes(data + b"/* different */")
    assert run(core, dest).returncode != 0
    assert (vendor / CORE).read_bytes() == data


def test_prepare_rejects_remote_mislabeled_empty_and_html_files(tmp_path):
    dest = tmp_path / "site"
    for name in ["https://example.invalid/" + CORE, "private.moc3", "absent.js"]:
        assert run(name, dest).returncode != 0
    for data in (b"", b"<html>Live2DCubismCore Moc Model</html>", b"random script"):
        (tmp_path / CORE).write_bytes(data)
        assert run(tmp_path / CORE, dest).returncode != 0
    assert not dest.exists()
