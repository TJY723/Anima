"""Command line: ``anima serve`` (local/server host) and ``anima mcp`` (stdio MCP bridge)."""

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
    if env := os.environ.get("ANIMA_DATA"):
        return Path(env)
    if sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "Anima"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "anima"


def serve(args: argparse.Namespace) -> int:
    from anima.server.security import is_loopback_host

    allow_remote = bool(args.allow_remote or os.environ.get("ANIMA_ALLOW_REMOTE") == "1")
    owner_token = (args.owner_token or os.environ.get("ANIMA_OWNER_TOKEN") or "").strip()

    if not allow_remote and not is_loopback_host(args.host):
        print("默认只支持本机访问（--host 127.0.0.1）。如需在服务器上运行，请加 --allow-remote 并通过 --owner-token 或 ANIMA_OWNER_TOKEN 设置主人令牌（建议置于 HTTPS 反代后）。",
              file=sys.stderr)
        return 2
    if allow_remote and not owner_token:
        print("远程服务器模式必须设置主人令牌（--owner-token 或环境变量 ANIMA_OWNER_TOKEN）。", file=sys.stderr)
        return 2

    import uvicorn

    from anima.core.errors import InstanceLockedError
    from anima.core.instance import Anima
    from anima.server.app import create_app

    data_dir = Path(args.data_dir).expanduser().resolve()
    try:
        jr = Anima.open(data_dir)
    except InstanceLockedError:
        print(f"数据目录已被另一个 Anima 实例打开：{data_dir}", file=sys.stderr)
        return 3
    url = f"http://{'127.0.0.1' if args.host in ('127.0.0.1', 'localhost') else args.host}:{args.port}/"
    mode_tag = "服务器模式（已启用令牌鉴权）" if allow_remote else "本机模式"
    print(f"Anima {_version()} · {mode_tag} · 数据目录 {data_dir}")
    print(f"WebUI: {url}" + ("" if (WEBUI_DIR / 'index.html').is_file() else "（WebUI 未构建，见首页说明）"))
    print(f"MCP HTTP: {url}mcp")
    if args.open and not allow_remote:
        threading.Timer(1.0, webbrowser.open, (url,)).start()
    try:
        uvicorn.run(
            create_app(jr, static_dir=WEBUI_DIR, background_worker=True,
                       allow_remote=allow_remote, owner_token=owner_token or None),
            host=args.host,
            port=args.port,
            log_level="warning",
            server_header=False,
        )
    finally:
        jr.close()
    return 0


def mcp_cmd(args: argparse.Namespace) -> int:
    from anima.mcp_server import run_stdio_bridge

    return run_stdio_bridge(
        url=args.url,
        token=args.token or os.environ.get("ANIMA_TOKEN", ""),
        agent=args.agent,
        platform=args.platform,
        direct_data_dir=args.direct_data_dir,
    )


def _version() -> str:
    import anima
    return anima.__version__


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="anima", description="Anima")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("serve", help="启动服务（WebUI + REST API + HTTP MCP）")
    p.add_argument("--data-dir", default=str(default_data_dir()), help="数据目录（默认 %(default)s）")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=DEFAULT_PORT)
    p.add_argument("--open", action="store_true", help="启动后打开浏览器")
    p.add_argument("--allow-remote", action="store_true", help="允许服务器/远程访问（需配合 --owner-token 与 HTTPS 反代）")
    p.add_argument("--owner-token", default="", help="服务器模式主人访问令牌")
    p.set_defaults(func=serve)

    m = sub.add_parser("mcp", help="启动 Stdio MCP 桥接（连接本机或远程 Anima 服务）")
    m.add_argument("--url", default=f"http://127.0.0.1:{DEFAULT_PORT}", help="Anima 服务地址（本机或 https://服务器）")
    m.add_argument("--token", default="", help="插件/Agent 专属 Bearer 令牌（anm_...）")
    m.add_argument("--agent", default="", help="本机模式下的工具标识（如 claude-code / antigravity / cursor）")
    m.add_argument("--platform", default="", help="来源平台名（默认同 --agent）")
    m.add_argument("--direct-data-dir", default=None, help="跳过 HTTP 直接打开数据目录（仅单进程排障使用）")
    m.set_defaults(func=mcp_cmd)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
