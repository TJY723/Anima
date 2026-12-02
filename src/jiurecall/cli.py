"""Command line: ``jiurecall serve`` starts the standalone server (WebUI + REST API)."""

from __future__ import annotations

import argparse
import os
import sys
import threading
import webbrowser
from pathlib import Path

DEFAULT_PORT = 8730
WEBUI_DIR = Path(__file__).parent / "server" / "webui"


def default_data_dir() -> Path:
    if env := os.environ.get("JIURECALL_DATA"):
        return Path(env)
    if sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "JiuRecall"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "jiurecall"


def serve(args: argparse.Namespace) -> int:
    from jiurecall.server.security import is_loopback_host

    if not is_loopback_host(args.host):
        print("目前只支持本机访问（--host 127.0.0.1）。远程访问需要鉴权与 HTTPS，属于服务器模式（P1），尚未实现。",
              file=sys.stderr)
        return 2
    import uvicorn

    from jiurecall.core.errors import InstanceLockedError
    from jiurecall.core.instance import JiuRecall
    from jiurecall.server.app import create_app

    data_dir = Path(args.data_dir).expanduser().resolve()
    try:
        jr = JiuRecall.open(data_dir)
    except InstanceLockedError:
        print(f"数据目录已被另一个 JiuRecall 实例打开：{data_dir}", file=sys.stderr)
        return 3
    url = f"http://{'127.0.0.1' if args.host in ('127.0.0.1', 'localhost') else args.host}:{args.port}/"
    print(f"JiuRecall {_version()} · 数据目录 {data_dir}")
    print(f"WebUI: {url}" + ("" if (WEBUI_DIR / 'index.html').is_file() else "（WebUI 未构建，见首页说明）"))
    if args.open:
        threading.Timer(1.0, webbrowser.open, (url,)).start()
    try:
        uvicorn.run(create_app(jr, static_dir=WEBUI_DIR), host=args.host, port=args.port,
                    log_level="warning", server_header=False)
    finally:
        jr.close()
    return 0


def _version() -> str:
    import jiurecall
    return jiurecall.__version__


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="jiurecall", description="JiuRecall（久忆）")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("serve", help="启动本机服务（WebUI + REST API）")
    p.add_argument("--data-dir", default=str(default_data_dir()), help="数据目录（默认 %(default)s）")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=DEFAULT_PORT)
    p.add_argument("--open", action="store_true", help="启动后打开浏览器")
    p.set_defaults(func=serve)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
