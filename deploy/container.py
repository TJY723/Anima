"""Single-process container entry point. The CLI also supports an operator-managed key."""

import os
import secrets
import sys
from pathlib import Path

from anima.cli import main


def start() -> int:
    os.umask(0o077)
    # This path is a private tmpfs, never a volume containing a user's memories.
    key = secrets.token_urlsafe(48)
    Path("/run/anima/console").write_text(key, encoding="ascii")
    os.environ["ANIMA_OWNER_TOKEN"] = key
    sys.argv = ["anima", "serve", "--allow-remote", "--host", "0.0.0.0", "--port", "8730"]
    return main()


if __name__ == "__main__":
    raise SystemExit(start())
