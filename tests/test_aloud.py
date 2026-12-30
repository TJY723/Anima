"""Speaking in QQ instead of typing: when somebody wants to hear it, in the voice that was chosen, and typed whenever that fails."""

import base64
import json
import struct
import sys
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import aloud as module
from anima.core.services import own_voice
from anima.core.services.aloud import CANNOT, QUIET, STOPPED, AloudIn, asks, spoken_words, suits
from anima.core.services.speech import SpeechSave
from test_astrbot_room import door, pair, tag

SECOND = own_voice.wave(b"\x01\x02" * own_voice.RATE)
YAOYAO = {"id": "x", "name": "Microsoft Yaoyao - Chinese (Simplified, PRC)"}


class Clock:
    at = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)

    def __call__(self):
        return self.at.isoformat(timespec="milliseconds")

    def later(self, **more):
        self.at += timedelta(**more)


@pytest.fixture()
def v(tmp_path, monkeypatch):
    clock, calls, answers = Clock(), [], []
    heard, there = [], [YAOYAO]

    def request(req):
        calls.append(json.loads(req.content))
        return answers.pop(0) if answers else httpx.Response(200, content=SECOND)

    def say(text, chosen="", speed=1.0):
        heard.append((text, chosen, speed))
        return SECOND

    monkeypatch.setattr(module, "utcnow", clock)
    monkeypatch.setattr(own_voice, "voices", lambda: list(there))
    monkeypatch.setattr(own_voice, "say", say)
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("星舟", persona={"personality": "安静"})
        a.clock, a.calls, a.answers, a.heard, a.there = clock, calls, answers, heard, there
        a.aloud.dice.random = lambda: 0.0
        yield a


def rules(a, **more):
    page = a.aloud.read(a.soul)
    return a.aloud.save(a.soul, AloudIn(**{"often": page["often"], "source": page["source"], "revision": page["revision"], **more}))


def cloud(a):
    provider = a.gateway.create_provider("声音", "openai_compatible", "https://mock.invalid/v1", api_key="sk-test")["id"]
    a.gateway.set_role("speech", provider, "some-voice")
    page = a.speech.read(a.soul)
    a.speech.save(a.soul, SpeechSave(engine="cloud", voice="warm", target=page["cloud"]["key"], revision=page["revision"]))


# ---------------------------------------------------------------------- what counts as asking


@pytest.mark.parametrize("text", [
    "发条语音", "给我发个语音吧", "能发语音吗？", "用语音跟我说晚安", "想听你的声音", "我想听你说晚安", "念给我听", "把这首诗念给我听", "再发一条语音",
    "你怎么都不发语音", "我要你发语音", "开口说句话"])
def test_wishes_to_hear_it(text):
    assert asks(text)


@pytest.mark.parametrize("text", [
    "别发语音", "我给你发语音", "我刚发了条语音", "他给我发语音了", "怎么发语音", "语音怎么转文字", "打语音电话", "我在听歌", "你听到了吗", "不想听你的声音",
    "妈妈发来一条语音", "我用语音输入的", "今天好累"])
def test_what_only_mentions_it(text):
    assert not asks(text)


@pytest.mark.parametrize(("text", "said"), [
    ("（靠过来）晚安🌙，**好梦**。", "晚安，好梦。"), ("外面 25℃，*看窗外* 出门吧", "外面 25℃， 出门吧"), ("👍", ""), ("[这张](https://a.b/c) 好看", "这张 好看")])
def test_only_what_is_really_said(text, said):
    assert spoken_words(text) == said


def test_what_is_better_read_stays_on_the_screen():
    assert suits("晚安，早点睡。", "some")
    for text in ("```py\nprint(1)\n```", "看这里 https://a.b/c", "- 先煮水\n- 再放面", "👍👍", "好" * 101):
        assert suits(text, "some") == ""
    assert suits("好" * 200, "asked") and not suits("好" * 241, "asked")


# ---------------------------------------------------------------------- when TA speaks


def test_only_when_asked_to_begin_with(v):
    assert v.aloud.read(v.soul)["often"] == "asked"
    assert v.aloud.plan(v.soul, "今天吃什么", "own") == module.Plan()
    plan = v.aloud.plan(v.soul, "发条语音", "own")
    assert plan.way == "asked" and "变成语音" in plan.hint
    said = v.aloud.say(v.soul, "（笑）你回来啦。")
    assert said == {"words": "你回来啦。", "sound": SECOND} and v.heard == [("你回来啦。", "", 1.0)]
    assert v.aloud.say(v.soul, "你回来啦。") is None  # One recording for one answer.
    assert "用语音说的" in v.aloud.plan(v.soul, "真好听", "own").hint
    v.clock.later(minutes=11)
    assert v.aloud.plan(v.soul, "在干嘛", "own").hint == ""


def test_who_speaks_is_answered_the_same_way(v):
    assert v.aloud.plan(v.soul, "今天吃什么", "own", aloud=True).way == "free"
    assert v.aloud.say(v.soul, "吃面吧。")
    rules(v, often="off")
    assert v.aloud.plan(v.soul, "今天吃什么", "own", aloud=True).way == ""


def test_now_and_then_is_not_all_the_time(v):
    rules(v, often="some")
    assert v.aloud.plan(v.soul, "今天有点冷", "own").way == "free" and v.aloud.say(v.soul, "多穿一点。")
    ways = []
    for text in ["嗯", "晚安", "晚安", "好", "好", "好"]:
        ways.append(v.aloud.plan(v.soul, text, "own").way)
        if ways[-1]:
            assert v.aloud.say(v.soul, "晚安。")
    assert ways == ["", "", "free", "", "", ""]  # A goodnight comes sooner than small talk.
    v.aloud.dice.random = lambda: .3
    v.aloud._set(v.soul, quiet=50)
    assert not v.aloud.plan(v.soul, "今天有点冷", "own").way and v.aloud.plan(v.soul, "睡不着", "own").way


@pytest.mark.parametrize("text", ["爷爷昨天走了", "帮我看看这个报错", "密码是 abc", "长" * 201])
def test_moments_that_are_no_occasion(v, text):
    rules(v, often="some")
    assert v.aloud.plan(v.soul, text, "own").way == ""


def test_every_time_still_leaves_out_what_is_better_read(v):
    rules(v, often="always")
    for _ in range(3):
        assert v.aloud.plan(v.soul, "嗯", "own").way == "free" and v.aloud.say(v.soul, "在呢。")
    assert v.aloud.plan(v.soul, "怎么写", "own").way and v.aloud.say(v.soul, "```py\nprint(1)\n```") == {"words": "", "sound": None}


def test_it_holds_back_where_nobody_can_listen(v):
    rules(v, often="always")
    plan = v.aloud.plan(v.soul, "别发语音，我在开会", "own")
    assert plan == module.Plan(QUIET)
    assert v.aloud.plan(v.soul, "好无聊", "own").way == ""
    assert v.aloud.plan(v.soul, "好无聊", "own", aloud=True).way == ""
    v.clock.later(hours=3, minutes=1)
    assert v.aloud.plan(v.soul, "开完了", "own").way == "free"
    v.aloud.plan(v.soul, "现在不方便听", "own")
    assert v.aloud.plan(v.soul, "好了，发条语音吧", "own").way == "asked"  # Asking ends it at once.
    assert v.aloud.plan(v.soul, "嗯", "own").way == "free"


def test_enough_of_it_is_heard_and_kept(v):
    rules(v, often="always")
    assert v.aloud.plan(v.soul, "以后别发语音了", "own").hint == STOPPED
    page = v.aloud.read(v.soul)
    assert page["often"] == "asked" and page["revision"] == 2
    assert not v.aloud.plan(v.soul, "嗯", "own").way and v.aloud.plan(v.soul, "想听你的声音", "own").way


def test_nothing_is_promised_where_it_cannot_be_done(v):
    for can in ("", "own"):
        if can:
            v.there.clear()  # A computer without a Chinese voice.
        assert v.aloud.plan(v.soul, "发条语音", can) == module.Plan(CANNOT)
        assert v.aloud.plan(v.soul, "嗯", can) == module.Plan()
    # Where the bot reads everything aloud by itself, nothing is said about it at all.
    assert v.aloud.plan(v.soul, "发条语音", "host") == module.Plan()


def test_an_answer_that_took_too_long_is_typed(v):
    v.aloud.plan(v.soul, "发条语音", "own")
    v.clock.later(minutes=31)
    assert v.aloud.say(v.soul, "来啦。") is None and not v.heard


# ---------------------------------------------------------------------- whose voice


def test_the_chosen_voice_or_an_honest_word_about_it(v):
    own = v.aloud.read(v.soul)["own"]
    assert own == {"can": True, "engine": "device", "name": "Yaoyao", "note": ""}
    page = v.speech.read(v.soul)
    v.speech.save(v.soul, SpeechSave(engine="device", device="Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", speed=1.15, revision=page["revision"]))
    own = v.aloud.read(v.soul)["own"]
    assert own["can"] and "「Xiaoxiao」只能在浏览器里用" in own["note"] and "「Yaoyao」" in own["note"]
    v.speech.save(v.soul, SpeechSave(engine="off", revision=1))
    assert v.aloud.read(v.soul)["own"]["can"] is False
    with pytest.raises(PolicyViolation):
        v.aloud.sample(v.soul)
    with pytest.raises(NotFound):
        v.aloud.read("chr_nobody")


def test_a_chinese_voice_is_not_given_other_languages(v):
    v.aloud.plan(v.soul, "用日语说给我听", "own")
    assert v.aloud.say(v.soul, "おやすみなさい") is None and not v.heard


def test_a_cloud_voice_comes_as_a_plain_recording(v):
    cloud(v)
    v.aloud.plan(v.soul, "发条语音", "own")
    # Streaming services write a length that is far too large.
    v.answers.append(httpx.Response(200, content=SECOND[:4] + b"\xff\xff\xff\xff" + SECOND[8:40] + b"\xff\xff\xff\xff" + SECOND[44:]))
    assert v.aloud.say(v.soul, "晚安。")["sound"] == SECOND
    assert v.calls[-1]["response_format"] == "wav" and v.calls[-1]["voice"] == "warm" and not v.heard


def test_a_service_that_only_knows_the_usual_format(v):
    cloud(v)
    v.aloud.plan(v.soul, "发条语音", "own")
    v.answers += [httpx.Response(400), httpx.Response(200, content=b"ID3" + b"\0" * 50)]
    assert v.aloud.say(v.soul, "晚安。")["sound"].startswith(b"ID3")
    assert [c["response_format"] for c in v.calls] == ["wav", "mp3"]


def test_a_failure_is_shown_and_gone_after_the_next_success(v):
    cloud(v)
    v.answers += [httpx.Response(500), httpx.Response(500)]
    v.aloud.plan(v.soul, "发条语音", "own")
    assert v.aloud.say(v.soul, "晚安。") is None
    page = v.aloud.read(v.soul)
    assert page["trouble"] and page["said_at"] is None
    v.aloud.plan(v.soul, "发条语音", "own")
    assert v.aloud.say(v.soul, "晚安。") and v.aloud.read(v.soul)["trouble"] == ""


def test_a_changed_service_gets_no_words(v):
    cloud(v)
    provider = v.gateway.list_providers()[0]["id"]
    v.gateway.set_role("speech", provider, "another")
    assert v.aloud.plan(v.soul, "发条语音", "own") == module.Plan(CANNOT) and "重新选" in v.aloud.read(v.soul)["own"]["note"]


def test_two_windows_do_not_overwrite_each_other(v):
    rules(v, often="some")
    with pytest.raises(Conflict):
        v.aloud.save(v.soul, AloudIn(often="off", source="own", revision=0))


# ---------------------------------------------------------------------- the recording itself


def test_a_recording_is_read_as_it_is():
    data, seconds = own_voice.tidy(SECOND)
    assert data == SECOND and seconds == 1
    listed = SECOND[:12] + b"LIST" + struct.pack("<I", 4) + b"abcd" + SECOND[12:]
    assert own_voice.tidy(listed) == (SECOND, 1)
    for strange in (b"", b"ID3abc", b"RIFF\0\0\0\0WAVE", b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0" + b"\0" * 16 + b"data\0\0\0\0"):
        assert own_voice.tidy(strange) == (strange, 0.0)


@pytest.mark.parametrize(("name", "plain"), [
    ("Microsoft Yaoyao - Chinese (Simplified, PRC)", "Yaoyao"), ("Microsoft Huihui Desktop - Chinese (Simplified)", "Huihui"),
    ("Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)", "Xiaoxiao"), ("", "")])
def test_names_of_voices(name, plain):
    assert own_voice.short(name) == plain


@pytest.mark.skipif(sys.platform != "win32" or not own_voice.voices(), reason="needs a Chinese voice of Windows")
def test_the_real_voice_of_this_computer():
    data, seconds = own_voice.tidy(own_voice.say("你好，我在这儿呢。", "", 1.15))
    assert .8 < seconds < 6 and data[:4] == b"RIFF" and struct.unpack_from("<I", data, 24)[0] == own_voice.RATE


# ---------------------------------------------------------------------- through the bot


@pytest.fixture()
def q(v):
    with owner_client(v, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        v.me = v.people.link(v.owner_id, "qq", "001234")["id"]
        v.friend = v.people.link(v.people.save("友人")["id"], "qq", "055567")["id"]
        yield v, c


def bot(a, c, people, **more):
    token = pair(c, a.soul, people, **more)
    auth = {"Authorization": "Bearer " + token}

    def ask(path, _status=200, **body):
        got = c.post("/api/v1/astrbot/" + path, json=body, headers=auth)
        assert got.status_code == _status, got.text
        return got.json()

    def line(sender, message, **extra):
        return dict(platform="qq", adapter_id="bot", audience="dm", sender_tag=tag(token, sender), message=message, **extra)

    return token, ask, line, lambda: c.get("/api/v1/astrbot/status", headers=auth).json()


def test_an_answer_goes_out_as_a_recording(q):
    a, c = q
    _, ask, line, status = bot(a, c, [a.me, a.friend])
    assert len(status()["voice"]) == 1 and a.aloud.read(a.soul)["where"] == "new"
    got = ask("recall", **line("001234", "发条语音", voice="own"))
    assert got["voice"] == "asked" and "变成语音" in got["context"]
    turn = dict(reply="你回来啦。", message_id="m1", conversation_id="c1")
    said = ask("voice", **line("001234", "发条语音", **turn))["voice"]
    assert said["words"] == "你回来啦。" and base64.b64decode(said["sound"]) == SECOND
    assert ask("voice", **line("001234", "发条语音", **turn)) == {"voice": None}
    page = a.aloud.read(a.soul)
    assert page["where"] == "ready" and page["said_at"] and not page["bot"]
    ask("voice/lost", adapter_id="bot", why="platform")
    page = a.aloud.read(a.soul)
    assert page["said_at"] is None and "QQ 没有收下" in page["trouble"]
    assert "语音说的" not in ask("recall", **line("001234", "嗯", voice="own"))["context"]
    ask("voice/lost", 403, adapter_id="other", why="platform")


def test_the_bots_own_voice_gets_the_words_only(q):
    a, c = q
    cloud(a)
    _, ask, line, _ = bot(a, c, [a.me])
    ask("recall", **line("001234", "嗯", voice="bot"))
    assert a.aloud.read(a.soul)["bot"]
    rules(a, source="bot")
    assert ask("recall", **line("001234", "发条语音", voice="bot"))["voice"] == "asked"
    assert ask("voice", **line("001234", "发条语音", reply="来啦。", message_id="m1", conversation_id="c1")) == {"voice": {"words": "来啦。", "sound": None}}
    assert not a.calls and not a.heard
    got = ask("recall", **line("001234", "发条语音", voice="own"))  # It was taken away over there.
    assert "voice" not in got and "只能打字" in got["context"] and not a.aloud.read(a.soul)["bot"]


def test_friends_groups_and_old_plugins(q):
    a, c = q
    _, ask, line, _ = bot(a, c, [a.me, a.friend], group_ids=["778899"])
    for sender in ("055567", "001234"):
        got = ask("recall", **line(sender, "发条语音", **({"voice": "own"} if sender == "055567" else {})))
        assert "只能打字" in got["context"] and "voice" not in got
    assert a.aloud.read(a.soul)["where"] == "old"
    ask("voice", 403, **line("055567", "发条语音", reply="来啦。", message_id="m1", conversation_id="c1"))
    assert not a.heard


def test_a_connection_that_only_records_says_so(q):
    a, c = q
    assert a.aloud.read(a.soul)["where"] == "none"
    bot(a, c, [a.me], mode="capture")
    assert a.aloud.read(a.soul)["where"] == "capture"


def test_from_the_page_and_from_the_room(q):
    a, c = q
    token = pair(c, a.soul, [a.me], room=True)
    step = door(c, token)
    page = step("aloud")
    assert page["often"] == "asked" and step("save_aloud", often="some", source="own", revision=0)["often"] == "some"
    assert base64.b64decode(step("try_aloud")["sound"]) == SECOND
    url = f"/api/souls/{a.soul}/aloud"
    assert c.get(url).json()["revision"] == 1
    assert c.put(url, json={"often": "always", "source": "bot", "revision": 1}).json()["source"] == "bot"
    assert c.put(url, json={"often": "always", "source": "bot", "revision": 1}).status_code == 409
    assert step("try_aloud") == {"words": module.SAMPLE, "sound": None}
    sample = c.post(url + "/sample")
    assert sample.headers["content-type"] == "audio/wav" and sample.content == SECOND
    step("aloud", 403, "001234")  # Settings are not changed by a line in a chat.
