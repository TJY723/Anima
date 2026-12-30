"""A copy of the whole library every day, without being asked.

What is chosen here belongs to this computer and not to the library, so it lives in a small file beside
the database. A damaged or exchanged library can then never take the way back with it.
"""

from __future__ import annotations

import logging
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
import zipfile
from collections.abc import Iterable
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, Field, ValidationError

from anima.core.db import Database, utcnow
from anima.core.errors import AnimaError, Conflict, NotFound, PolicyViolation
from anima.core.lock import DirectoryLock
from anima.core.services import recovery
from anima.core.services.archive import ArchiveService
from anima.core.services.backup_io import Own, Stopped, sha256

log = logging.getLogger("anima.backups")

FOLDER = "backups"
NAME = re.compile(r"Anima-auto-(\d{4}-\d\d-\d\d-\d{6})-[0-9a-f]{8}\.zip")
WEEKS = 4  # Beyond the daily ones, one of each week for this long.
SAME_DAY = 5
CAP = 10 * 1024**3
ROOM = 512 * 1024**2  # Never fill a disk to the brim.
RETRY = 3600


def _stamp(value: str) -> str:
    if datetime.fromisoformat(value).tzinfo is None:
        raise ValueError
    return value


Stamp = Annotated[str, AfterValidator(_stamp)]


class Kept(BaseModel):
    path: str
    at: Stamp
    size: int = Field(ge=0)
    sha256: str = Field(pattern="^[0-9a-f]{64}$")
    memories: int = 0


class _State(BaseModel):
    mark: str = Field(default_factory=lambda: secrets.token_hex(4), pattern="^[0-9a-f]{8}$")
    on: bool = True
    keep: int = Field(7, ge=1, le=60)
    folder: str = ""
    kept: list[Kept] = Field(default_factory=list)
    last: Stamp | None = None
    tried: Stamp | None = None
    error: str = ""
    broken: bool = False
    aside: str = ""  # The chosen folder that could not be reached, so this computer took the copy instead.


class BackupIn(BaseModel):
    on: bool
    keep: int = Field(ge=1, le=60)
    folder: str = Field("", max_length=300)


def _now() -> datetime:
    return datetime.now().astimezone()


def _local(iso: str) -> datetime:
    return datetime.fromisoformat(iso).astimezone()


def _file(root: Path) -> Path:
    return root / FOLDER / "auto.json"


def _load(root: Path) -> _State:
    try:
        return _State.model_validate_json(_file(root).read_bytes())
    except (OSError, ValidationError):
        return _State()  # An unreadable note never stops the backups. Old files stay where they are.


def _save(root: Path, state: _State) -> None:
    recovery._write(_file(root), state.model_dump())


def fading(kept: Iterable[Kept], keep: int) -> list[Kept]:
    """Which copies have had their time: the last days stay, then one a week, and not more than the disk should bear."""
    rows = sorted(kept, key=lambda k: _local(k.at), reverse=True)
    days: dict[Any, list[Kept]] = {}
    for one in rows:
        days.setdefault(_local(one.at).date(), []).append(one)
    order = list(days)
    # Several copies on the newest day were made on purpose, perhaps right before something risky.
    stay = days[order[0]][:SAME_DAY] if order else []
    stay += [days[d][0] for d in order[1:keep]]
    weekly: dict[Any, Kept] = {}
    for d in order[keep:]:
        weekly[d.isocalendar()[:2]] = days[d][0]  # The first of each week, which reaches back furthest.
    stay += list(weekly.values())[:WEEKS]
    while len(stay) > 2 and sum(k.size for k in stay) > CAP:
        stay.pop()
    return [k for k in rows if k not in stay]


def broken(path: Path) -> bool:
    """The database file itself can no longer be read, as after a power cut or a failing disk."""
    if not path.is_file():
        return False
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, timeout=5)) as conn:
            return conn.execute("PRAGMA quick_check(1)").fetchone() != ("ok",)
    except sqlite3.DatabaseError as exc:
        return ((getattr(exc, "sqlite_errorcode", 0) or 0) & 0xFF) in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB)


def ailing(root: Path) -> str:
    """Looked at before the library is opened: ``broken``, ``gone``, or nothing to worry about."""
    try:
        if recovery._read(root)["state"] in ("pending", "saving", "installing", "rolling_back"):
            return ""  # A switch is on its way and has its own way back.
    except (AnimaError, OSError, ValueError):
        return ""
    db = root / "anima.db"
    if not db.is_file() or not db.stat().st_size:
        return "gone" if way_back(root) else ""
    return "broken" if broken(db) else ""


def way_back(root: Path) -> list[Kept]:
    return sorted((k for k in _load(root).kept if Path(k.path).is_file()), key=lambda k: _local(k.at), reverse=True)


def bring_back(root: Path) -> Kept | None:
    """Put the newest sound copy in the place of a library that no longer opens. The old files are kept."""
    root = root.resolve()
    lock = DirectoryLock(root)
    lock.acquire()
    try:
        for one in way_back(root):
            try:
                with tempfile.TemporaryDirectory(dir=root, prefix="restore-") as temp:
                    copy, stage = Path(temp) / "backup.zip", Path(temp) / "data"
                    stage.mkdir()
                    shutil.copyfile(one.path, copy)
                    if sha256(copy) != one.sha256:
                        continue
                    ArchiveService.prepare_restore(copy, stage, Own())
                    recovery.queue(root, secrets.token_hex(16), stage, recovery.fingerprint(stage))
            except (PolicyViolation, OSError):
                continue
            return one if recovery.activate_pending(root) == "complete" else None
        return None
    finally:
        lock.release()


def other_drives(root: Path) -> list[str]:
    """Places on another drive the owner can pick with one click. Only this computer's own and plugged-in disks."""
    if os.name != "nt":
        return []
    import ctypes

    here, found = root.resolve().drive.upper(), []
    held = ctypes.windll.kernel32.GetLogicalDrives()
    for n in range(26):
        drive = chr(65 + n) + ":"
        if not held >> n & 1 or drive == here or ctypes.windll.kernel32.GetDriveTypeW(drive + "\\") not in (2, 3):
            continue
        try:
            if shutil.disk_usage(drive + "\\").free > 2 * ROOM:
                found.append(drive + "\\Anima 备份")
        except OSError:
            continue
    return found[:4]


def _size(n: float) -> str:
    return f"{n / 1024**3:.1f} GB" if n >= 1024**3 else f"{max(1, round(n / 1024**2))} MB"


class Backups:
    wait = 60.0  # Let the program finish starting first.

    def __init__(self, root: Path, db: Database, archive: ArchiveService) -> None:
        self.root = root.resolve()
        self.db = db
        self.archive = archive
        self._state = _load(self.root)
        self._born = time.monotonic()
        self._looked = False
        self._busy = threading.Lock()
        self._lock = threading.RLock()

    # ------------------------------------------------------------------ when

    def tick(self, stop: threading.Event | None = None) -> None:
        if time.monotonic() - self._born < self.wait or not self._due():
            return
        self._looked = True
        try:
            if not self._empty():
                self.make(stop)
        except Exception as exc:  # The rest of the background work goes on without it.
            log.warning("No automatic backup this time (%s)", type(exc).__name__)

    def _due(self) -> bool:
        s = self._state
        if not s.on:
            return False
        if s.error and s.tried:
            since = (_now() - _local(s.tried)).total_seconds()
            # Whatever stood in the way may be gone after a restart. Otherwise ask again now and then.
            return not self._looked or not 0 <= since < RETRY
        return not s.last or _local(s.last).date() != _now().date()

    def _empty(self) -> bool:
        return not self.db.query_one(
            "SELECT EXISTS(SELECT 1 FROM memories) OR EXISTS(SELECT 1 FROM raw_events)"
            " OR EXISTS(SELECT 1 FROM principals WHERE kind!='user')")[0]

    # ------------------------------------------------------------------ making one

    @property
    def _own(self) -> Path:
        return self.root / FOLDER

    def make(self, stop: threading.Event | None = None) -> Kept | None:
        """One copy now. ``None`` when the program was closed in the middle."""
        if not self._busy.acquire(blocking=False):
            raise Conflict("正在备份，请稍等一下")
        try:
            tried, failed, aside = utcnow(), "", ""
            chosen = Path(self._state.folder) if self._state.folder else self._own
            for folder in dict.fromkeys((chosen, self._own)):
                try:
                    kept = self._write(folder, stop)
                except Stopped:
                    return None
                except (AnimaError, OSError, sqlite3.Error, zipfile.BadZipFile) as exc:
                    failed = self._words(exc, folder)
                    if not isinstance(exc, OSError):
                        break  # Another folder would not help.
                    aside = str(folder)
                else:
                    self._done(kept, tried, aside)
                    return kept
            with self._lock:
                self._state.tried, self._state.error = tried, failed
                self._state.broken = broken(self.db.path)
                self._keep_state()
            raise PolicyViolation("没有存成：" + failed)
        finally:
            self._busy.release()

    def _write(self, folder: Path, stop: threading.Event | None) -> Kept:
        if folder == self._own:
            folder.mkdir(exist_ok=True)
        elif not folder.is_dir():
            raise FileNotFoundError(folder)
        self._sweep(folder)
        need, free = self._need(), shutil.disk_usage(folder).free
        if free < need + ROOM:
            raise _NoRoom(f"磁盘空间不够，这次大约要 {_size(need + ROOM)}，只剩 {_size(free)}")
        now = _now()
        while (target := folder / f"Anima-auto-{now:%Y-%m-%d-%H%M%S}-{self._state.mark}.zip").exists():
            now += timedelta(seconds=1)
        made = self.archive.export_full_backup(target, stop)
        try:
            # Read what really arrived on the disk. A copy nobody can open is worse than an error.
            with zipfile.ZipFile(target) as z:
                for name in z.namelist():
                    with z.open(name) as inside:
                        while inside.read(1024 * 1024):
                            if stop and stop.is_set():
                                raise Stopped
            digest = sha256(target)
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return Kept(path=str(target), at=now.isoformat(timespec="seconds"), size=target.stat().st_size,
                    sha256=digest, memories=made["counts"]["memories"])

    def _need(self) -> int:
        try:
            files = self.db.query_one("SELECT COALESCE(SUM(size),0) FROM files")[0]
        except sqlite3.Error:
            files = 0
        return 2 * sum(p.stat().st_size for p in (self.db.path, Path(str(self.db.path) + "-wal")) if p.is_file()) + files

    @staticmethod
    def _sweep(folder: Path) -> None:
        """What a sudden end of the program left half written."""
        for left in folder.glob("anima-export-*"):
            try:
                if (left.is_dir() and not left.is_symlink() and time.time() - left.stat().st_mtime > 86400
                        and {p.name for p in left.iterdir()} <= {"anima.db", "anima.db-journal", "backup.zip"}):
                    shutil.rmtree(left)
            except OSError:
                continue

    def _done(self, kept: Kept, tried: str, aside: str) -> None:
        with self._lock:
            s = self._state
            s.kept.append(kept)
            s.last, s.tried, s.error, s.broken, s.aside = kept.at, tried, "", False, aside
            old = {k.path for k in fading(s.kept, s.keep)}
            s.kept = [k for k in s.kept if not (self._drop(Path(k.path)) if k.path in old else self._vanished(Path(k.path)))]
            self._keep_state()

    @staticmethod
    def _vanished(path: Path) -> bool:
        """Thrown away by the owner. A drive that is only unplugged comes back."""
        try:
            return path.parent.is_dir() and not path.exists()
        except OSError:
            return False

    def _drop(self, path: Path) -> bool:
        # Only ever a file this library wrote and noted down itself.
        if not NAME.fullmatch(path.name) or path.is_symlink():
            return True
        try:
            path.unlink()
            return True
        except FileNotFoundError:
            return self._vanished(path)
        except OSError:
            return False

    def _words(self, exc: Exception, folder: Path) -> str:
        if isinstance(exc, _NoRoom):
            return str(exc)
        if isinstance(exc, FileNotFoundError):
            return f"找不到文件夹 {folder}"
        if isinstance(exc, OSError):
            return f"写不进文件夹 {folder}，请检查它的权限"
        if broken(self.db.path):
            return "记忆库里有读不出来的地方"
        return str(exc) if isinstance(exc, AnimaError) else "存好的文件没有通过检查"

    def _keep_state(self) -> None:
        try:
            _save(self.root, self._state)
        except OSError as exc:
            log.warning("The list of automatic backups was not saved (%s)", type(exc).__name__)

    # ------------------------------------------------------------------ what the owner sees and chooses

    def page(self) -> dict[str, Any]:
        with self._lock:
            s = self._state.model_copy(deep=True)
        items = {}
        for one in s.kept:
            path = Path(one.path)
            try:
                if path.is_file():
                    items[path.name] = {"name": path.name, "at": one.at, "size": one.size, "memories": one.memories,
                                        "mine": True, "aside": bool(s.folder) and path.parent == self._own}
            except OSError:
                continue
        for folder in dict.fromkeys((self._own, Path(s.folder or self._own))):
            for path, size in self._found(folder):
                items.setdefault(path.name, {"name": path.name, "at": self._from_name(path.name), "size": size,
                                             "memories": None, "mine": False, "aside": False})
        rows = sorted(items.values(), key=lambda i: _local(i["at"]), reverse=True)
        return {"on": s.on, "keep": s.keep, "weeks": WEEKS, "folder": s.folder, "home": str(self._own), "items": rows,
                "total": sum(i["size"] for i in rows), "last": s.last, "error": s.error, "broken": s.broken,
                "aside": s.aside, "busy": self._busy.locked()}

    @staticmethod
    def _found(folder: Path) -> list[tuple[Path, int]]:
        try:
            return [(p, p.stat().st_size) for p in folder.glob("Anima-auto-*.zip")
                    if NAME.fullmatch(p.name) and p.is_file() and not p.is_symlink()]
        except OSError:
            return []

    @staticmethod
    def _from_name(name: str) -> str:
        try:
            return datetime.strptime(NAME.fullmatch(name)[1], "%Y-%m-%d-%H%M%S").astimezone().isoformat()
        except (ValueError, OverflowError, OSError):
            return (_now() - timedelta(days=3650)).isoformat(timespec="seconds")

    def find(self, name: str) -> tuple[Path, str | None]:
        """The file behind a name from the list, with its digest when this library wrote it."""
        if NAME.fullmatch(name):
            for one in self._state.kept:
                if Path(one.path).name == name and Path(one.path).is_file():
                    return Path(one.path), one.sha256
            for folder in (self._own, Path(self._state.folder or self._own)):
                for path, _ in self._found(folder):
                    if path.name == name:
                        return path, None
        raise NotFound("这份备份已经不在了，请刷新看看")

    def configure(self, body: BackupIn) -> dict[str, Any]:
        folder = self._checked(body.folder) if body.folder.strip() else ""
        with self._lock:
            s = self._state
            if folder != s.folder:
                s.aside = ""
            s.on, s.keep, s.folder = body.on, body.keep, folder
            if not s.on:
                s.error = ""
            _save(self.root, s)
        return self.page()

    def _checked(self, given: str) -> str:
        path = Path(given.strip().strip('"')).expanduser()
        if not path.is_absolute():
            raise PolicyViolation("请写完整的位置，例如 E:\\Anima 备份" if os.name == "nt" else "请写完整的位置，例如 /mnt/disk/anima")
        try:
            path = path.resolve()
            if path == self._own:
                return ""
            if path.is_relative_to(self.root):
                raise PolicyViolation("这里放着正在用的记忆库，请换一个文件夹")
            if path.exists() and not path.is_dir():
                raise PolicyViolation("这是一个文件，请写文件夹的位置")
            if not path.parent.is_dir():
                raise PolicyViolation(f"找不到 {path.parent}，请检查有没有写错，或者硬盘有没有接上")
            path.mkdir(exist_ok=True)
            with tempfile.TemporaryFile(dir=path, prefix="anima-try-") as probe:
                probe.write(b"Anima")
        except (OSError, ValueError) as exc:
            raise PolicyViolation("这个文件夹写不进去，请换一个，或者检查它的权限") from exc
        return str(path)

    def trouble(self) -> dict[str, Any] | None:
        """For the home page: only what the owner should do something about."""
        with self._lock:
            s = self._state
            if s.broken:
                return {"kind": "broken", "text": s.error, "last": max((k.at for k in s.kept), key=_local, default=None)}
            return {"kind": "failed", "text": s.error, "last": s.last} if s.on and s.error else None


class _NoRoom(OSError):
    pass
