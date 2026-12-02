"""Exclusive data-directory lock.

Single Source of Truth: one data directory may only be opened by one JiuRecall
instance at a time (standalone, server or AstrBot-embedded). Otherwise two hosts
could each believe they own the authoritative memory store.
"""

from __future__ import annotations

import os
from pathlib import Path

from jiurecall.core.errors import InstanceLockedError

if os.name == "nt":
    import msvcrt
else:  # pragma: no cover - exercised on POSIX CI
    import fcntl


class DirectoryLock:
    def __init__(self, data_dir: Path) -> None:
        self.path = Path(data_dir) / ".lock"
        self._fh = None

    def acquire(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fh = open(self.path, "a+b")
        try:
            if os.name == "nt":
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            fh.close()
            raise InstanceLockedError(
                f"数据目录已被另一个 JiuRecall 实例打开：{self.path.parent}"
            ) from exc
        fh.seek(0)
        fh.truncate()
        fh.write(str(os.getpid()).encode())
        fh.flush()
        self._fh = fh

    def release(self) -> None:
        if self._fh is None:
            return
        try:
            if os.name == "nt":
                self._fh.seek(0)
                msvcrt.locking(self._fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(self._fh.fileno(), fcntl.LOCK_UN)
        finally:
            self._fh.close()
            self._fh = None
