"""The AstrBot plugin ZIP, offered from the connection page so nobody has to look for it."""

from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path

NAME = "astrbot_plugin_anima"
FILES = ("main.py", "bridge.py", "metadata.yaml", "_conf_schema.json", "logo.png", "README.md", "LICENSE", "NOTICE.md",
         *("views/home/" + name for name in ("index.html", "style.css", "app.js", "flame.js", "icon.svg")))
HERE = Path(__file__).resolve().parent


def build(source: Path) -> tuple[str, bytes]:
    """The same bytes as scripts/astrbot/package.py, which also checks a release for secrets."""
    found = re.search(r"^version: (v\d+\.\d+\.\d+)$", (source / "metadata.yaml").read_text("utf8"), re.M)
    if not found:
        raise ValueError("The plugin has no version")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name in FILES:
            entry = zipfile.ZipInfo(f"{NAME}/{name}", date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, (source / name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return f"{NAME}-{found[1]}.zip", out.getvalue()


def artifact() -> tuple[str, bytes]:
    for packaged in HERE.glob(NAME + "-v*.zip"):
        return packaged.name, packaged.read_bytes()
    for source in (HERE / "astrbot_sources", HERE.parents[2] / "adapters" / "astrbot" / NAME):
        if (source / "metadata.yaml").is_file():
            return build(source)
    raise FileNotFoundError("The AstrBot plugin is missing from this installation")
