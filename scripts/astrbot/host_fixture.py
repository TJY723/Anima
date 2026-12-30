"""Child of host_smoke.py. Only the AstrBot installation's own interpreter imports its SDK."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

NAME = "astrbot_plugin_anima"


def isolate(root: Path, sdk: Path, url: str) -> None:
    assert root == Path(os.environ["ASTRBOT_ROOT"]).resolve() and (root / "fixture.zip").is_file()
    assert (root / "data/__init__.py").is_file() and not root.is_relative_to(sdk)
    target = urlsplit(url)
    assert target.hostname == "127.0.0.1" and target.port
    real_data = os.path.normcase(os.fspath(sdk / "data"))

    def guard(event, args):
        if event == "socket.connect" and args[1] != ("127.0.0.1", target.port):
            raise PermissionError("Only the loopback fixture is available")
        if event == "subprocess.Popen":
            raise PermissionError("No child processes in the isolated host")
        if event in ("open", "os.scandir", "os.listdir") and args and isinstance(args[0], (str, bytes)):
            path = os.path.normcase(os.path.abspath(os.fsdecode(args[0])))
            if path == real_data or path.startswith(real_data + os.sep):
                raise PermissionError("Live data directory is not available")

    sys.addaudithook(guard)
    sys.path[:0] = [str(root), str(sdk)]


async def run(root: Path, payload: dict) -> dict:
    isolate(root, Path(sys.argv[1]).resolve(), payload["url"])
    import astrbot
    import httpx
    from astrbot.api.event import AstrMessageEvent, MessageEventResult, ResultContentType
    from astrbot.api.message_components import At, Plain
    from astrbot.api.platform import AstrBotMessage, MessageMember, MessageType, PlatformMetadata
    from astrbot.api.provider import ProviderRequest
    from astrbot.core import astrbot_config, db_helper, sp
    from astrbot.core.pipeline.context_utils import call_event_hook
    from astrbot.core.provider.register import llm_tools
    from astrbot.core.star import Context, PluginManager
    from astrbot.core.star.star_handler import EventType

    await db_helper.initialize()
    await sp.initialize()
    context = Context(
        event_queue=asyncio.Queue(),
        config=astrbot_config,
        db=db_helper,
        provider_manager=SimpleNamespace(llm_tools=llm_tools),
        platform_manager=None,
        conversation_manager=None,
        message_history_manager=None,
        persona_manager=None,
        astrbot_config_mgr=None,
        knowledge_base_manager=None,
        cron_manager=None,
    )
    manager = PluginManager(context, astrbot_config)
    assert Path(manager.plugin_store_path).resolve() == root / "data/plugins"
    await manager.install_plugin_from_file(str(root / "fixture.zip"))

    def plugin():
        current = context.get_registered_star(NAME)
        assert current and current.activated and current.star_cls and current.config is not None
        assert len(current.star_handler_full_names) == 5
        return current

    # Ready to be paired from its page, with nothing connected yet.
    assert plugin().star_cls.client and not plugin().star_cls.links
    assert plugin().star_cls._carrier
    rows = "\n".join(f"anima1 {payload['url']} {c}" for c in payload["codes"])
    plugin().config.save_config({"connections": rows})
    for _ in range(10):
        previous = plugin().star_cls.client
        success, error = await manager.reload(NAME)
        assert success and not error
        if previous:
            assert previous.is_closed
        instance = plugin().star_cls
        assert instance.client and len(instance.links) == 2
        assert {x.adapter for x in instance.links} == {"demo-qq", "demo-wx"}
        assert all(len(x.accounts) == 2 for x in instance.links)
        # The page talks to the plugin that is running now, never to one that was reloaded away.
        routes = [r for r in context.registered_web_apis if r[0].startswith(f"/{NAME}/")]
        assert len(routes) == 7 and all(r[1].__self__ is instance for r in routes)

    async def turn(
        mid,
        text="我喜欢先听例子。",
        sender="00123",
        platform="aiocqhttp",
        bot="demo-qq",
        group=False,
        mixed=False,
        expected=True,
        result="ok",
    ):
        message = AstrBotMessage()
        message.type = MessageType.GROUP_MESSAGE if group else MessageType.FRIEND_MESSAGE
        if group:
            message.group_id = "fixture"
        message.message_id = mid
        message.session_id = sender
        message.self_id = "99999"
        message.sender = MessageMember(sender, "同名")
        message.message = [Plain(text)]
        if mixed:
            message.message.append(At(qq="55555"))
        message.message_str = text
        message.raw_message = {}
        meta = PlatformMetadata(name=platform, description="fixture", id=bot)
        event = AstrMessageEvent(text, message, meta, sender)
        req = ProviderRequest(prompt=text, system_prompt="unchanged")
        for _ in range(2):
            assert not await call_event_hook(event, EventType.OnLLMRequestEvent, req)
        assembled = await req.assemble_context()
        assert req.system_prompt == "unchanged" and req.prompt == text
        assert len(req.extra_user_content_parts) == int(expected)
        if expected:
            assert assembled["role"] == "user"
            assert assembled["content"][0] == {"type": "text", "text": text}
            hint = assembled["content"][1]["text"]
            assert "[Anima · 私聊参考]" in hint
            assert (payload["personal"] in hint) == (sender == "00123")
        if result != "none":
            response = MessageEventResult().message("好呀" if result != "sensitive" else "我的密码")
            if result != "tool":
                response.set_result_content_type(ResultContentType.LLM_RESULT)
            event.set_result(response)
        for _ in range(2):
            assert not await call_event_hook(event, EventType.OnAfterMessageSentEvent)

    # Inject transport failures in a single host-side client, leaving the other
    # connection on its actual loopback service. None of these turns has a reply.
    qq = next(x for x in instance.links if x.adapter == "demo-qq")
    observed = []

    async def unavailable(request):
        observed.append(request.url.path)
        if len(observed) == 1:
            raise httpx.ConnectError("simulated outage")
        return httpx.Response(403)

    online = qq.client
    async with httpx.AsyncClient(transport=httpx.MockTransport(unavailable)) as offline:
        qq.client = offline
        qq.adapter = ""
        await turn("unrelated", platform="weixin_oc", bot="demo-wx", result="none")
        assert not observed
        await turn("missing", expected=False, result="none")
        assert observed == ["/api/v1/astrbot/status"]
        await turn("cooldown", expected=False, result="none")
        assert len(observed) == 1
        instance.retry_at.clear()
        qq.client = online
        await turn("restored", result="none")
        qq.client = offline
        await turn("no-permission", expected=False, result="none")
        assert len(observed) == 2 and not qq.accounts
        instance.retry_at.clear()
        qq.client = online
        await turn("permission-restored", result="none")
    await turn("1", "遇到新问题我想先看一个例子")
    await turn("1", "遇到新问题我想先看一个例子")
    await turn("1", platform="weixin_oc", bot="demo-wx")
    await turn("blocked", sender="00777", expected=False)
    await turn("blocked", sender="99999", expected=False)
    await turn("blocked", group=True, expected=False)
    await turn("blocked", mixed=True, expected=False)
    await turn("blocked", platform="other", expected=False)
    await turn("blocked", bot="demo-wx", expected=False)
    await turn("blocked", text="/help", expected=False)
    await turn("blocked", text="不要记录这个。", expected=False)
    await turn("blocked", text="我的验证码", expected=False)
    await turn("blocked", text="a" * 4097, expected=False)
    await turn("not-sent", result="none")
    await turn("tool", result="tool")
    await turn("skipped", result="sensitive")
    await turn("")
    await asyncio.gather(
        turn("2", "讲原理之前，先给我个例子好吗？"),
        turn("2", sender="00456"),
    )
    assert not instance.pending
    (root / "ready").touch()
    for _ in range(150):
        if (root / "revoked").is_file():
            break
        await asyncio.sleep(0.1)
    assert (root / "revoked").is_file()
    await turn("revoked", expected=False)
    await turn("revoked", platform="weixin_oc", bot="demo-wx", expected=False)
    client = instance.client
    await manager.turn_off_plugin(NAME)
    assert client.is_closed and not instance.links
    await db_helper.engine.dispose()
    return {
        "version": astrbot.__version__,
        "recovered_transports": 2,
        "reloads": 10,
        "handlers": 5,
        "page_routes": 7,
        "adapters": 2,
        "revoked": 2,
    }


def main():
    if not __debug__ or not sys.flags.isolated or not sys.dont_write_bytecode:
        raise SystemExit("Launch through host_smoke.py")
    root = Path.cwd().resolve()
    payload = json.load(sys.stdin)
    summary = asyncio.run(run(root, payload))
    (root / "summary.json").write_text(json.dumps(summary), encoding="utf8")


if __name__ == "__main__":
    main()
