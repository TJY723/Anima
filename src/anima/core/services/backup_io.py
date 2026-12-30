"""Self-contained snapshots with streamed checksums and schema-checked staging."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import zipfile
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from anima.core.db import Database, _migrations, _split_sql, utcnow
from anima.core.errors import PolicyViolation
from anima.core.ids import new_id
from anima.core.services import stages
from anima.core.services.manner import Manner
from anima.core.services.projects import PlanEdit
from anima.core.services.relationships import Correction

_VAULT = re.compile(r"files/([0-9a-f]{2})/([0-9a-f]{64})")
MANIFEST_SIZE = 4 * 1024**2


class Stopped(Exception):
    """The program is closing. Nothing was written, and nothing went wrong."""


@dataclass
class Own:
    """A copy this computer made itself, so the keys kept for it here may be used again.

    ``providers`` and ``settings`` are what holds right now. They win over the copy, or going back
    a week would also bring back a permission taken away since. Without them the copy keeps its own.
    """

    instance_id: str | None = None
    providers: list[tuple] | None = None
    settings: list[tuple] | None = None


_HERE = "(key LIKE 'model.%' OR key IN ('dreaming.policy','world.settings','nearby'))"


def own_state(db: Database, instance_id: str) -> Own:
    try:
        return Own(instance_id, [tuple(r) for r in db.query("SELECT * FROM model_providers")],
                   [tuple(r) for r in db.query(f"SELECT * FROM settings WHERE {_HERE}")])
    except sqlite3.DatabaseError:
        return Own()  # The library is damaged, which may be the very reason for going back.


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _snapshot_conn(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)


def _schema(db: sqlite3.Connection) -> tuple:
    return tuple((kind, name, " ".join((sql or "").split())) for kind, name, sql in db.execute(
        "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
    ))


@lru_cache(maxsize=16)
def _known_schema(version: int) -> tuple:
    # Compare the incoming database with the exact tables, indexes and triggers of
    # its declared version before running schema changes or application writes.
    with closing(sqlite3.connect(":memory:")) as example:
        example.execute("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
        for number, source in _migrations():
            if number > version:
                break
            for statement in _split_sql(source):
                example.execute(statement)
        return _schema(example)


def _validate_records(conn: sqlite3.Connection, version: int) -> None:
    """SQLite integrity alone does not ensure that the app can read structured fields."""
    try:
        for fields, locked in conn.execute("SELECT fields_json,locked_fields_json FROM persona_versions"):
            if not isinstance(json.loads(fields), dict) or not isinstance(json.loads(locked), list):
                raise ValueError()
        if version >= 7:
            for modules, values in conn.execute("SELECT modules_json,core_values_json FROM soul_profiles"):
                if not isinstance(json.loads(modules), dict) or not isinstance(json.loads(values), list):
                    raise ValueError()
        if version >= 9:
            for current, steps in conn.execute("SELECT current,steps_json FROM project_plan_versions"):
                PlanEdit(revision=0, current=current, steps=json.loads(steps))
        if version >= 11:
            for voice, muted in conn.execute("SELECT voice_json,muted_json FROM relationship_settings"):
                Correction(revision=0, voice=json.loads(voice), muted=json.loads(muted))
        if version >= 30:
            for (manner,) in conn.execute("SELECT manner_json FROM soul_manner"):
                Manner.model_validate_json(manner)
        if version >= 39:
            stages.readable(conn)
    except (TypeError, ValueError, RecursionError) as exc:
        raise PolicyViolation("备份中的角色、项目阶段或相处偏好无法读取，请检查原始数据") from exc


def _validate_feed(conn: sqlite3.Connection, meta: dict, version: int) -> None:
    # A valid SQLite file may still hide live memories from the owner if its
    # derived feed is incomplete. Do not switch libraries in that case.
    if version < 12:
        return
    counters = [meta.get("memories_version", "")]
    if version >= 13:
        counters.append(meta.get("memory_feed_epoch", ""))
        seq, smallest, largest = conn.execute(
            "SELECT (SELECT seq FROM sqlite_sequence WHERE name='memory_feed'),MIN(seq),MAX(seq) FROM memory_feed"
        ).fetchone()
        missing = conn.execute(
            "SELECT 1 FROM memories m WHERE m.deleted_at IS NULL AND NOT EXISTS"
            " (SELECT 1 FROM memory_feed f WHERE f.memory_id=m.id) LIMIT 1"
        ).fetchone()
        if (missing or (smallest is not None and smallest < 1)
                or not isinstance(seq, int) or not (largest or 0) <= seq < 2**53):
            raise PolicyViolation("备份中的记忆同步索引不完整")
    if any(not isinstance(v, str) or not re.fullmatch(r"[0-9]{1,16}", v) or int(v) >= 2**53 for v in counters):
        raise PolicyViolation("备份中的记忆同步版本无法读取")


def _inspect(path: Path) -> tuple[dict, dict[str, tuple[int, str]]]:
    with closing(_snapshot_conn(path)) as conn:
        conn.execute("PRAGMA trusted_schema=OFF")
        if conn.execute("SELECT type FROM sqlite_master WHERE name='schema_migrations'").fetchone() != ("table",):
            raise PolicyViolation("备份不是 Anima 数据库")
        versions = [v[0] for v in conn.execute("SELECT version FROM schema_migrations ORDER BY version")]
        available = [number for number, _ in _migrations()]
        if not versions or versions != available[:len(versions)]:
            raise PolicyViolation("此备份的数据版本不完整，或需要更新版本的 Anima")
        if _schema(conn) != _known_schema(versions[-1]):
            raise PolicyViolation("备份中的数据结构与对应版本的 Anima 不一致")
        if conn.execute("PRAGMA integrity_check").fetchone() != ("ok",) or conn.execute(
                "PRAGMA foreign_key_check").fetchone():
            raise PolicyViolation("备份中的数据库或记录关联损坏")
        _validate_records(conn, versions[-1])
        meta = dict(conn.execute("SELECT key,value FROM instance_meta"))
        _validate_feed(conn, meta, versions[-1])
        if (not meta.get("instance_id") or not conn.execute(
                "SELECT 1 FROM principals WHERE kind='user' AND id=?", (meta.get("owner_id"),)).fetchone()
                or not conn.execute("SELECT 1 FROM namespaces WHERE kind='global' AND id=? AND owner_principal_id=?",
                                    (meta.get("global_namespace_id"), meta.get("owner_id"))).fetchone()):
            raise PolicyViolation("备份中缺少主用户或对应的记忆空间")
        counts = {
            "souls": conn.execute("SELECT COUNT(*) FROM principals WHERE kind!='user' AND archived_at IS NULL").fetchone()[0],
            "memories": conn.execute("SELECT COUNT(*) FROM memories WHERE deleted_at IS NULL").fetchone()[0],
            "documents": conn.execute("SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL").fetchone()[0],
            "events": conn.execute("SELECT COUNT(*) FROM raw_events").fetchone()[0],
            "projects": conn.execute(
                "SELECT COUNT(*) FROM namespaces WHERE kind='project' AND owner_principal_id=?", (meta["owner_id"],)
            ).fetchone()[0],
        }
        assets = {}
        for name, size, digest in conn.execute("SELECT stored_path, size, sha256 FROM files"):
            if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
                raise PolicyViolation("知识库文件摘要格式无效")
            if name != f"files/{digest[:2]}/{digest}" or not isinstance(size, int) or size < 0:
                raise PolicyViolation("知识库文件记录无效")
            assets[name] = (size, digest)
        return {"counts": counts, "instance_id": meta["instance_id"], "schema_version": versions[-1]}, assets


def copy_for_upgrade(db: Database, directory: Path) -> None:
    """Copy and verify an independent pre-migration checkpoint before the first write."""
    root = db.path.resolve().parent
    directory.mkdir()
    snap = directory / "anima.db"
    db.backup_to(snap)
    _, assets = _inspect(snap)
    for name, (size, digest) in assets.items():
        source = root / name
        target = directory / name
        if (not source.is_file() or source.resolve() != source.absolute() or source.stat().st_size != size):
            raise PolicyViolation("升级前发现缺失或异常的知识库附件，未更改数据库")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        if sha256(target) != digest:
            raise PolicyViolation("升级前的知识库副本校验失败，未更改数据库")


def _stream_into_zip(z: zipfile.ZipFile, name: str, path: Path, stop: threading.Event | None = None) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source, z.open(name, "w", force_zip64=True) as dest:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            if stop and stop.is_set():
                raise Stopped
            dest.write(block)
            digest.update(block)
    return digest.hexdigest()


def export_snapshot(root: Path, target: Path, db: Database | None = None, *,
                    check_limits: Callable[[zipfile.ZipFile], None], stop: threading.Event | None = None) -> dict:
    """All counts and file references come from the same SQLite snapshot."""
    target = target.expanduser().resolve()
    if (target == (root / "anima.db").resolve() or target.is_relative_to((root / "files").resolve())
            or target.name in {".lock", ".secrets.json", "anima.db-wal", "anima.db-shm"}):
        raise PolicyViolation("请将备份保存到记忆库文件之外")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix="anima-export-") as temp:
        snap, packed = Path(temp) / "anima.db", Path(temp) / "backup.zip"
        if db is not None:
            db.backup_to(snap)
        else:
            with (closing(sqlite3.connect((root / "anima.db").resolve().as_uri() + "?mode=ro", uri=True)) as src,
                  closing(sqlite3.connect(snap)) as dest):
                src.backup(dest)
        meta, assets = _inspect(snap)
        created = utcnow()
        with zipfile.ZipFile(packed, "w", compression=zipfile.ZIP_DEFLATED) as z:
            checks = {"anima.db": _stream_into_zip(z, "anima.db", snap, stop)}
            for name, (size, digest) in assets.items():
                path = root / name
                if (not path.is_file() or not path.resolve().is_relative_to(root.resolve())
                        or path.stat().st_size != size or _stream_into_zip(z, name, path, stop) != digest):
                    raise PolicyViolation("知识库附件缺失或损坏，未覆盖已有备份")
                checks[name] = digest
            readme = ("# Anima full backup\n\nKeep this unencrypted archive private.\n\n"
                      f"Created {created}\n\n{json.dumps(meta['counts'])}\n").encode()
            z.writestr("readable/README.md", readme)
            checks["readable/README.md"] = hashlib.sha256(readme).hexdigest()
            manifest = {**meta, "format_version": "1.0", "kind": "full_backup",
                        "created_at": created, "checksums": checks}
            manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode()
            if len(manifest_bytes) > MANIFEST_SIZE:
                raise PolicyViolation("备份清单超出当前版本可恢复的大小，已保留原有备份")
            z.writestr("manifest.json", manifest_bytes)
            # Never replace a known-good archive with one this version cannot restore.
            check_limits(z)
        with packed.open("rb+") as f:
            os.fsync(f.fileno())
        packed.replace(target)
    return {**meta, "path": str(target), "size": target.stat().st_size, "files_count": len(checks)}


def _extract(z: zipfile.ZipFile, stage: Path) -> dict:
    names = z.namelist()
    if "manifest.json" not in names or z.getinfo("manifest.json").file_size > MANIFEST_SIZE:
        raise PolicyViolation("备份缺少有效的 manifest.json")
    if len({n.casefold() for n in names}) != len(names):
        raise PolicyViolation("备份包含重复文件名")
    manifest = json.loads(z.read("manifest.json"))
    if (not isinstance(manifest, dict) or manifest.get("kind") != "full_backup"
            or manifest.get("format_version") != "1.0" or "anima.db" not in names):
        raise PolicyViolation("请选择 Anima 整库备份 ZIP 文件")
    checks = manifest.get("checksums")
    if not isinstance(checks, dict) or set(checks).difference(names):
        raise PolicyViolation("备份包文件缺失，无法校验")
    for info in z.infolist():
        name = info.filename
        if name == "manifest.json":
            continue
        if name not in checks:
            raise PolicyViolation("备份包含未经校验的文件")
        if name not in ("anima.db", "readable/README.md") and not _VAULT.fullmatch(name):
            raise PolicyViolation("非法压缩包路径，备份包含不受支持的文件")
        path = stage / name
        path.parent.mkdir(parents=True, exist_ok=True)
        h = hashlib.sha256()
        with z.open(info) as src, path.open("xb") as dst:
            for block in iter(lambda: src.read(1024 * 1024), b""):
                h.update(block)
                dst.write(block)
        if checks.get(name) != h.hexdigest():
            raise PolicyViolation("备份校验失败，SHA-256 不匹配")
    meta, assets = _inspect(stage / "anima.db")
    if meta["schema_version"] != manifest.get("schema_version") or meta["instance_id"] != manifest.get("instance_id"):
        raise PolicyViolation("备份清单和实际数据来自不同的版本或实例")
    if set(assets) != {n for n in names if n.startswith("files/")}:
        raise PolicyViolation("知识库文件清单不完整")
    for name, (size, digest) in assets.items():
        if checks[name] != digest or (stage / name).stat().st_size != size:
            raise PolicyViolation("附件与数据库中的记录不匹配")
    return {**meta, "created_at": str(manifest.get("created_at", ""))[:40]}


def prepare(z: zipfile.ZipFile, stage: Path, own: Own | None = None) -> dict:
    meta = _extract(z, stage)
    db = Database(stage / "anima.db")
    try:
        with db.tx() as c:
            # Never reactivate an old client. Its access may have been taken away since.
            c.execute("UPDATE app_tokens SET revoked_at=? WHERE revoked_at IS NULL", (utcnow(),))
            c.execute("DELETE FROM settings WHERE key LIKE 'continuity.handoff.%'")
            c.execute("DELETE FROM story_grants")
            c.execute("DELETE FROM digests")
            if own:
                _settle_own(c, meta, own)
            else:
                _settle_foreign(c, meta)
    finally:
        db.close()
    _inspect(stage / "anima.db")
    return meta


def _settle_foreign(c: sqlite3.Connection, meta: dict) -> None:
    # Never look up unrelated local secrets under IDs supplied by an archive. Keep role data and permissions.
    meta["instance_id"] = new_id("app")
    c.execute("UPDATE instance_meta SET value=? WHERE key='instance_id'", (meta["instance_id"],))
    c.execute("DELETE FROM managed_connections")
    # Conversations stay. Talking in the background needs a new approval here.
    c.execute("DELETE FROM settings WHERE key='world.settings'")
    c.execute("DELETE FROM settings WHERE key='nearby'")  # Opened again by the owner, on this computer.
    c.execute("DELETE FROM settings WHERE key LIKE 'model.%'")
    for (pid,) in c.execute("SELECT id FROM model_providers").fetchall():
        c.execute("UPDATE model_providers SET id=?, key_hint='' WHERE id=?", (new_id("provider"), pid))
    row = c.execute("SELECT value_json FROM settings WHERE key='dreaming.policy'").fetchone()
    policy = json.loads(row[0]) if row else {}
    if not isinstance(policy, dict):
        raise PolicyViolation("备份中的模型设置无效")
    policy["paused"] = True
    c.execute("INSERT OR REPLACE INTO settings VALUES ('dreaming.policy',?,?)", (json.dumps(policy), utcnow()))


def _settle_own(c: sqlite3.Connection, meta: dict, own: Own) -> None:
    c.execute("UPDATE managed_connections SET token_id=NULL")
    if own.settings is None or own.providers is None or own.instance_id != meta["instance_id"]:
        # What runs by itself or opens a door is asked for again. The models stay as they were in the copy.
        c.execute("DELETE FROM settings WHERE key IN ('world.settings','nearby')")
        return
    c.execute("DELETE FROM model_providers")
    c.executemany("INSERT INTO model_providers VALUES (?,?,?,?,?,?,?)", own.providers)
    c.execute(f"DELETE FROM settings WHERE {_HERE}")
    c.executemany("INSERT INTO settings VALUES (?,?,?)", own.settings)
