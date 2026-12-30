"""Build the same dependency-free DSH tarball for desktop, Linux and offline releases."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import tarfile
from pathlib import Path

NAME = "dsh-anima-memory"
VERSION = "1.4.0"
FILENAME = f"{NAME}-{VERSION}.tgz"
FILES = (
    "LICENSE",
    "README.md",
    "bridge.js",
    "client.js",
    "cordis.patch.yml",
    "icon.png",
    "index.js",
    "locale/en.json",
    "locale/zh.json",
    "nearby.js",
    "package.json",
    "phone.js",
)
HERE = Path(__file__).resolve().parent


def build(source: Path) -> bytes:
    entries = {}
    for name in FILES:
        path = source / name
        if path.is_symlink() or path.parent.is_symlink() or not path.is_file() or path.stat().st_size > 512 * 1024:
            raise ValueError("Missing or invalid DSH bundle input: " + name)
        data = path.read_bytes()
        if name.endswith(".png"):
            if not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data) > 256 * 1024:
                raise ValueError("Invalid DSH icon")
            entries[name] = data
        else:
            entries[name] = data.replace(b"\r\n", b"\n")
    manifest = json.loads(entries["package.json"])
    if (
        manifest["name"] != NAME
        or manifest["version"] != VERSION
        or manifest.get("scripts")
        or manifest.get("dependencies")
    ):
        raise ValueError("Unexpected DSH package manifest")
    if set(manifest["files"]) | {"package.json"} != set(entries):
        raise ValueError("The DSH package allowlist does not match the public manifest")
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0, compresslevel=9) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for name, data in entries.items():
                entry = tarfile.TarInfo("package/" + name)
                entry.size = len(data)
                entry.mode = 0o644
                archive.addfile(entry, io.BytesIO(data))
    return out.getvalue()


def artifact() -> tuple[bytes, Path | None]:
    packaged = HERE / FILENAME
    if packaged.is_file() and not packaged.is_symlink():
        return packaged.read_bytes(), packaged
    resources = HERE / "dsh_sources"
    if resources.is_dir():
        return build(resources), None
    if HERE.parent.parent.name == "src" and (HERE.parents[2] / "pyproject.toml").is_file():
        return build(HERE.parents[2] / "adapters" / "dsh"), None
    raise FileNotFoundError("DSH package is missing from this installation")


def metadata(*, local: bool) -> dict:
    data, path = artifact()
    return {
        "filename": FILENAME,
        "version": VERSION,
        "sha256": hashlib.sha256(data).hexdigest(),
        "local_path": str(path) if path and local and os.name == "nt" else None,
        # Only a released build knows that this very file is online.
        "url": f"https://github.com/TJY723/Anima/releases/download/v{VERSION}/{FILENAME}" if path else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = build(args.source)
    args.output.mkdir(exist_ok=True, parents=True)
    target = args.output / FILENAME
    if target.exists() and target.read_bytes() != data:
        raise SystemExit("Choose a fresh output directory to keep the previous DSH artifact")
    target.write_bytes(data)
    checksum = hashlib.sha256(data).hexdigest()
    target.with_suffix(".tgz.sha256").write_text(f"{checksum}  {target.name}\n", "ascii", newline="\n")
    print(target.name, checksum)


if __name__ == "__main__":
    main()
