"""Hardening tests for archive restore/import: path traversal, zip bombs, manifest coverage."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import pytest

from anima.core.errors import PolicyViolation
from anima.core.instance import Anima
from anima.core.services import archive as archive_mod


def _rebuild_zip(src: Path | bytes, dst: Path | None, *, extra: dict[str, bytes] | None = None,
                 drop: set[str] | None = None, checksum_extra: bool = False) -> bytes:
    """Copy a zip, optionally adding/dropping members (and optionally checksumming extras)."""
    zin = zipfile.ZipFile(src if isinstance(src, Path) else io.BytesIO(src), "r")
    out = io.BytesIO()
    with zin, zipfile.ZipFile(out, "w") as zout:
        manifest = json.loads(zin.read("manifest.json").decode("utf-8"))
        for item in zin.infolist():
            if item.filename == "manifest.json" or item.filename in (drop or set()):
                continue
            zout.writestr(item.filename, zin.read(item.filename))
        for name, raw in (extra or {}).items():
            zout.writestr(name, raw)
            if checksum_extra:
                manifest["checksums"][name] = archive_mod._sha256_bytes(raw)
        zout.writestr("manifest.json", json.dumps(manifest).encode("utf-8"))
    data = out.getvalue()
    if dst is not None:
        dst.write_bytes(data)
    return data


@pytest.fixture()
def backup(tmp_path: Path):
    with Anima.open(tmp_path / "src") as core:
        sid = core.characters.create("星舟", share_global=False)
        ch = core.characters.get(sid)
        core.memories.add(core.owner_id, ch["character_namespace_id"], "初雪图书馆约好每周五见面")
        zip_path = tmp_path / "backup.zip"
        core.archive.export_full_backup(zip_path)
        yield core, zip_path


@pytest.mark.parametrize("bad_name", ["../stage2/x", "/etc/evil", "C:/evil.txt", "C:evil.txt", "files/../../x"])
def test_restore_rejects_traversal_and_absolute_names(backup, tmp_path: Path, bad_name: str):
    core, zip_path = backup
    bad = tmp_path / "bad.zip"
    _rebuild_zip(zip_path, bad, extra={bad_name: b"pwned"}, checksum_extra=True)
    with pytest.raises(PolicyViolation, match="非法压缩包路径"):
        core.archive.restore_full_backup(bad, tmp_path / "restore")
    assert not (tmp_path / "restore" / "anima.db").exists()


def test_restore_rejects_member_not_in_manifest(backup, tmp_path: Path):
    core, zip_path = backup
    bad = tmp_path / "unlisted.zip"
    _rebuild_zip(zip_path, bad, extra={"files/sneaky.bin": b"x"})
    with pytest.raises(PolicyViolation, match="未经校验"):
        core.archive.restore_full_backup(bad, tmp_path / "restore")


def test_restore_rejects_oversized_archive(backup, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    core, zip_path = backup
    monkeypatch.setattr(archive_mod, "FULL_BACKUP_MAX_TOTAL_BYTES", 100)
    with pytest.raises(PolicyViolation, match="总大小"):
        core.archive.restore_full_backup(zip_path, tmp_path / "restore")
    monkeypatch.undo()
    monkeypatch.setattr(archive_mod, "FULL_BACKUP_MAX_MEMBER_BYTES", 100)
    with pytest.raises(PolicyViolation, match="单个文件"):
        core.archive.restore_full_backup(zip_path, tmp_path / "restore")
    monkeypatch.undo()
    monkeypatch.setattr(archive_mod, "FULL_BACKUP_MAX_MEMBERS", 1)
    with pytest.raises(PolicyViolation, match="文件数量"):
        core.archive.restore_full_backup(zip_path, tmp_path / "restore")


def test_soul_bundle_limits_missing_file_and_round_trip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    with Anima.open(tmp_path / "src") as src:
        sid = src.characters.create("星舟", share_global=False)
        ch = src.characters.get(sid)
        src.memories.add(src.owner_id, ch["character_namespace_id"], "蓝雪花在窗台")
        src.souls.create_goal(sid, kind="goal", title="整理馆藏目录")
        bundle = src.archive.export_soul_bundle(sid, mode="private_full")

    with Anima.open(tmp_path / "dst") as dst:
        # Missing checksummed file -> PolicyViolation (not KeyError)
        broken = _rebuild_zip(bundle, None, drop={"will.json"})
        with pytest.raises(PolicyViolation, match="文件缺失"):
            dst.archive.import_soul_bundle(broken)

        # Declared size over limit -> PolicyViolation before reading
        monkeypatch.setattr(archive_mod, "SOUL_BUNDLE_MAX_TOTAL_BYTES", 100)
        with pytest.raises(PolicyViolation, match="总大小"):
            dst.archive.import_soul_bundle(bundle)
        monkeypatch.undo()
        monkeypatch.setattr(archive_mod, "SOUL_BUNDLE_MAX_MEMBERS", 2)
        with pytest.raises(PolicyViolation, match="文件数量"):
            dst.archive.import_soul_bundle(bundle)
        monkeypatch.undo()

        # Normal round-trip still works
        imported = dst.archive.import_soul_bundle(bundle)
        assert imported["imported_memories"] == 1
        assert imported["imported_goals"] == 1
        assert dst.souls.get_soul(imported["soul_id"])["will"]["goals"][0]["title"] == "整理馆藏目录"


def test_full_backup_round_trip_still_works(backup, tmp_path: Path):
    core, zip_path = backup
    res = core.archive.restore_full_backup(zip_path, tmp_path / "restore")
    assert res["counts"]["memories"] == 1
    with Anima.open(tmp_path / "restore") as restored:
        assert restored.db.query_one("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL")[0] == 1


@pytest.mark.parametrize(("constant", "maximum", "match"), [
    ("FULL_BACKUP_MAX_TOTAL_BYTES", 200, "总大小"),
    ("FULL_BACKUP_MAX_MEMBER_BYTES", 128, "单个文件"),
    ("FULL_BACKUP_MAX_MEMBERS", 2, "文件数量"),
])
def test_cannot_replace_good_backup_with_non_restorable_file(backup, monkeypatch, constant, maximum, match):
    app, target = backup
    before = target.read_bytes()
    monkeypatch.setattr(archive_mod, constant, maximum)
    with pytest.raises(PolicyViolation, match=match):
        app.archive.export_full_backup(target)
    assert target.read_bytes() == before


def test_export_checks_manifest_limit_before_replacing_backup(backup, monkeypatch):
    from anima.core.services import backup_io

    app, target = backup
    before = target.read_bytes()
    monkeypatch.setattr(backup_io, "MANIFEST_SIZE", 32)
    with pytest.raises(PolicyViolation, match="清单"):
        app.archive.export_full_backup(target)
    assert target.read_bytes() == before


@pytest.mark.parametrize("mode", ["private_full", "share_sanitized"])
def test_bundle_export_uses_same_bounds_as_import(tmp_path, mode, monkeypatch):
    with Anima.open(tmp_path / "data") as app:
        soul = app.characters.create("Demo")
        monkeypatch.setattr(archive_mod, "SOUL_BUNDLE_MAX_MEMBERS", 2)
        with pytest.raises(PolicyViolation, match="文件数量"):
            app.archive.export_soul_bundle(soul, mode=mode)
