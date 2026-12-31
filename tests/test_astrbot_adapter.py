"""Exercise the standalone wire client without installing AstrBot into Anima."""

import asyncio
import hashlib
import hmac
import json
import secrets

import httpx
import pytest
from astrbot_plugin_anima.bridge import Bridge, Endpoint, Refused, create_http_client, identity_tag, skip_text


def sample():
    return "abp_" + secrets.token_urlsafe(24), "anb_" + secrets.token_urlsafe(24)


def test_bridge_retires_idle_connections_before_the_five_second_server_timeout():
    async def exercise():
        connections = 0

        async def serve(reader, writer):
            nonlocal connections
            connections += 1
            body = str(connections).encode()
            try:
                while True:
                    await reader.readuntil(b"\r\n\r\n")
                    writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n" % len(body) + body)
                    await writer.drain()
            except asyncio.IncompleteReadError:
                pass
            finally:
                writer.close()
                await writer.wait_closed()

        async with await asyncio.start_server(serve, "127.0.0.1", 0) as server, create_http_client() as client:
            assert not client.trust_env and not client.follow_redirects
            url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/"
            first = (await client.get(url)).content
            assert (await client.get(url)).content == first
            # Keep the server end open. The bridge must retire the socket on its own.
            await asyncio.sleep(3.25)
            assert (await client.get(url)).content != first

    asyncio.run(exercise())


def test_pairing_format_is_strict_and_secrets_are_not_repr():
    code, key = sample()
    for good in ("http://127.0.0.1:8730", "https://memory.example.org", "http://[::1]:8730", "http://anima:8730"):
        target = Endpoint.parse(f"anima1 {good}/ {code}")
        assert target.base == good
        assert code not in repr(target)
    for bad in (
        "http://memory.example.org",
        "http://user@127.0.0.1:8730",
        "http://localhost.example:8730",
        "https://memory.example.org/app",
        "https://memory.example.org/?a",
        "https://memory.example.org#frag",
        "https://localhost:123456",
        "http://anima:5000",
        "file:///tmp/test",
        "https://127.0.0.1\\@example.org",
        "https://a b",
        "http://anima.",
        "http://anima:8730/api",
    ):
        with pytest.raises(Refused):
            Endpoint.parse(f"anima1 {bad} {code}")
    with pytest.raises(Refused):
        Endpoint.parse(f"anima1 http://127.0.0.1 {key}")


def test_transport_pairs_once_and_passes_only_the_correct_identity():
    code, key = sample()
    permitted = hmac.digest(key.encode(), b"qq\ntest\n00003", "sha256").hex()
    assert identity_tag(key, "qq", "test", "00003") == permitted
    calls = []
    target = Endpoint.parse(f"anima1 https://memory.example.org {code}")

    def handle(req):
        path = req.url.path
        calls.append(path)
        assert req.url.host == "memory.example.org" and not req.url.query
        if path == "/api/access/astrbot":
            assert req.headers["X-Anima-Pairing"] == code and "authorization" not in req.headers
            return httpx.Response(200, json={"token": key})
        assert req.headers["Authorization"] == "Bearer " + key
        if path.endswith("/status"):
            return httpx.Response(
                200,
                json={
                    "platform": "qq",
                    "adapter_id": "test",
                    "mode": "both",
                    "accounts": [hashlib.sha256(permitted.encode()).hexdigest()],
                },
            )
        assert json.loads(req.content)["sender_tag"] == permitted
        assert b"00003" not in req.content
        if path.endswith("/recall"):
            return httpx.Response(200, json={"context": "湖水采样"})
        return httpx.Response(201, json={"inserted": 2, "duplicates": 0})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            channel = Bridge(target, client)
            assert await channel.connect() == key
            assert channel.accept("qq", "other", "00003") is None
            assert channel.accept("wechat", "test", "00003") is None
            assert channel.accept("qq", "test", "3") is None
            assert channel.accept("qq", "test", "00003") == permitted
            assert await channel.recall(permitted, "湖水") == ("湖水采样", "")
            await channel.capture(permitted, "湖水", "好呀", "event", "conv")
            again = Bridge(target, client)
            assert await again.connect(key) == key
            assert again.accept("qq", "test", "00003") == permitted

    asyncio.run(run())
    assert [s.split("/")[-1] for s in calls] == ["astrbot", "status", "recall", "capture", "status"]


@pytest.mark.parametrize("status", [301, 307, 401, 403, 429, 500, 200])
def test_errors_do_not_follow_redirects_or_log_provider_body(status):
    code, key = sample()
    calls = []

    def failed(req):
        calls.append(req.url.host)
        return httpx.Response(status, headers={"location": "https://untrusted.example.org"}, text=key)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(failed), follow_redirects=True) as client:
            channel = Bridge(Endpoint.parse(f"anima1 http://localhost:8730 {code}"), client)
            with pytest.raises(Refused) as error:
                await channel.connect()
            assert key not in str(error.value) and code not in str(error.value)

    asyncio.run(run())
    assert calls == ["localhost"]


def test_opt_out_and_sensitive_markers_are_skipped_locally():
    for text in ["密码", "这次别记", "不用记录", "不要保存", "DO NOT SAVE this", "api_key", "验证码", "/help"]:
        assert skip_text(text)
    assert not skip_text("我想先听一个例子。")


def test_concurrent_turns_do_not_hide_each_other_during_membership_refresh():
    code, key = sample()
    target = Endpoint.parse(f"anima1 https://memory.example.org {code}")
    tag = identity_tag(key, "qq", "demo", "one")
    started = asyncio.Event()
    complete = asyncio.Event()
    requests = []

    async def handle(req):
        requests.append(req.url.path)
        if len(requests) > 1:
            started.set()
            await complete.wait()
        return httpx.Response(
            200,
            json={
                "platform": "qq",
                "adapter_id": "demo",
                "mode": "both",
                "accounts": [hashlib.sha256(tag.encode()).hexdigest()] if len(requests) == 1 else [],
            },
        )

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            channel = Bridge(target, client)
            await channel.connect(key)
            refresh = asyncio.create_task(channel.connect())
            await asyncio.wait_for(started.wait(), 1)
            try:
                # Each turn must pass its own live membership check before sending text.
                assert channel.accept("qq", "demo", "one") == tag
            finally:
                complete.set()
                await refresh
            assert channel.accept("qq", "demo", "one") is None

    asyncio.run(run())


def test_privacy_requests_and_other_adapter_credentials_stay_out_of_transport():
    for text in [
        "这条不要写入记忆。",
        "别把这句话存档。",
        "路径：Z:\\Demo\\draft.txt",
        "令牌值 token：example-only",
        "这是测试连接码 adp_" + "x" * 32,
        "这是测试连接码 adh_" + "x" * 32,
    ]:
        assert skip_text(text)
    assert not skip_text("测试这个项目时不要写入文件。")


def test_packaged_privacy_rules_agree_with_both_paired_chat_routes():
    from anima.core.services.chat_scope import private_chat_text

    for text in [
        "不要再保存这条内容",
        "今天不要写入记忆",
        "请不要把这段话存进记忆。",
        "do not log today's schedule",
        "路径：/home/guest/draft.txt",
        "临时对话",
        "接口变更后先运行测试。",
        "我又失眠了。",
    ]:
        assert skip_text(text) == private_chat_text(text)


def test_groups_are_matched_by_opaque_tags_and_bystanders_are_not_recorded():
    from astrbot_plugin_anima.bridge import group_tag

    code, key = sample()
    target = Endpoint.parse(f"anima1 https://memory.example.org {code}")
    mine, place = identity_tag(key, "qq", "demo", "10001"), group_tag(key, "qq", "demo", "555")
    digest = lambda v: hashlib.sha256(v.encode()).hexdigest()  # noqa: E731
    sent, status = [], {"platform": "qq", "adapter_id": "demo", "mode": "both", "accounts": [digest(mine)]}

    def handle(req):
        if req.url.path.endswith("/status"):
            return httpx.Response(200, json=status)
        sent.append(json.loads(req.content))
        return httpx.Response(200, json={"context": "群里的话"})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            link = Bridge(target, client)
            await link.connect(key)  # A server without group support.
            assert link.accept_group("qq", "demo", "555") is None and link.persona == ""
            status.update(groups=[digest(place)], persona="你是「星舟」。")
            await link.connect()
            assert link.accept_group("qq", "demo", "555") == place and link.persona
            assert link.accept_group("qq", "demo", "556") is None and link.accept("qq", "demo", "555") is None
            stranger = identity_tag(key, "qq", "demo", "777")
            assert await link.recall(stranger, "你好", place) == ("群里的话", "")
            assert sent[-1]["audience"] == "group" and sent[-1]["group_tag"] == place
            with pytest.raises(Refused):
                await link.capture(stranger, "你好", "在", "m", "c", place)
            with pytest.raises(Refused):
                await link.recall(stranger, "你好")
            await link.capture(mine, "你好", "在", "m", "c", place)
            assert len(sent) == 2 and "555" not in json.dumps([s["message"] for s in sent])

    asyncio.run(run())


def test_a_first_word_only_goes_to_a_known_private_chat():
    code, key = sample()
    target = Endpoint.parse(f"anima1 https://memory.example.org {code}")
    mine = identity_tag(key, "qq", "demo", "10001")
    note, sent = {"id": "car_1", "text": "摄影展快到了", "to": mine}, []

    def handle(req):
        if req.url.path.endswith("/status"):
            return httpx.Response(200, json={"platform": "qq", "adapter_id": "demo", "mode": "recall", "deliver": True,
                                             "accounts": [hashlib.sha256(mine.encode()).hexdigest()]})
        sent.append((req.url.path.rsplit("/", 1)[1], json.loads(req.content)))
        return httpx.Response(200, json={"note": note} if req.url.path.endswith("/outbox") else {"ok": True})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            link = Bridge(target, client)
            await link.connect(key)
            assert link.deliver
            stranger = identity_tag(key, "qq", "demo", "777")
            assert await link.waiting([mine, stranger], False) == ("car_1", "摄影展快到了", mine)
            assert sent[-1] == ("outbox", {"adapter_id": "demo", "homes": [mine], "busy": False})
            await link.arrived("car_1", True)
            assert sent[-1][1]["arrived"] is True
            for bad in ({**note, "to": stranger}, {**note, "text": "密码是 1"}, {**note, "text": "长" * 401}, {"id": "x"}):
                note.clear()
                note.update(bad)
                with pytest.raises(Refused):
                    await link.waiting([mine], False)

    asyncio.run(run())
