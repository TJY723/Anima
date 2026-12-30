"""Build the installable adapter ZIP from an allowlist, without a Git checkout or user state."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NAME = "astrbot_plugin_anima"
PLUGIN = ROOT / "adapters" / "astrbot" / NAME
FILES = ("main.py", "bridge.py", "metadata.yaml", "_conf_schema.json", "logo.png", "README.md", "LICENSE", "NOTICE.md",
         *("views/home/" + name for name in ("index.html", "style.css", "app.js", "flame.js", "icon.svg")))


def package(folder: Path) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    meta = (PLUGIN / "metadata.yaml").read_text("utf8")
    version = re.search(r"^version: (v\d+\.\d+\.\d+)$", meta, re.M)
    if not version or f"name: {NAME}\n" not in meta:
        raise ValueError("Review metadata before packaging")
    target = folder / f"{NAME}-{version[1]}.zip"
    digest = target.with_suffix(".zip.sha256")
    if target.exists() or digest.exists():
        raise FileExistsError("Choose a new output directory to preserve earlier packages.")
    files = {}
    for name in FILES:
        path = PLUGIN / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(name)
        body = path.read_bytes()
        if name.endswith(".py"):
            compile(body, name, "exec")
        if name.endswith(".json"):
            if json.loads(body)["connections"]["default"] != "":
                raise ValueError("The plugin must be unpaired by default")
        if name.endswith(".png") and not body.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Logo must be a PNG")
        if re.search(rb"(?:anb_|abp_|anm_|sk-)[a-zA-Z0-9_-]{20,}|[A-Za-z]:[/\\]Users[/\\]", body):
            raise ValueError("Check for credentials or local paths in " + name)
        files[name] = body
    with zipfile.ZipFile(target, "x") as z:
        for name, body in files.items():
            entry = zipfile.ZipInfo(f"{NAME}/{name}", date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as z:
        if z.testzip() or target.stat().st_size > 16_000_000 or len(z.namelist()) != len(FILES):
            raise ValueError("Invalid or oversized plugin archive")
        for name, body in files.items():
            if z.read(f"{NAME}/{name}") != body:
                raise ValueError("Different archive contents: " + name)
    checksum = f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target.name}\n"
    digest.write_text(checksum, encoding="ascii", newline="\n")
    sys.stdout.write(checksum)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Folder for the plugin ZIP and matching SHA-256 file")
    package(parser.parse_args().output)
