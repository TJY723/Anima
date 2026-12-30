"""The plugin's own manners, with a stand-in for AstrBot. The real host is exercised by scripts/astrbot/host_smoke.py."""

import asyncio
import base64
import hashlib
import importlib
import sys
from datetime import datetime, timezone
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).parents[1] / "adapters/astrbot"))
FRIEND = "FriendMessage"


class Plain:
    def __init__(self, text):
        self.text = text


class Record:
    def __init__(self, **values):
        self.__dict__.update(values)


class Chain:
    def __init__(self, chain=()):
        self.chain = list(chain)


class Star:
    def __init__(self, context):
        self.context, self.saved = context, {}
        self.logger = SimpleNamespace(info=lambda *a: None, warning=lambda *a: None)

    async def get_kv_data(self, key, default):
        return self.saved.get(key, default)

    async def put_kv_data(self, key, value):
        self.saved[key] = value


class Config(dict):
    writes = 0

    def save_config(self):
        self.writes += 1


class Event:
    def __init__(self, text, sender="001"):
        self.message_str, self.sender, self.stopped, self.unified_msg_origin = text, sender, False, "qqbot:FriendMessage:" + sender
        self.message_obj = SimpleNamespace(type=FRIEND, message=[Plain(text)], message_id="m1", message_str=text)

    get_group_id = get_self_id = lambda self: ""
    is_private_chat = lambda self: True  # noqa: E731
    get_platform_name = lambda self: "aiocqhttp"  # noqa: E731
    get_platform_id = lambda self: "qqbot"  # noqa: E731
    get_sender_id = lambda self: self.sender  # noqa: E731
    get_messages = lambda self: self.message_obj.message  # noqa: E731
    get_message_str = lambda self: self.message_str  # noqa: E731
    get_extra = lambda self, key: []  # noqa: E731
    plain_result = lambda self, text: text  # noqa: E731

    def stop_event(self):
        self.stopped = True


@pytest.fixture
def plugin(monkeypatch):
    def through(*_, **__):
        return lambda work: work

    body = {}

    async def read(default=None):
        return body or default

    stubs = {
        "astrbot": {}, "astrbot.api": {"AstrBotConfig": Config},
        "astrbot.api.event": {"AstrMessageEvent": Event, "MessageChain": Chain, "filter": SimpleNamespace(
            event_message_type=through, command=through, on_llm_request=through, after_message_sent=through, on_decorating_result=through,
            EventMessageType=SimpleNamespace(PRIVATE_MESSAGE=1))},
        "astrbot.api.message_components": {"At": type("At", (), {}), "Plain": Plain, "Record": Record},
        "astrbot.api.platform": {"MessageType": SimpleNamespace(FRIEND_MESSAGE=FRIEND, GROUP_MESSAGE="GroupMessage")},
        "astrbot.api.provider": {"ProviderRequest": object}, "astrbot.api.star": {"Context": object, "Star": Star},
        "astrbot.api.web": {"json_response": lambda x: x, "request": SimpleNamespace(json=read),
                            "error_response": lambda text, status_code: {"status": "error", "message": text}},
    }
    for name, names in stubs.items():
        module = ModuleType(name)
        module.__dict__.update(names)
        monkeypatch.setitem(sys.modules, name, module)
    monkeypatch.delitem(sys.modules, "astrbot_plugin_anima.main", raising=False)
    bridge, main = (importlib.import_module("astrbot_plugin_anima." + name) for name in ("bridge", "main"))

    class Link(bridge.Bridge):
        """Paired already, and answers without a network."""

        def __init__(self, target, client=None):
            super().__init__(target, client)
            self.asked, self.bond = [], None

        async def connect(self, key=""):
            self.key, self.adapter, self.platform, self.name = key or "abt_key", "qqbot", "qq", "星舟"

        def accept(self, platform, adapter, sender):
            return "tag" if (platform, adapter, sender) == ("qq", "qqbot", "001") else None

        async def room(self, do, data, tz, sender=""):
            self.asked.append((do, data, sender))
            if do == "look":
                return {"mood": {"enabled": True, "mood": "安心", "reason": "你回来了"}, "today": None, "bond": self.bond}
            raise bridge.Declined("这条指令只有你本人能用")

    monkeypatch.setattr(main, "Bridge", Link)
    routes = {}
    it = main.AnimaPlugin(SimpleNamespace(register_web_api=lambda route, work, *_: routes.update({route.rsplit("/")[-1]: work}),
                                          get_all_stars=lambda: []), Config(connections="", chat_commands=True))

    async def call(name, **data):
        body.clear()
        body.update(data)
        return await routes[name]()

    it.call, it.Link = call, Link
    yield it
    sys.modules.pop("astrbot_plugin_anima.main", None)


LINE = "anima1 http://127.0.0.1:8730 abp_" + "a" * 32


def test_pairing_from_the_page_and_taking_it_away_again(plugin):
    async def run():
        done = await plugin.call("pair", line=LINE)
        assert done["name"] == "星舟" and not done["replaced"] and plugin.config["connections"] == LINE and plugin.config.writes == 1
        assert "已经在用" in (await plugin.call("pair", line=LINE))["message"]
        # The same bot speaks for one companion: a second line takes over, and its old key is gone.
        again = await plugin.call("pair", line=LINE[:-1] + "b")
        assert again["replaced"] and len(plugin.links) == 1 and plugin.config["connections"] == LINE[:-1] + "b"
        [kept] = plugin.saved["anima.links.v1"]
        assert kept.startswith(again["id"])
        assert (await plugin.call("pair", line="anima1 nonsense"))["status"] == "error" and len(plugin.links) == 1
        await plugin.call("unpair", link=again["id"])
        assert not plugin.links and not plugin.saved["anima.links.v1"] and plugin.config["connections"] == ""
        assert "不在了" in (await plugin.call("room", link=again["id"], do="look", data={}, tz=0))["message"]

    asyncio.run(run())


def test_settings_only_take_what_they_offer(plugin):
    async def run():
        good = {"gather_seconds": 3, "rest_after_goodbye": True, "chat_commands": False}
        assert await plugin.call("settings", **good) == good and plugin.config["gather_seconds"] == 3
        for bad in ({"gather_seconds": 60}, {"gather_seconds": True}, {"chat_commands": "yes"}):
            assert (await plugin.call("settings", **good | bad))["status"] == "error"
        assert plugin.config["gather_seconds"] == 3

    asyncio.run(run())


def test_lines_sent_in_a_row_become_one(plugin):
    async def run():
        await plugin.call("pair", line=LINE)
        first, second, stranger = Event("在吗"), Event("今天好累"), Event("在吗", "009")
        await plugin.before_reply(first)
        assert not first.stopped  # Off until it is switched on.
        plugin.config["gather_seconds"] = 0.08

        async def later():
            await asyncio.sleep(0.03)
            await plugin.before_reply(second)

        await asyncio.gather(plugin.before_reply(first), later(), plugin.before_reply(stranger))
        assert first.stopped and not second.stopped and not stranger.stopped
        assert second.message_str == second.message_obj.message[0].text == "在吗\n今天好累" and not plugin.bursts
        # A command is never held back or merged.
        order = Event("/伙伴 今天")
        await plugin.before_reply(order)
        assert order.message_str == "/伙伴 今天" and not order.stopped

    asyncio.run(run())


@pytest.mark.parametrize(("said", "answer", "quiet"), [
    ("晚安，灯给你留着。", "晚安~", True), ("那明天见", "嗯嗯", True), ("好梦", "你也是，晚安", True), ("晚安", "good night", True),
    ("晚安", "明天几点叫我？", False), ("晚安", "嗯，其实我睡不着", False), ("今天吃什么", "嗯", False), ("晚安", "好难过", False),
])
def test_a_goodbye_may_be_the_last_word(plugin, said, answer, quiet):
    async def run():
        await plugin.call("pair", line=LINE)
        plugin.last_reply["qqbot:FriendMessage:001"] = (said, asyncio.get_running_loop().time())
        off = Event(answer)
        await plugin.before_reply(off)
        assert not off.stopped
        plugin.config["rest_after_goodbye"] = True
        event = Event(answer)
        await plugin.before_reply(event)
        assert event.stopped is quiet

    asyncio.run(run())


def test_a_computer_on_utc_answers_too(plugin, monkeypatch):
    """No difference to UTC is still a difference that can be asked for."""
    class There(datetime):
        def astimezone(self, tz=timezone.utc):
            return super().astimezone(tz)

    monkeypatch.setattr(sys.modules["astrbot_plugin_anima.main"], "datetime", There)

    async def run():
        await plugin.call("pair", line=LINE)
        assert [x async for x in plugin.in_chat(Event("伙伴 心情", "001"))] == ["安心。你回来了"]

    asyncio.run(run())


def test_words_with_a_slash(plugin):
    async def run():
        await plugin.call("pair", line=LINE)

        async def say(text, sender="001"):
            return [x async for x in plugin.in_chat(Event(text, sender))]

        assert await say("伙伴 心情") == ["安心。你回来了"]
        assert "还没有安排" in (await say("伙伴 今天"))[0]
        assert "先更新" in (await say("伙伴 关系"))[0]  # An older Anima does not send it.
        plugin.links[0].bond = {"enabled": True, "stage": 2, "stages": [{"name": "初识", "how": ""}, {"name": "熟悉", "how": "放松一些。"}], "view": {"text": "你可真倔。"}}
        assert await say("伙伴 关系") == ["你们现在：熟悉。放松一些。\n\nTA 怎么看你：你可真倔。"]
        assert await say("伙伴 日记") == ["这条指令只有你本人能用"]
        assert "/伙伴 记住" in (await say("伙伴"))[0] and "/伙伴 记住" in (await say("anima 帮助"))[0]
        assert "绑定" in (await say("伙伴 心情", "009"))[0]
        assert all(sender == "tag" for _, _, sender in plugin.links[0].asked)
        plugin.config["chat_commands"] = False
        assert await say("伙伴 心情") == []

    asyncio.run(run())


# ---------------------------------------------------------------------- stickers

PICTURE = "iVBORw0KGgo" + "A" * 41


def answered(text, sender="001"):
    event = Event(text, sender)
    event.message_obj.self_id = "777"
    event.get_session_id = lambda: "c1"
    event.get_result = lambda: SimpleNamespace(is_llm_result=lambda: True, get_plain_text=lambda: "晚安。")
    event.out = []

    async def send(**kw):
        event.out.append(kw)

    event.bot = SimpleNamespace(send_private_msg=send)
    return event


async def one_turn(plugin, event, after=None):
    req = SimpleNamespace(system_prompt="", extra_user_content_parts=[], conversation=None)
    await plugin.on_request(event, req)
    if after:
        await after(req)
    await plugin.after_reply(event)
    await asyncio.gather(*plugin.sending)


async def with_stickers(plugin, monkeypatch, mode="both", found=("stl_" + "A" * 26, PICTURE)):
    await plugin.call("pair", line=LINE)
    link, asked = plugin.links[0], []

    async def request(route, payload=None, **more):
        asked.append((route, payload, more))
        if route.endswith("recall"):
            return {"context": ""}
        return {"sticker": found and {"line": found[0], "data": found[1], "mime": "image/png"}}

    link.mode, link._request = mode, request
    link.accounts = {hashlib.sha256(b"tag").hexdigest()}
    link.stickers = set(link.accounts)
    monkeypatch.setattr(sys.modules["astrbot_plugin_anima.main"].asyncio, "sleep", lambda _: done())
    plugin.client = object()
    return link, asked


async def done():
    return None


def test_a_sticker_follows_the_words_in_qq(plugin, monkeypatch):
    async def run():
        _, asked = await with_stickers(plugin, monkeypatch)
        event = answered("晚安啦")
        await one_turn(plugin, event)
        assert [r for r, *_ in asked] == ["v1/astrbot/recall", "v1/astrbot/capture", "v1/astrbot/sticker"] and asked[0][1]["stickers"] is True
        # Marked the way QQ shows a sticker: small, and named as one in the list of chats.
        assert event.out == [{"user_id": 1, "self_id": 777, "message": [{"type": "image", "data": {"file": "base64://" + PICTURE, "sub_type": 1, "summary": "[动画表情]"}}]}]
        assert not plugin.sending

    asyncio.run(run())


def test_reading_only_still_brings_one_without_storing_the_words(plugin, monkeypatch):
    async def run():
        _, asked = await with_stickers(plugin, monkeypatch, mode="recall")
        event = answered("晚安啦")
        await one_turn(plugin, event)
        assert [r for r, *_ in asked] == ["v1/astrbot/recall", "v1/astrbot/sticker"] and len(event.out) == 1

    asyncio.run(run())


def test_a_newer_message_comes_first(plugin, monkeypatch):
    async def run():
        _, asked = await with_stickers(plugin, monkeypatch)
        event, next_one = answered("晚安啦"), answered("等等")
        next_one.message_obj.message_id = "m2"

        async def meanwhile(req):
            await plugin.on_request(next_one, req)

        await one_turn(plugin, event, meanwhile)
        assert not event.out and asked[-1][:2] == ("v1/astrbot/sticker/lost", {"adapter_id": "qqbot", "line": "stl_" + "A" * 26})

    asyncio.run(run())


def test_one_that_did_not_arrive_is_reported(plugin, monkeypatch):
    async def run():
        _, asked = await with_stickers(plugin, monkeypatch)
        event = answered("晚安啦")

        async def broken(**_):
            raise RuntimeError("offline")

        event.bot.send_private_msg = broken
        await one_turn(plugin, event)
        assert asked[-1][0] == "v1/astrbot/sticker/lost"

    asyncio.run(run())


@pytest.mark.parametrize("found", [None, ("stl_x", PICTURE), ("stl_" + "A" * 26, "PHN2Zz48L3N2Zz4="), ("stl_" + "A" * 26, "???"), ("stl_" + "A" * 26, None)])
def test_nothing_strange_is_sent(plugin, monkeypatch, found):
    async def run():
        await with_stickers(plugin, monkeypatch, found=found)
        event = answered("晚安啦")
        await one_turn(plugin, event)
        assert not event.out and not plugin.pending

    asyncio.run(run())


def test_an_older_anima_is_never_asked_for_one(plugin, monkeypatch):
    async def run():
        link, asked = await with_stickers(plugin, monkeypatch)
        link.stickers = set()
        event = answered("晚安啦")
        await one_turn(plugin, event)
        assert [r for r, *_ in asked] == ["v1/astrbot/recall", "v1/astrbot/capture"] and "stickers" not in asked[0][1] and not event.out

    asyncio.run(run())


# ---------------------------------------------------------------------- reminders


async def with_reminders(plugin, monkeypatch, answers, mode="both"):
    """Anima on the other side of the wire. ``answers`` maps the end of a route to what it says, one after the other."""
    link, asked = await with_stickers(plugin, monkeypatch, mode=mode)
    link.stickers = set()

    async def request(route, payload=None, **more):
        asked.append((route, payload))
        queue = answers.get(route.rsplit("/")[-1], [])
        return queue.pop(0) if queue else {"context": "", "note": None, "ok": True}

    link._request = request
    link.reminders = set(link.accounts)
    return link, asked


def test_only_the_owners_message_may_become_a_reminder(plugin, monkeypatch):
    async def run():
        link, asked = await with_reminders(plugin, monkeypatch, {"recall": [{"context": "记下了", "next": 60}, {"context": ""}]})
        await one_turn(plugin, answered("一分钟后提醒我关火"))
        sent = asked[0][1]
        assert len(sent["remind"]) == 64 and link.due is not None and plugin.alarm.is_set()
        link.reminders, link.due = set(), None  # A friend, or an older Anima that has none.
        await one_turn(plugin, answered("一分钟后提醒我关火"))
        assert "remind" not in asked[-2][1] and link.due is None

    asyncio.run(run())


def test_a_reminder_comes_even_while_people_are_talking(plugin, monkeypatch):
    async def run():
        text = "到时间了：改银行卡密码。"
        note = {"id": "rmc_" + "A" * 26, "text": text, "to": "tag"}
        link, _ = await with_reminders(plugin, monkeypatch, {"outbox": [{"note": note, "next": None}, {"note": {**note, "id": "care_1"}, "next": None}]})
        assert await link.waiting(["tag"], True) == (note["id"], text, "tag")
        with pytest.raises(sys.modules["astrbot_plugin_anima.bridge"].Refused):  # Anything else TA wants to say still waits for a quiet moment.
            await link.waiting(["tag"], True)

    asyncio.run(run())


@pytest.mark.parametrize("answer", [None, [], {"who": "all"}, {"who": [1, None], "next": "soon"}, {"who": ["x" * 64], "next": -4}])
def test_strange_answers_about_reminders_change_nothing(plugin, monkeypatch, answer):
    async def run():
        link, _ = await with_reminders(plugin, monkeypatch, {})
        link._next(answer if isinstance(answer, dict) else {})
        assert link.due is None

    asyncio.run(run())


def test_reminders_with_a_slash(plugin):
    async def run():
        await plugin.call("pair", line=LINE)
        link, one = plugin.links[0], {"id": "r", "when": "明天 15:00", "what": "交房租", "on": True}

        async def room(do, data, tz, sender=""):
            return {"items": [one, {**one, "on": False, "what": "停着的"}], "added": [one]}

        link.room = room

        async def say(text):
            return [x async for x in plugin.in_chat(Event(text, "001"))]

        listed = (await say("伙伴 提醒"))[0]
        assert "明天 15:00　交房租" in listed and "停着的" not in listed and not plugin.alarm.is_set()
        assert "交房租" in (await say("伙伴 提醒 明天三点交房租"))[0] and plugin.alarm.is_set() and link.due is not None

    asyncio.run(run())


# ---------------------------------------------------------------------- an answer that is heard

WAVE = base64.b64encode(b"RIFF" + b"\0" * 60).decode()


async def with_voice(plugin, way="asked", found=("晚安。", WAVE), reader=None, enable=False, mode="both"):
    await plugin.call("pair", line=LINE)
    link, asked = plugin.links[0], []

    async def request(route, payload=None, **more):
        asked.append((route.removeprefix("v1/astrbot/"), payload))
        if route.endswith("recall"):
            return {"context": "", **({"voice": way} if way and "voice" in payload else {})}
        if route.endswith("/voice"):
            if isinstance(found, Exception):
                raise found
            return {"voice": found and {"words": found[0], "sound": found[1]}}
        return {}

    link.mode, link._request = mode, request
    link.accounts = {hashlib.sha256(b"tag").hexdigest()}
    link.voice = set(link.accounts)
    plugin.context.get_config = lambda place: {"provider_tts_settings": {"enable": enable, "provider_id": "mine"}}
    plugin.context.get_all_tts_providers = lambda: [reader] if reader else []
    plugin.client = object()
    return link, asked


def talking(text="发条语音", kind="LLM_RESULT", raw=None):
    """An answer on its way through AstrBot, with everything that reaches the chat written down in the end."""
    event = answered(text)
    event.message_obj.raw_message = {"message": [{"type": raw or "text"}]}
    result = SimpleNamespace(chain=[Plain("（笑）"), Plain("晚安。")], result_content_type=SimpleNamespace(name=kind), is_llm_result=lambda: kind == "LLM_RESULT")
    result.get_plain_text = lambda: " ".join(p.text for p in result.chain if isinstance(p, Plain))
    event.get_result, event.result = lambda: result, result

    async def send(chain):
        event.out.append(chain)

    event.send = send
    return event


async def through(plugin, event):
    """What AstrBot does around an answer. Without anything left to send it announces nothing."""
    await plugin.on_request(event, SimpleNamespace(system_prompt="", extra_user_content_parts=[], conversation=None))
    await plugin.before_sending(event)
    typed = "".join(p.text for p in event.result.chain) if event.result.chain and event.result.is_llm_result() else None
    if typed is not None:
        await plugin.after_reply(event)
    await asyncio.gather(*plugin.sending)
    return typed


def test_an_answer_is_heard_instead_of_typed(plugin):
    async def run():
        plugin.config["rest_after_goodbye"] = True
        _, asked = await with_voice(plugin)
        event = talking()
        assert await through(plugin, event) is None
        assert event.out == [{"user_id": 1, "self_id": 777, "message": [{"type": "record", "data": {"file": "base64://" + WAVE}}]}]
        # The words are remembered as they were written, although nobody typed them.
        assert [r for r, _ in asked] == ["recall", "voice", "capture"] and asked[0][1]["voice"] == "own" and "spoken" not in asked[0][1]
        assert asked[1][1]["reply"] == asked[2][1]["reply"] == "（笑） 晚安。" and not plugin.pending
        assert plugin.last_reply[event.unified_msg_origin][0].endswith("晚安。")

    asyncio.run(run())


def test_only_what_anima_asked_for_is_spoken(plugin):
    async def run():
        _, asked = await with_voice(plugin, way="")
        event = talking("今天吃什么", raw="record")
        assert await through(plugin, event) == "（笑）晚安。" and not event.out
        assert [r for r, _ in asked] == ["recall", "capture"] and asked[0][1]["spoken"] is True

    asyncio.run(run())


def test_what_is_better_read_is_not_called_a_failure(plugin):
    async def run():
        await with_voice(plugin, found=("", None))
        event = talking()
        assert await through(plugin, event) == "（笑）晚安。\n（这段看着更清楚，就不念了。）" and not event.out

    asyncio.run(run())


@pytest.mark.parametrize("found", [None, ("晚安。", "???"), ("", WAVE), ("晚安。", "PHN2Zz48L3N2Zz4="), ("晚" * 601, WAVE), "text"])
def test_without_a_proper_recording_the_words_arrive(plugin, found):
    async def run():
        _, asked = await with_voice(plugin, found=found)
        event = talking()
        assert await through(plugin, event) == "（笑）晚安。\n（语音没发出去，先打字给你。）" and not event.out
        assert asked[-1][0] == "capture" and asked[-1][1]["reply"] == "（笑） 晚安。"  # Without our own remark.

    asyncio.run(run())


def test_qq_did_not_take_it(plugin):
    async def run():
        _, asked = await with_voice(plugin, way="free")
        event = talking("晚安")

        async def broken(**_):
            raise RuntimeError("convert failed")

        event.bot.send_private_msg = broken
        assert await through(plugin, event) == "（笑）晚安。"  # Nobody was waiting for it, so nothing is explained.
        assert ("voice/lost", {"adapter_id": "qqbot", "why": "platform"}) in asked

    asyncio.run(run())


def test_the_voice_of_astrbot_itself(plugin):
    async def run():
        said = []

        async def audio(words):
            said.append(words)
            return "C:/temp/a.wav" if len(said) == 1 else ""

        _, asked = await with_voice(plugin, found=("晚安。", None), reader=SimpleNamespace(get_audio=audio, meta=lambda: SimpleNamespace(id="other")))
        event = talking()
        assert await through(plugin, event) is None and asked[0][1]["voice"] == "bot"
        [sent] = event.out
        assert said == ["晚安。"] and sent.chain[0].file == "C:/temp/a.wav" and sent.chain[0].text == "晚安。"
        assert "先打字" in await through(plugin, talking()) and ("voice/lost", {"adapter_id": "qqbot", "why": "bot"}) in asked

    asyncio.run(run())


def test_where_astrbot_reads_everything_aloud_already(plugin):
    async def run():
        reader = SimpleNamespace(meta=lambda: SimpleNamespace(id="mine"))
        _, asked = await with_voice(plugin, way="", enable=True, reader=reader)
        await through(plugin, talking())
        assert asked[0][1]["voice"] == "host"
        plugin.context.get_all_tts_providers = lambda: []  # Switched on over there, but with nothing behind it.
        await through(plugin, talking())
        assert asked[-2][0] == "recall" and asked[-2][1]["voice"] == "own"

    asyncio.run(run())


def test_an_older_anima_is_not_told_about_voices(plugin):
    async def run():
        link, asked = await with_voice(plugin)
        link.voice = set()
        event = talking(raw="record")
        assert await through(plugin, event) == "（笑）晚安。"
        assert not {"voice", "spoken"} & set(asked[0][1])

    asyncio.run(run())


@pytest.mark.parametrize(("way", "heard"), [("asked", 1), ("free", 0)])
def test_streamed_words_are_remembered_too(plugin, way, heard):
    """AstrBot tells nobody that a streamed answer went out, so it is remembered here, once."""
    async def run():
        _, asked = await with_voice(plugin, way=way)
        event = talking(kind="STREAMING_FINISH")
        assert await through(plugin, event) is None
        assert len(event.out) == heard and [r for r, _ in asked].count("capture") == 1 and not plugin.pending
        await plugin.after_reply(event)
        assert [r for r, _ in asked].count("capture") == 1

    asyncio.run(run())


def test_a_line_to_try_the_voice(plugin):
    async def run():
        link, _ = await with_voice(plugin)
        name = link.target.binding[:16]
        assert "还不知道往哪里送" in (await plugin.call("speak", link=name))["message"]
        plugin.homes[link.target.binding] = {"tag": "qqbot:FriendMessage:001"}
        out, answer = [], [True]

        async def send(place, chain):
            out.append((place, chain))
            return answer[0]

        async def home(tags):
            return tags[0]

        async def room(do, data=None, tz=0, sender=""):
            assert do == "try_aloud"
            return {"words": "你回来啦。", "sound": WAVE}

        plugin.context.send_message, link.owner_home, link.room = send, home, room
        assert await plugin.call("speak", link=name) == {"sent": True}
        assert out[0][0] == "qqbot:FriendMessage:001" and out[0][1].chain[0].file == "base64://" + WAVE
        answer[0] = False
        assert "没有发出去" in (await plugin.call("speak", link=name))["message"]
        assert (await plugin.call("state"))["links"][0]["voice"] == "own"

    asyncio.run(run())
