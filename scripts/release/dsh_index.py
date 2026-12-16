"""Create a DSH Discover feed pinned to a reviewed commit. Never publishes it."""

from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKAGE = "adapters/dsh"


def document(commit: str, timestamp: int) -> dict:
    if not re.fullmatch("[0-9a-f]{40}", commit) or not 0 <= timestamp < 100_000_000_000:
        raise ValueError("Expected a full Git commit ID and a Unix timestamp in seconds")
    root = ROOT / PACKAGE
    manifest = json.loads((root / "package.json").read_text("utf8"))
    locales = {lang: json.loads((root / "locale" / f"{lang}.json").read_text("utf8"))["meta"] for lang in ("en", "zh")}
    icon = base64.b64encode((root / "icon.png").read_bytes()).decode("ascii")
    url = manifest["homepage"] + ".git"
    version = {
        "version": manifest["version"],
        "publishTimestamp": timestamp,
        "engines": {"dsh": manifest["engines"]["dsh"]},
        "source": {"type": "git", "url": url, "commit": commit, "path": PACKAGE},
    }
    plugin = {
        "name": manifest["name"],
        "title": {lang: info["title"] for lang, info in locales.items()},
        "description": {lang: info["description"] for lang, info in locales.items()},
        "icon": "data:image/png;base64," + icon,
        "author": "Anima Contributors",
        "homepage": manifest["homepage"],
        "repository": {"url": url, "directory": PACKAGE},
        "metadata": {"category": "memory", "keywords": ["memory", "persona", "记忆", "灵魂", "Anima"]},
        "versions": [version],
    }
    return {
        "format": 1,
        "title": "Anima",
        "metadata": {"categories": {"memory": {"title": {"zh": "记忆", "en": "Memory"}}}},
        "plugins": [plugin],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New output file outside the checkout")
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(ROOT):
        raise SystemExit("Choose an output path outside this checkout")
    if subprocess.check_output(["git", "status", "--porcelain", "--", PACKAGE], cwd=ROOT):
        raise SystemExit("Commit the plugin before generating a pinned index")
    revision, stamp = subprocess.check_output(["git", "log", "-1", "--format=%H %ct"], cwd=ROOT, text=True).split()
    data = document(revision, int(stamp))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    with args.output.open("x", encoding="utf8", newline="\n") as f:
        f.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
