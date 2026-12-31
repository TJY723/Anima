"""Run a real browser against a disposable library, with a synthetic model and QQ adapter."""

import argparse
import hmac
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
SPEC = json.loads((ROOT / "tests/fixtures/anima15/continuity.json").read_text("utf8"))
calls: list[tuple[str, str]] = []


def mock(request: httpx.Request) -> httpx.Response:
    assert request.url.host == "mock.invalid", "unexpected external service"
    body = json.loads(request.content)
    question = body["messages"][-1]["content"]
    context = "\n".join(item["content"] for item in body["messages"][:-1])
    calls.append((question, context))
    if question == "给摄影展想三个选题":
        reply = SPEC["proposal"]
    elif question.startswith("接着 QQ"):
        reply = "试试低机位，从贴近水面的地方往上看。" if "低机位" in context else "我没有找到选项。"
    elif question == "聊聊摄影展开幕的安排":
        reply = (
            "周五去，记得留半小时看照片。"
            if "周五开幕" in context
            else "周三去，记得留半小时看照片。"
            if "周三开幕" in context
            else "还没定下时间。"
        )
    elif question == "稍等一下":
        time.sleep(1.5)
        reply = "已经等过了。"
    elif question == "这段话只在这里":
        reply = "我听着。"
    else:
        reply = "有一张喜欢的照片吗？"
    if not body.get("stream"):
        return httpx.Response(200, json={"choices": [{"message": {"content": reply}, "finish_reason": "stop"}]})
    lines = [
        {"choices": [{"delta": {"content": reply}, "finish_reason": None}]},
        {"choices": [{"delta": {}, "finish_reason": "stop"}]},
        {"choices": [], "usage": {"prompt_tokens": 80, "completion_tokens": 16}},
    ]
    text = "".join("data: " + json.dumps(line) + "\n\n" for line in lines) + "data: [DONE]\n\n"
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=text.encode())


def run(root: Path, mode: str, output: Path | None, record: bool) -> None:
    calls.clear()
    for k in list(os.environ):
        if k.upper().startswith("ANIMA_"):
            os.environ.pop(k)
    env = os.environ.copy()
    home = root / "empty"
    home.mkdir()
    os.environ.update(
        HOME=str(home),
        USERPROFILE=str(home),
        APPDATA=str(home / "Roaming"),
        LOCALAPPDATA=str(home / "Local"),
        CODEX_HOME=str(home / ".codex"),
        CLAUDE_CONFIG_DIR=str(home / ".claude"),
        ANIMA_SCAN_DRIVES="0",
        ANIMA_DATA=str(root / "demo"),
        XDG_CONFIG_HOME=str(home / ".config"),
    )
    sys.path.insert(0, str(ROOT / "src"))
    from anima import Anima
    from anima.core.secrets import MemorySecretStore
    from anima.core.services.astrbot import AstrBotLinks, Grant
    from anima.core.services.projects import NewTask
    from anima.server import create_app
    from anima.server.security import OwnerAccess

    transport = httpx.MockTransport(mock)
    with Anima.open(root / "demo", secret_store=MemorySecretStore(), transport=transport) as a:
        sid = a.characters.create("潮汐", persona={"personality": "安静，喜欢摄影和听雨。"}, share_global=True)
        other = a.characters.create("晚风")
        memory = a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "摄影展周三开幕")
        pid = a.create_project_namespace("城市雨声地图", [sid])["id"]
        a.projects.save(
            a.owner_id, pid, NewTask(title="剪好雨夜的片子", stage="剪辑", next_step="听一听第三段雨声", progress=60)
        )
        a.gateway.set_role(
            "chat",
            a.gateway.create_provider("本地验收", "openai_compatible", "https://mock.invalid/v1", api_key="test")["id"],
            "演示模型",
        )
        who = a.people.link(a.owner_id, "qq", "001234")["id"]
        bridge = AstrBotLinks(a)
        link = bridge.create(Grant(soul_id=sid, account_ids=[who], adapter_id="offline", mode="both"))
        token = link["token"]
        tag = hmac.digest(token.encode(), b"qq\noffline\n001234", "sha256").hex()
        assert not bridge.list_active()[0]["handoff"]
        access = OwnerAccess()
        app = create_app(
            a,
            static_dir=ROOT / "src/anima/server/webui",
            owner_access=access,
            background_worker=False,
            update_transport=transport,
        )
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", access_log=False))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            thread.start()
            try:
                until = time.monotonic() + 20
                while not server.started:
                    if not thread.is_alive() or time.monotonic() > until:
                        raise RuntimeError("Failed to start test server")
                    time.sleep(0.04)
                data = dict(
                    port=sock.getsockname()[1],
                    sid=sid,
                    other=other,
                    key=access.issue_ticket(),
                    second=access.issue_ticket(),
                    token=token,
                    tag=tag,
                    out=str(output) if output else None,
                    record=record,
                    spec=SPEC,
                )
                subprocess.run(
                    ["node", Path(__file__).with_suffix(".cjs"), mode],
                    input=json.dumps(data).encode(),
                    check=True,
                    env=env,
                    timeout=210,
                )
                assert not bridge.list_active()[0]["handoff"]
                assert not a.continuity.items(sid)
                assert a.memories.get(a.owner_id, memory)["content"] == "摄影展周三开幕"
                history = a.talk.page(sid, "dm")["lines"]
                assert not any(line["content"] in ("稍等一下", "这段话只在这里", "只给潮汐的草稿") for line in history)
                checked = [context for question, context in calls if question == "聊聊摄影展开幕的安排"]
                assert len(checked) == 4 and "周三开幕" in checked[0] and "周五开幕" in checked[1]
                assert "周三" not in checked[1] and "周三" not in checked[2] and "周五" not in checked[2]
                assert "周三开幕" in checked[3]
                assert len(history) == 8
                print(
                    "PASS storage, 4 saved exchanges, edit, reanswer, undo, one-use omission, private chat and revocation"
                )
            finally:
                server.should_exit = True
                thread.join(10)
                assert not thread.is_alive()
                print("mock calls", len(calls))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("mode", choices=("desktop", "mobile"))
    cli.add_argument("--output", type=Path, help="New directory for synthetic screenshots and accessibility snapshots")
    cli.add_argument("--record", action="store_true", help="Also record browser video using Playwright's ffmpeg")
    args = cli.parse_args()
    if args.record and not args.output:
        cli.error("--record requires --output")
    if args.output:
        args.output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix="anima-flow-") as folder, patch.dict(os.environ):
        run(Path(folder), args.mode, args.output, args.record)
