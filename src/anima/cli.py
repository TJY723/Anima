"""Command line: ``anima serve`` (local/server host) and ``anima mcp`` (stdio MCP bridge)."""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
import threading
import webbrowser
from pathlib import Path

DEFAULT_PORT = 8730
WEBUI_DIR = Path(__file__).parent / "server" / "webui"


def default_data_dir() -> Path:
    if env := os.environ.get("ANIMA_DATA"):
        return Path(env)
    return _system_data_dir()


def _system_data_dir() -> Path:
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
    from anima.core.secrets import MemorySecretStore
    from anima.core.services import backups
    from anima.server.app import create_app

    data_dir = Path(args.data_dir).expanduser().resolve()
    if args.preview:
        regular = [root.expanduser().resolve() for root in (default_data_dir(), _system_data_dir())]
        if allow_remote or any(data_dir.is_relative_to(root) or root.is_relative_to(data_dir) for root in regular):
            print("独立试用仅支持本机。请用 --data-dir 指定与常用库完全分开的目录。", file=sys.stderr)
            return 2
    if state := backups.ailing(data_dir):
        copies = backups.way_back(data_dir)
        print({"broken": "记忆库里有读不出来的地方。", "gone": "找不到原来的记忆库。"}[state]
              + (f"\n有 {copies[0].at[:16].replace('T', ' ')} 的自动备份。要换回它，请先停下服务，再运行：\n"
                 f'anima rescue --data-dir "{data_dir}"' if copies else "\n没有找到自动备份。"), file=sys.stderr)
    try:
        jr = Anima.open(data_dir, secret_store=MemorySecretStore() if args.preview else None)
    except sqlite3.DatabaseError:
        return 6
    except InstanceLockedError:
        print(f"数据目录已被另一个 Anima 实例打开：{data_dir}", file=sys.stderr)
        return 3
    host = "127.0.0.1" if args.host in ("127.0.0.1", "localhost") else args.host
    url = f"http://{'[' + host + ']' if ':' in host else host}:{args.port}/"
    mode_tag = "服务器模式（已启用令牌鉴权）" if allow_remote else "本机模式"
    if args.preview:
        mode_tag = "独立试用"
    print(f"Anima {_version()} · {mode_tag} · 数据目录 {data_dir}")
    print(f"WebUI: {url}" + ("" if (WEBUI_DIR / 'index.html').is_file() else "（WebUI 未构建，见首页说明）"))
    print(f"MCP HTTP: {url}mcp")
    try:
        app = create_app(jr, static_dir=WEBUI_DIR, background_worker=True,
                         allow_remote=allow_remote, owner_token=owner_token or None, preview=args.preview)
        server = uvicorn.Server(uvicorn.Config(app, host=args.host, port=args.port, log_level="warning",
                                              server_header=False, access_log=False, proxy_headers=allow_remote))
        if not allow_remote:
            def launch():
                while not server.started and not server.should_exit:
                    threading.Event().wait(0.15)
                if not server.started:
                    return
                if args.open:
                    webbrowser.open(url + "#unlock=" + app.state.access.issue_ticket())
                if sys.stdin.isatty():
                    print("在此窗口按回车可重新打开管理界面。")
                    for _ in sys.stdin:
                        webbrowser.open(url + "#unlock=" + app.state.access.issue_ticket())

            if args.open or sys.stdin.isatty():
                threading.Thread(target=launch, daemon=True).start()
            elif not owner_token:
                print("未配置管理会话。请用 --open 启动，或用 ANIMA_OWNER_TOKEN 设置管理令牌。")
        server.run()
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


def backup_cmd(args: argparse.Namespace) -> int:
    from anima.core.instance import Anima

    data_dir = Path(args.data_dir).expanduser().resolve()
    with Anima.open(data_dir) as jr:
        res = jr.archive.export_full_backup(args.output)
    print(f"已创建全量备份：{res['path']}（{res['size']} bytes，含 {res['files_count']} 个文件校验）")
    return 0


def restore_cmd(args: argparse.Namespace) -> int:
    from anima.core.services.archive import ArchiveService

    # Standalone restore without needing an open source instance
    target = Path(args.data_dir).expanduser().resolve()
    svc = ArchiveService(
        target, None, None, None, None, None, None, "", "", ""  # type: ignore[arg-type]
    )
    res = svc.restore_full_backup(args.archive, target, overwrite=args.overwrite)
    print(f"已校验并恢复备份到：{res['restored_to']}（counts={res['counts']}）")
    return 0


def rescue_cmd(args: argparse.Namespace) -> int:
    from anima.core.errors import InstanceLockedError
    from anima.core.services import backups

    target = Path(args.data_dir).expanduser().resolve()
    state = backups.ailing(target)
    if not state and not args.force:
        print("记忆库能正常打开，没有改动。确定要换回最近的自动备份时，请加 --force。")
        return 1
    try:
        used = backups.bring_back(target)
    except InstanceLockedError:
        print("Anima 还在运行，请先停下它。", file=sys.stderr)
        return 3
    if not used:
        print("没有找到能用的自动备份，没有改动。", file=sys.stderr)
        return 1
    print(f"已换回 {used.at[:16].replace('T', ' ')} 的自动备份。原来的文件留在 {target / 'recovery'}。")
    return 0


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
    p.add_argument("--preview", action="store_true", help="独立试用，需单独指定数据目录，不访问本机客户端配置")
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

    b = sub.add_parser("backup", help="导出整库一致性备份包（含 SHA-256 校验）")
    b.add_argument("output", help="输出备份路径（如 ./anima-backup.zip）")
    b.add_argument("--data-dir", default=str(default_data_dir()), help="源数据目录")
    b.set_defaults(func=backup_cmd)

    f = sub.add_parser("rescue", help="记忆库打不开时，换回最近的自动备份")
    f.add_argument("--data-dir", default=str(default_data_dir()), help="数据目录")
    f.add_argument("--force", action="store_true", help="记忆库没坏也换回")
    f.set_defaults(func=rescue_cmd)

    r = sub.add_parser("restore", help="从备份包校验并恢复 Anima 数据目录")
    r.add_argument("archive", help="备份压缩包路径（.zip）")
    r.add_argument("--data-dir", default=str(default_data_dir()), help="恢复目标目录")
    r.add_argument("--overwrite", action="store_true", help="允许覆盖已有数据库")
    r.set_defaults(func=restore_cmd)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
