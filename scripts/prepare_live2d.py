"""Stage a trusted, user-supplied Cubism Core script for a local WebUI build."""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

CORE = "live2dcubismcore.min.js"
PUBLIC = Path(__file__).resolve().parents[1] / "webui" / "public"


def prepare(source: Path, site: Path) -> str:
    if source.name != CORE or str(source).startswith(("//", "\\\\")) or not source.is_file():
        raise ValueError(f"请选择本机可信来源的 {CORE} 文件")
    if not 0 < source.stat().st_size <= 8 * 1024 * 1024:
        raise ValueError("运行库大小异常，请核对本机的 Cubism SDK for Web")
    data = source.read_bytes()
    # This catches mistakes such as a download page. It does not authenticate a third-party script.
    if data.lstrip().startswith(b"<") or any(tag not in data for tag in (b"Live2DCubismCore", b"Moc", b"Model")):
        raise ValueError("这份文件无法识别为 Cubism Core for Web")
    site = site.resolve()
    target = site / "anima-stage" / "vendor" / CORE
    if target.resolve() != target:
        raise ValueError("运行库目标含有重定向路径，请使用本机目录")
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        with target.open("xb") as out:
            out.write(data)
    except FileExistsError:
        if target.stat().st_size != len(data) or target.read_bytes() != data:
            raise ValueError("目标已有不同的运行库，已保留原文件。请先确认版本和使用许可。") from None
    return hashlib.sha256(data).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help=f"Local {CORE} from your authorized SDK for Web")
    parser.add_argument("--site", type=Path, default=PUBLIC, help="Optional private static root for local verification")
    args = parser.parse_args()
    try:
        digest = prepare(args.source, args.site)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f"Cubism Core 已准备好，SHA-256 {digest}")
    print("仅用于已获授权的本机构建。公开打包时请使用不含 vendor 目录的干净工作树。")


if __name__ == "__main__":
    main()
