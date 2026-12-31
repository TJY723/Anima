"""Build versioned Compose archives from committed files only. No volumes, mounts or user files."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import runpy
import shutil
import subprocess
import tarfile
import tempfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
check_public = runpy.run_path(str(ROOT / "scripts/public_stage.py"))["check_public"]
BOT = "adapters/astrbot/astrbot_plugin_anima"
INPUTS = (
    "adapters/dsh/icon.png",
    "adapters/dsh/locale/en.json",
    "adapters/dsh/locale/zh.json",
    "adapters/dsh/package.json",
    "adapters/dsh/index.js",
    "adapters/dsh/nearby.js",
    "adapters/dsh/phone.js",
    "adapters/dsh/bridge.js",
    "adapters/dsh/client.js",
    "adapters/dsh/cordis.patch.yml",
    "adapters/dsh/LICENSE",
    "adapters/dsh/README.md",
    "Dockerfile",
    ".dockerignore",
    "compose.yaml",
    "uv.lock",
    "pyproject.toml",
    "LICENSE",
    "NOTICE.md",
    "LICENSES",
    "src/anima",
    "webui/src",
    "webui/public",
    "webui/index.html",
    "webui/vite.config.ts",
    "webui/package.json",
    "webui/package-lock.json",
    "webui/tsconfig.json",
    "deploy/start-server.sh",
    "deploy/container.py",
    "deploy/pair.py",
    "deploy/restore.py",
    "docs/product/server.md",
    BOT,
)
BUILD = b"    build:\n      context: .\n      target: production\n"
BAD = re.compile(rb"(?:anb_|abp_|anm_|adp_|adh_|sk-)[A-Za-z0-9_-]{24,}|[A-Za-z]:[/\\]Users[/\\]|BEGIN [A-Z ]*PRIVATE KEY")


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT)


def committed_inputs(directory: Path) -> str:
    if git("status", "--porcelain", "--", *INPUTS):
        raise ValueError("Finish reviewing the deployment inputs and commit them before packaging.")
    rev = git("rev-parse", "HEAD").decode().strip()
    with zipfile.ZipFile(io.BytesIO(git("archive", "--format=zip", rev, "--", *INPUTS))) as source:
        check_public(item.filename.removeprefix("webui/public/") for item in source.infolist()
                     if not item.is_dir() and item.filename.startswith("webui/public/"))
        for item in source.infolist():
            if item.is_dir():
                continue
            name = item.filename
            if name == "docs/product/server.md":
                continue
            path = directory / name
            if (item.external_attr >> 16) & 0o170000 == 0o120000 or not path.resolve().is_relative_to(directory):
                raise ValueError("Unexpected symlink or path in the release input")
            if any(part in (".git", "node_modules", "__pycache__", ".venv", ".env") for part in path.parts):
                raise ValueError("Non-source file in deployment input")
            if path.suffix.lower() in (".key", ".pem", ".db", ".sqlite", ".sqlite3", ".log", ".pyc", ".zip"):
                raise ValueError("Unexpected deployment input")
            body = source.read(item)
            if BAD.search(body):
                raise ValueError("Review contents of " + name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        guide = source.read("docs/product/server.md").decode().split("## 开发验收", 1)[0].rstrip()
        guide = guide.replace("[Windows 安装版](quick-start.md)", "Windows 安装版")
        guide = guide.replace("../adapters/astrbot.md", "AstrBot.md")
        (directory / "README.md").write_text(guide + "\n", encoding="utf8", newline="\n")
        (directory / "AstrBot.md").write_bytes(source.read(f"{BOT}/README.md"))
    version = tomllib.loads((directory / "pyproject.toml").read_text("utf8"))["project"]["version"]
    display = version.replace("rc", "-rc.")
    if display != json.loads((directory / "webui/package.json").read_bytes())["version"]:
        raise ValueError("Inconsistent project version")
    (directory / "VERSION.txt").write_text(f"Anima {display}\nSource {rev}\n", encoding="ascii", newline="\n")
    if (directory / "compose.yaml").read_bytes().count(BUILD) != 1:
        raise ValueError("Review the Compose build configuration before exporting an offline copy")
    return display


def zip_distribution(directory: Path, output: Path) -> None:
    members = sorted(file for file in directory.rglob("*") if file.is_file())
    paths = {}
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for path in members:
            name = "anima-server/" + path.relative_to(directory).as_posix()
            item = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (0o100755 if name.endswith(".sh") else 0o100644) << 16
            item.compress_type = zipfile.ZIP_DEFLATED
            with z.open(item, "w") as into, path.open("rb") as source:
                shutil.copyfileobj(source, into, 1024 * 1024)
            paths[name] = digest(path)
    with zipfile.ZipFile(output) as z:
        if z.namelist() != list(paths):
            raise ValueError("Archive manifest mismatch")
        for name in z.namelist():
            with z.open(name) as source:
                if hashlib.file_digest(source, "sha256").hexdigest() != paths[name]:
                    raise ValueError("Archive integrity check failed")
    checksum = f"{digest(output)}  {output.name}\n"
    with output.with_suffix(".zip.sha256").open("x", encoding="ascii", newline="\n") as file:
        file.write(checksum)
    print(checksum.strip(), flush=True)


def offline(directory: Path, version: str) -> None:
    docker = ["docker"]
    daemon = subprocess.check_output([*docker, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]).decode()
    if os.environ.get("DOCKER_HOST") or not daemon.startswith(("unix://", "npipe://")):
        raise ValueError("Use a local Linux Docker engine.")
    architecture = subprocess.check_output([*docker, "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"]).strip()
    if architecture != b"linux/amd64":
        raise ValueError("The offline package currently supports linux/amd64.")
    iid = directory.parent / "image-id"
    subprocess.run([*docker, "build", "--target", "production", "--iidfile", str(iid), "."], cwd=directory, check=True)
    image = iid.read_text("ascii").strip()
    if not re.fullmatch("sha256:[a-f0-9]{64}", image):
        raise ValueError("Unexpected image identifier")
    target = directory / "image.tar"
    # Export by immutable ID. Converting a running container would also include runtime state.
    subprocess.run([*docker, "image", "save", "-o", str(target), image], check=True)
    with tarfile.open(target) as tar:
        stream = tar.extractfile("manifest.json")
        if not stream:
            raise ValueError("Missing image manifest")
        manifest = json.load(stream)
        if len(manifest) != 1 or manifest[0].get("RepoTags"):
            raise ValueError("Images must be exported without registry tags")
        config = tar.extractfile(manifest[0]["Config"])
        if not config:
            raise ValueError("Invalid image configuration")
        data = config.read()
        if BAD.search(data) or "sha256:" + hashlib.sha256(data).hexdigest() != image:
            raise ValueError("Image identifier or privacy check failed")
        spec = json.loads(data)
        if (spec["os"], spec["architecture"], spec["config"]["User"]) != ("linux", "amd64", "10001:10001"):
            raise ValueError("Unexpected platform or default user")
    checksum = digest(target)
    (directory / "deploy/image-id.txt").write_text(image + "\n", encoding="ascii", newline="\n")
    (directory / "image.tar.sha256").write_text(f"{checksum}  image.tar\n", encoding="ascii", newline="\n")
    compose = directory / "compose.yaml"
    tag = f"anima-local:{version}-amd64-{image[7:19]}"
    mode = f"    image: {tag}\n    pull_policy: never\n".encode()
    compose.write_bytes(compose.read_bytes().replace(BUILD, mode))
    print("Image", image, flush=True)


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--offline", action="store_true", help="Also build and export a Linux x86-64 image")
    args = cli.parse_args()
    destination = args.output.resolve()
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="anima-package-") as temp:
        root = Path(temp).resolve() / "anima-server"
        version = committed_inputs(root)
        source = destination / f"Anima-Server-source-{version}.zip"
        bundle = destination / f"Anima-Server-linux-amd64-{version}.zip"
        for path in [source, bundle] if args.offline else [source]:
            if path.exists() or path.with_suffix(".zip.sha256").exists():
                raise FileExistsError("Preserve earlier builds. Choose a new output folder.")
        zip_distribution(root, source)
        if args.offline:
            offline(root, version)
            zip_distribution(root, bundle)


if __name__ == "__main__":
    main()
