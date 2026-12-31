"""Build the offline x64 installer with the Windows .NET Framework compiler."""

from __future__ import annotations

import hashlib
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
import tomllib
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "dist"
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text("utf8"))["project"]["version"]
DISPLAY_VERSION = VERSION.replace("rc", "-rc.")
NUMERIC_VERSION = VERSION.split("rc")[0]
# https://www.python.org/downloads/release/python-31317/
EMBED = "python-3.13.17-embed-amd64.zip"
SHA256 = "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38"
UI = ROOT / "src/anima/server/webui"
check_public = runpy.run_path(str(ROOT / "scripts/public_stage.py"))["check_public"]


def run(*args, cwd=ROOT):
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def compile_host(target: Path, archive: Path | None = None, *, preview: bool = False):
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    options = []
    if archive:
        manifest = archive.with_suffix(".sha256")
        with zipfile.ZipFile(archive) as z, manifest.open("w", encoding="utf8", newline="\n") as dest:
            dest.write(hashlib.sha256(archive.read_bytes()).hexdigest() + "\n")
            for name in z.namelist():
                dest.write(f"{hashlib.sha256(z.read(name)).hexdigest()}\t{name}\n")
        defines = "/define:SETUP,PREVIEW" if preview else "/define:SETUP"
        options = [defines, f"/resource:{archive},Anima.zip", f"/resource:{manifest},Anima.sha256"]
    run(compiler, "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
        "/reference:System.IO.Compression.dll", "/reference:Microsoft.CSharp.dll",
        f"/win32icon:{HERE / 'anima.ico'}", f"/out:{target}", *options, HERE / "Anima.cs", HERE / "LoginShortcut.cs")


def prepare(tmp: Path) -> tuple[Path, Path]:
    embed = OUT / "runtime" / EMBED
    embed.parent.mkdir(parents=True, exist_ok=True)
    if not embed.exists():
        with urllib.request.urlopen(f"https://www.python.org/ftp/python/3.13.17/{EMBED}", timeout=90) as r:
            raw = r.read()
        if hashlib.sha256(raw).hexdigest() != SHA256:
            raise RuntimeError("Unexpected Python download")
        embed.write_bytes(raw)
    if hashlib.sha256(embed.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError("Python archive checksum mismatch")
    uv = shutil.which("uv") or Path.home() / ".local/bin/uv.exe"
    requirements = tmp / "runtime.txt"
    run(uv, "export", "--locked", "--no-dev", "--extra", "server", "--no-emit-project", "--quiet",
        "--format", "requirements-txt", "--output-file", requirements)
    packages = tmp / "packages"
    run(uv, "pip", "install", "--quiet", "--link-mode", "copy", "--python-version", "3.13.17", "--target",
        packages, "--python-platform", "x86_64-pc-windows-msvc", "--only-binary", ":all:", "--require-hashes",
        "-r", requirements)
    return embed, packages


def notices(z: zipfile.ZipFile):
    web = ROOT / "webui"
    for name, spec in json.loads((web / "package-lock.json").read_bytes())["packages"].items():
        if not name or spec.get("dev") or not name.startswith("node_modules/") or ".." in Path(name).parts:
            continue
        for path in (web / name).glob("*"):
            if path.is_file() and re.match(r"^(licen[cs]e|notice|ofl|copying)([.-]|$)", path.name, re.I):
                z.write(path, "licenses/web/" + name.removeprefix("node_modules/") + "/" + path.name)
    for path in [ROOT / "LICENSE", ROOT / "NOTICE.md", *(ROOT / "LICENSES").glob("*.txt")]:
        z.write(path, path.relative_to(ROOT).as_posix())


def pack(tmp: Path, zip_path: Path):
    check_public(file.relative_to(UI).as_posix() for file in UI.rglob("*") if file.is_file())
    embed, packages = prepare(tmp)
    launcher = tmp / "Anima.exe"
    compile_host(launcher)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(launcher, launcher.name)
        notices(z)
        with zipfile.ZipFile(embed) as py:
            for name in py.namelist():
                if not name.endswith("._pth"):
                    z.writestr("runtime/" + name, py.read(name))
        z.writestr("runtime/python313._pth", "python313.zip\n.\npackages\npackages/win32\npackages/win32/lib\n")
        for file in sorted(packages.rglob("*")):
            rel = file.relative_to(packages)
            if not file.is_file() or file.suffix.lower() in {".pyc", ".exe", ".pth", ".pdb"}:
                continue
            if set(rel.parts) & {"Scripts", "bin", "__pycache__", "test", "tests", "demos", "Demos"}:
                continue
            if file.name in {"direct_url.json", "RECORD", "uv_cache.json"}:
                continue
            z.write(file, "runtime/packages/" + rel.as_posix())
        adapter = runpy.run_path(str(ROOT / "src/anima/server/dsh_package.py"))
        z.writestr("runtime/anima/server/" + adapter["FILENAME"], adapter["build"](ROOT / "adapters/dsh"))
        plugin = runpy.run_path(str(ROOT / "src/anima/server/astrbot_package.py"))
        name, data = plugin["build"](ROOT / "adapters/astrbot" / plugin["NAME"])
        z.writestr("runtime/anima/server/" + name, data)
        # Ship only selected code and freshly built assets, never a checkout or the user's data.
        files = (list((ROOT / "src/anima").rglob("*.py")) + list((ROOT / "src/anima/core/schema").glob("*.sql"))
                 + list(UI.rglob("*")))
        for file in sorted(files):
            if file.is_file() and file.suffix in {".py", ".sql", ".html", ".css", ".js", ".woff2", ".woff", ".svg", ".png"}:
                z.write(file, "runtime/" + file.relative_to(ROOT / "src").as_posix())


def verify(zpath: Path):
    home = str(Path.home())
    markers = [home, home.replace("\\", "/"), home.replace("\\", "\\\\")]
    with zipfile.ZipFile(zpath) as z:
        names = z.namelist()
        prefix = "runtime/anima/server/webui/"
        check_public(name.removeprefix(prefix) for name in names if name.startswith(prefix))
        if len({n.casefold() for n in names}) != len(names):
            raise RuntimeError("Duplicate payload entry")
        for entry in names:
            if (re.search(r"[:\\\x00-\x1f]", entry) or entry.startswith("/") or ".." in Path(entry).parts or
                    re.search(r"(?i)(\.db|\.log|\.anima|\.pem\.key|\.env|\.bak|\.pyc)$", entry)):
                raise RuntimeError("Unexpected payload entry " + entry)
            data = z.read(entry).lower()
            if any(m.lower().encode(enc) in data for m in markers for enc in ["utf8", "utf-16le"]):
                raise RuntimeError("Personal build path found in " + entry)


def main():
    if sys.platform != "win32":
        raise SystemExit("Build on 64-bit Windows with Python 3.11+, Node, uv and .NET Framework 4.8.")
    host = (HERE / "Anima.cs").read_text("utf8")
    if (f'AssemblyVersion("{NUMERIC_VERSION}.0")' not in host or
            f'AssemblyFileVersion("{NUMERIC_VERSION}.0")' not in host or
            f'AssemblyInformationalVersion("{DISPLAY_VERSION}")' not in host or
            json.loads((ROOT / "webui/package.json").read_bytes())["version"] != DISPLAY_VERSION or
            f'__version__ = "{VERSION}"' not in (ROOT / "src/anima/__init__.py").read_text("utf8")):
        raise SystemExit("Update the app, WebUI and Windows assembly versions before packaging.")
    OUT.mkdir(exist_ok=True)
    npm = shutil.which("npm.cmd")
    if not npm:
        raise SystemExit("Install Node.js first.")
    run(npm, "ci", "--no-fund", "--no-audit", cwd=ROOT / "webui")
    run(npm, "run", "build", cwd=ROOT / "webui")
    with tempfile.TemporaryDirectory(dir=OUT) as directory:
        tmp = Path(directory)
        archive = tmp / "Anima.zip"
        pack(tmp, archive)
        verify(archive)
        version_dir = OUT / DISPLAY_VERSION
        version_dir.mkdir(exist_ok=True)
        for kind in ("Setup", "Preview"):
            setup = version_dir / f"Anima-{kind}-x64.exe"
            compile_host(setup, archive, preview=kind == "Preview")
            digest = hashlib.sha256(setup.read_bytes()).hexdigest()
            setup.with_suffix(".exe.sha256").write_text(f"{digest}  {setup.name}\n", encoding="ascii")
            print(VERSION, setup.name, setup.stat().st_size, digest)


if __name__ == "__main__":
    main()
