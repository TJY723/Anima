#!/usr/bin/env python
"""Read a private backup from stdin and restore it only into a new Docker volume."""

import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

from anima.cli import main
from anima.core.errors import AnimaError


def restore() -> int:
    os.umask(0o077)
    dest = Path("/data/library")
    if sys.stdin.isatty():
        print("请从标准输入提供 Anima 整库 ZIP。", file=sys.stderr)
        return 2
    try:
        # A recovery deployment must be separate from the working service. The CLI also
        # checks the directory under lock, including if another process starts after this.
        # DirectoryLock intentionally leaves a regular .lock after a failed validation.
        # Only the CLI can decide if the lock is held. No other entry is safe to reuse.
        if dest.exists() and any(
            item.name != ".lock" or item.is_symlink() or not item.is_file() for item in dest.iterdir()
        ):
            print("已有记忆库，请使用新的 Compose 项目名恢复。", file=sys.stderr)
            return 2
        with NamedTemporaryFile(dir="/data", suffix=".zip") as temp:
            size = 0
            while chunk := sys.stdin.buffer.read(1024 * 1024):
                size += len(chunk)
                if size > 5 * 1024**3:
                    print("整库 ZIP 超过 5 GiB，已中止。", file=sys.stderr)
                    return 2
                temp.write(chunk)
            temp.flush()
            sys.argv = ["anima", "restore", temp.name, "--data-dir", str(dest)]
            return main()
    except (AnimaError, OSError) as error:
        print(f"无法恢复，请检查备份完整性、数据卷和剩余空间（{type(error).__name__}）。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(restore())
