"""Preview, commit, and recover a local snapshot under the data-directory lock."""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.services.backup_io import copy_for_upgrade, export_snapshot, own_state, sha256

if TYPE_CHECKING:
    from anima.core.services.archive import ArchiveService

_COMPONENTS = ("files", "anima.db-wal", "anima.db-shm", "anima.db")
_TTL = 30 * 60


def _write(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    scratch = path.with_suffix(".new")
    with scratch.open("w", encoding="utf-8") as out:
        json.dump(payload, out, ensure_ascii=False)
        out.flush()
        os.fsync(out.fileno())
    os.replace(scratch, path)


def _read(root: Path) -> dict:
    marker = root / "recovery" / "state.json"
    if not marker.is_file():
        return {"state": "idle"}
    data = json.loads(marker.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not re.fullmatch("[a-f0-9]{32}", str(data.get("id", ""))):
        raise PolicyViolation("恢复状态文件无法识别。已停止切换并保留数据")
    return data


def _move(src: Path, dest: Path) -> None:
    if dest.exists() or src.is_symlink() or src.resolve() != src.absolute():
        raise PolicyViolation("恢复位置已有其他内容或链接，已停止切换")
    src.rename(dest)


def fingerprint(folder: Path) -> dict[str, str]:
    if not (folder / "anima.db").is_file():
        raise PolicyViolation("预览数据已过期，请重新选择备份")
    result = {}
    for entry in sorted(folder.rglob("*")):
        if entry.is_symlink() or entry.resolve() != entry.absolute():
            raise PolicyViolation("恢复目录中不允许使用链接")
        if entry.is_file():
            result[entry.relative_to(folder).as_posix()] = sha256(entry)
    return result


def save_before_upgrade(db: Database) -> None:
    """Called once under DirectoryLock, before any migration of user data."""
    root = db.path.resolve().parent / "recovery"
    key = secrets.token_hex(16)
    try:
        root.mkdir(exist_ok=True)
        if root.resolve() != root.absolute():
            raise PolicyViolation("升级恢复点目录不允许使用链接")
        with tempfile.TemporaryDirectory(dir=root, prefix="upgrade-") as work:
            staged = Path(work) / key
            staged.mkdir()
            copy_for_upgrade(db, staged / "before")
            _write(staged / "point.json", {"id": key, "created_at": utcnow(), "kind": "upgrade"})
            _move(staged, root / key)
    except (OSError, sqlite3.DatabaseError) as exc:
        raise PolicyViolation("无法保留升级前的恢复点，未更改数据库。请检查磁盘空间与写入权限") from exc


def _set_state(root: Path, job: dict, state: str) -> None:
    job["state"] = state
    job["updated_at"] = utcnow()
    _write(root / "recovery" / "state.json", job)


def queue(root: Path, key: str, prepared: Path, fingerprints: dict[str, str]) -> None:
    if _read(root)["state"] in ("pending", "saving", "installing", "rolling_back"):
        raise Conflict("已有恢复请求等待重启，请勿重复提交")
    if fingerprint(prepared) != fingerprints:
        raise PolicyViolation("预览内容已变化，请重新选择备份")
    job = root / "recovery" / key
    job.mkdir(parents=True, exist_ok=False)
    _move(prepared, job / "incoming")
    _set_state(root, {"id": key, "checks": fingerprints}, "pending")


def _roll_back(root: Path, job: dict) -> None:
    folder = root / "recovery" / job["id"]
    before = folder / "before"
    if job["state"] != "rolling_back":
        job["installed"] = job["state"] == "installing"
        _set_state(root, job, "rolling_back")
    quarantine = folder / "interrupted"
    quarantine.mkdir(exist_ok=True)
    for name in _COMPONENTS:
        backup = before / name
        current = root / name
        # If the rollback itself was interrupted, never move a component
        # that was already restored to its original place.
        if job.get("installed") and current.exists() and (backup.exists() or name not in job["original"]):
            _move(current, quarantine / name)
        if backup.exists():
            _move(backup, current)
    if "anima.db" in job.get("original", []) and not (root / "anima.db").is_file():
        raise PolicyViolation("恢复点缺少原数据库，已停止启动以防覆盖")
    _set_state(root, {"id": job["id"]}, "failed")


def activate_pending(root: Path) -> str:
    """Must run after DirectoryLock.acquire and before opening any SQLite connection."""
    root = root.resolve()
    job = _read(root)
    if job["state"] in ("saving", "installing", "rolling_back"):
        _roll_back(root, job)
        return "failed"
    if job["state"] != "pending":
        return job["state"]

    folder = root / "recovery" / job["id"]
    incoming, before = folder / "incoming", folder / "before"
    try:
        if fingerprint(incoming) != job["checks"]:
            raise PolicyViolation("预览后恢复内容已变化")
        before.mkdir()
        job["original"] = [name for name in _COMPONENTS if (root / name).exists()]
        _set_state(root, job, "saving")
        for name in job["original"]:
            _move(root / name, before / name)
        _set_state(root, job, "installing")
        for name in ("files", "anima.db"):
            if (incoming / name).exists():
                _move(incoming / name, root / name)
        if not (root / "anima.db").is_file() or sha256(root / "anima.db") != job["checks"]["anima.db"]:
            raise PolicyViolation("切换后的数据库未通过校验")
        if (before / "anima.db").is_file():
            _write(folder / "point.json", {"id": job["id"], "created_at": utcnow()})
        _set_state(root, {"id": job["id"]}, "complete")
        return "complete"
    except (OSError, PolicyViolation):
        if job["state"] in ("saving", "installing"):
            _roll_back(root, job)
        else:
            _set_state(root, {"id": job["id"]}, "failed")
        return "failed"


class RestoreService:
    def __init__(self, archive: ArchiveService):
        self.root = archive.data_dir.resolve()
        self.archive = archive
        self._plans: dict[str, tuple[float, tempfile.TemporaryDirectory, dict[str, str]]] = {}
        self._lock = threading.Lock()

    def _clean(self, key: str) -> None:
        entry = self._plans.pop(key, None)
        if entry:
            entry[1].cleanup()

    def _expire(self) -> None:
        for key, (at, _, _) in list(self._plans.items()):
            if time.monotonic() - at > _TTL:
                self._clean(key)

    def close(self) -> None:
        with self._lock:
            for key in list(self._plans):
                self._clean(key)

    def status(self) -> dict[str, Any]:
        with self._lock:
            self._expire()
            state = _read(self.root)
            points = []
            for marker in (self.root / "recovery").glob("*/point.json"):
                key = marker.parent.name
                if (re.fullmatch("[a-f0-9]{32}", key) and (marker.parent / "before" / "anima.db").is_file()
                        and marker.resolve() == marker.absolute()):
                    info = json.loads(marker.read_text(encoding="utf-8"))
                    points.append({"id": key, "created_at": info["created_at"], "kind": info.get("kind", "restore")})
            return {"state": state["state"], "updated_at": state.get("updated_at"),
                    "points": sorted(points, key=lambda p: p["created_at"], reverse=True)}

    def export_point(self, key: str, out: Path) -> None:
        if not re.fullmatch("[a-f0-9]{32}", key):
            raise NotFound("未找到恢复点")
        folder = self.root / "recovery" / key
        if (not (folder / "point.json").is_file() or not (folder / "before" / "anima.db").is_file()
                or folder.resolve() != folder.absolute()):
            raise NotFound("未找到恢复点")
        export_snapshot(folder / "before", out, check_limits=self.archive.check_backup_limits)

    def preview(self, source: Path | None, point_id: str | None = None, *, digest: str | None = None) -> dict:
        """``digest`` is what this library noted down for a copy it made itself. A file that still matches is trusted."""
        with self._lock:
            self._expire()
            if _read(self.root)["state"] == "pending":
                raise Conflict("请重新启动 Anima，完成已经确认的恢复请求")
            if len(self._plans) >= 3:
                raise Conflict("有多个待确认的恢复预览，请先取消旧预览")
            key = secrets.token_hex(16)
            temp = self.root / "tmp"
            temp.mkdir(exist_ok=True)
            workspace = tempfile.TemporaryDirectory(dir=temp, prefix="restore-")
            try:
                if point_id is not None:
                    source = Path(workspace.name) / "before.zip"
                    self.export_point(point_id, source)
                if not source:
                    raise PolicyViolation("请选择一个备份文件或恢复点")
                if digest:
                    # Compare and unpack the same bytes. The original may lie in a folder others can write to.
                    source = Path(shutil.copyfile(source, Path(workspace.name) / "own.zip"))
                own = point_id is not None or (digest is not None and sha256(source) == digest)
                stage = Path(workspace.name) / "data"
                stage.mkdir()
                info = self.archive.prepare_restore(source, stage, own_state(self.archive.db, self.archive.instance_id) if own else None)
                # Only the local installation can identify its managed app configurations.
                # Retain these exact hashes as revoked links, without carrying over tokens.
                try:
                    local = self.archive.db.query("SELECT client_id,entry_hash FROM managed_connections")
                except sqlite3.DatabaseError:
                    local = []
                if local:
                    conn = sqlite3.connect(stage / "anima.db")
                    try:
                        with conn:
                            conn.execute("DELETE FROM managed_connections")
                            conn.executemany("INSERT INTO managed_connections VALUES (?,NULL,?)", local)
                    finally:
                        conn.close()
                fingerprints = fingerprint(stage)
                result = {"preview_id": key, "sha256": sha256(source), "counts": info["counts"],
                          "created_at": info["created_at"], "schema_version": info["schema_version"],
                          "expires_seconds": _TTL, "own": own}
                self._plans[key] = (time.monotonic(), workspace, fingerprints)
                return result
            except BaseException:
                workspace.cleanup()
                raise

    def confirm(self, key: str) -> None:
        with self._lock:
            self._expire()
            if key not in self._plans:
                raise Conflict("恢复预览已过期或已经确认，请重新预览")
            _, workspace, hashes = self._plans[key]
            queue(self.root, key, Path(workspace.name) / "data", hashes)
            self._clean(key)

    def cancel(self, key: str) -> None:
        with self._lock:
            self._clean(key)
