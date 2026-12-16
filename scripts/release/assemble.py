"""Assemble an offline review kit from previously verified, version-matched artifacts.

The guide and SHA256SUMS are for distribution integrity. They cannot authenticate
their own origin. No action here publishes anything or starts an executable.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import html
import json
import re
import runpy
import shutil
import tempfile
import tomllib
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text("utf8"))["project"]["version"].replace("rc", "-rc.")
DSH = runpy.run_path(str(ROOT / "src/anima/server/dsh_package.py"))
ADAPTER = ROOT / "adapters/astrbot/astrbot_plugin_anima"
ICONS = {"logo": "webui/public/anima.svg"}
SCREENSHOTS = {
    "windows": "docs/design/rc2/trial.png",
    "server": "docs/design/rc2/server.png",
    "dsh": "docs/design/1.1/dsh.png",
    "owner": "docs/design/rc2/read-only.png",
    "activity": "docs/design/rc2/connections.png",
}


def sha(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def data_image(path: Path) -> str:
    mime = {".png": "image/png", ".svg": "image/svg+xml"}[path.suffix]
    if path.is_symlink():
        raise ValueError("Unexpected symbolic link")
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def files(args: argparse.Namespace) -> dict[str, Path]:
    meta = (ADAPTER / "metadata.yaml").read_text("utf8")
    version = re.search(r"^version: (v\d+\.\d+\.\d+)$", meta, re.M)
    if DSH["VERSION"] != VERSION:
        raise ValueError("Anima and DSH versions differ")
    if not version or not re.fullmatch(r"\d+\.\d+\.\d+(?:-rc\.\d+)?", VERSION):
        raise ValueError("Unexpected release version")
    return {
        "preview": args.windows / "Anima-Preview-x64.exe",
        "regular": args.windows / "Anima-Setup-x64.exe",
        "offline": args.server / f"Anima-Server-linux-amd64-{VERSION}.zip",
        "source": args.server / f"Anima-Server-source-{VERSION}.zip",
        "dsh": args.dsh / DSH["FILENAME"],
        "plugin": args.plugin / f"astrbot_plugin_anima-{version[1]}.zip",
    }


def verify(inputs: dict[str, Path]) -> dict[str, dict]:
    entries = {}
    for key, path in inputs.items():
        checksum = path.with_name(path.name + ".sha256")
        if any(p.is_symlink() or not p.is_file() for p in [path, checksum]):
            raise ValueError(f"Missing or unexpected release file for {key}")
        value = sha(path)
        if checksum.read_text("ascii").split() != [value, path.name]:
            raise ValueError(f"Checksum or filename mismatch for {key}")
        if key == "dsh":
            expected = DSH["build"](ROOT / "adapters/dsh")
            if path.name != DSH["FILENAME"] or value != hashlib.sha256(expected).hexdigest():
                raise ValueError("DSH package differs from the reviewed source")
        if path.suffix == ".zip":
            with zipfile.ZipFile(path) as package:
                if package.testzip() or len(set(package.namelist())) != len(package.namelist()):
                    raise ValueError(f"Invalid archive for {key}")
                if key in ("offline", "source"):
                    version = package.read("anima-server/VERSION.txt").decode().splitlines()[0]
                    if version != f"Anima {VERSION}" or ("anima-server/image.tar" in package.namelist()) != (
                        key == "offline"
                    ):
                        raise ValueError("Unexpected server file or version")
        size = path.stat().st_size
        entries[key] = {
            "name": path.name,
            "sha": value,
            "size": size,
            "label": f"{size / 1024:.0f} KiB" if size < 1024**2 else f"{size / 1024**2:.1f} MiB",
        }
    return entries


def render(entries: dict[str, dict]) -> bytes:
    template = (HERE / "guide.html").read_text(encoding="utf8")
    values = {
        "version": html.escape(VERSION),
        "manifest": json.dumps(entries, ensure_ascii=False, separators=(",", ":")),
        **{name: data_image(ROOT / path) for name, path in {**ICONS, **SCREENSHOTS}.items()},
    }
    for key, item in entries.items():
        values[key + ".name"] = item["name"]
        values[key + ".label"] = item["label"]
    rendered = re.sub(r"\{\{([\w.]+)\}\}", lambda m: values[m[1]], template)
    if "{{" in rendered:
        raise ValueError("Unrendered guide placeholders")
    return rendered.encode("utf8")


def prepare(target: Path, inputs: dict[str, Path], entries: dict[str, dict]) -> None:
    target.mkdir(exist_ok=False)
    for key, source in inputs.items():
        path = target / source.name
        shutil.copyfile(source, path)
        if sha(path) != entries[key]["sha"]:
            raise ValueError("Input changed during assembly")
        path.with_name(path.name + ".sha256").write_text(f"{entries[key]['sha']}  {path.name}\n", "ascii", newline="\n")
    (target / "START.html").write_bytes(render(entries))
    sums = "".join(f"{sha(p)}  {p.name}\n" for p in sorted(target.iterdir()))
    (target / "SHA256SUMS.txt").write_text(sums, "ascii", newline="\n")


def archive(folder: Path, output: Path) -> None:
    with zipfile.ZipFile(output, "x") as z:
        for path in sorted(folder.iterdir()):
            item = zipfile.ZipInfo(f"Anima-{VERSION}/{path.name}")
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            item.compress_type = zipfile.ZIP_STORED if path.suffix == ".zip" else zipfile.ZIP_DEFLATED
            with z.open(item, "w") as dest, path.open("rb") as source:
                shutil.copyfileobj(source, dest)
    with zipfile.ZipFile(output) as z:
        for info in z.infolist():
            with z.open(info) as item:
                if hashlib.file_digest(item, "sha256").hexdigest() != sha(folder / Path(info.filename).name):
                    raise ValueError("Archive integrity check failed")


def assemble(args: argparse.Namespace):
    inputs = files(args)
    entries = verify(inputs)
    dest = args.destination.resolve()
    dest.parent.mkdir(exist_ok=True, parents=True)
    name = f"Anima-{VERSION}-Public.zip"
    if dest.exists():
        raise FileExistsError("Use an unused destination. Earlier builds must be preserved.")
    with tempfile.TemporaryDirectory(prefix="kit-", dir=dest.parent) as temp:
        work = Path(temp) / "release"
        prepare(work, inputs, entries)
        bundle = Path(temp) / name
        archive(work, bundle)
        digest = sha(bundle)
        bundle.rename(work / name)
        (work / (name + ".sha256")).write_text(f"{digest}  {name}\n", encoding="ascii", newline="\n")
        work.rename(dest)
    print(f"{digest}  {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for kind in ("windows", "server", "plugin", "dsh"):
        parser.add_argument(f"--{kind}", type=Path, required=True, help=f"Verified {kind} output folder")
    parser.add_argument("destination", type=Path)
    assemble(parser.parse_args())
