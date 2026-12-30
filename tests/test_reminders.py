"""「提醒我」 said in passing: heard without a model, said on time, and honest when it was late or impossible."""

import json
import threading
import time
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import reminders as module
from anima.core.services import when, wishes
from anima.core.services.events import EventIn
from anima.core.services.reminders import CallAnswer, NewReminder, ReminderEdit, ReminderRules
from anima.core.worker import DreamWorker
from anima.mcp_server import McpDispatcher
from test_astrbot_room import door, pair, tag

NOW = datetime(2026, 12, 28, 14, 20)  # A Monday afternoon.
CHINA = timezone(timedelta(hours=8))


class Clock:
    """The owner's wall clock in China, moved by hand."""

    def __init__(self):
        self.at = NOW

    def __call__(self):
        return self.at.replace(tzinfo=CHINA).astimezone(timezone.utc).isoformat(timespec="milliseconds")

    def to(self, hour, minute=0, day=28, second=0):
        self.at = datetime(2026, 12, day, hour, minute, second)


@pytest.fixture()
def r(tmp_path, monkeypatch):
    clock, calls, says = Clock(), [], {"words": "该去交房租啦，别拖。", "reply": "好，记下了。"}

    def request(req):
        body = json.loads(req.content)
        calls.append(body)
        text = says["words" if "你答应过到时候提醒对方一件事" in body["messages"][0]["content"] else "reply"]
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}]}) if text else httpx.Response(500)

    monkeypatch.setattr(module, "utcnow", clock)
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("星舟", persona={"personality": "安静"})
        a.clock, a.calls, a.says, a.popped = clock, calls, says, []
        a.reminders.pop = lambda name, text: a.popped.append((name, text))
        a.reminders.here(480)
        yield a


def model(a):
    a.gateway.set_role("chat", a.gateway.create_provider("服务", "openai_compatible", "https://api.siliconflow.cn/v1", api_key="sk-test")["id"], "words")


def hear(a, text, **more):
    return a.reminders.hear(a.soul, text, name="星舟", **more)


def items(a):
    return [(i["what"], i["at"]) for i in a.reminders.shelf(a.soul)["items"]]


def said(a):
    return [x["text"] for x in a.db.query("SELECT text FROM reminder_calls ORDER BY rowid")]


# ---------------------------------------------------------------------- hearing the time and the wish


@pytest.mark.parametrize("text,at", [
    ("明天下午三点交房租", "12-29 15:00"), ("十分钟后叫我", "12-28 14:30"), ("一个半小时后关火", "12-28 15:50"),
    ("晚上八点半追剧", "12-28 20:30"), ("八点吃药", "12-28 20:00"), ("周五早上9点交周报", "01-01 09:00"),
    ("月底对账", "12-31 09:00"), ("今晚十二点抢票", "12-29 00:00"), ("这周五15：30", "01-01 15:30"),
    ("明天三点开会，提前十分钟提醒我", "12-29 14:50"),
])
def test_a_time_is_read_the_way_it_is_said(text, at):
    assert when.read(text, NOW).at[0].strftime("%m-%d %H:%M") == at


@pytest.mark.parametrize("text", ["早一点提醒我", "有一点事想说", "他有两点想法", "我说三点建议"])
def test_words_that_only_look_like_a_time_are_not_one(text):
    found = when.read(text, NOW)
    assert not found or not found.at


@pytest.mark.parametrize("text,what", [
    ("明天三点提醒我交房租", "交房租"), ("帮我设个明早八点的闹钟", ""), ("星舟，十分钟后提醒我关火好不好", "关火"),
    ("明天三点有个会，记得提醒我", "有个会"), ("半小时后叫我起来", "起来"),
])
def test_a_wish_keeps_only_what_it_is_about(text, what):
    heard = wishes.listen(text, NOW, "星舟")
    assert heard.kind == "set" and heard.wishes[0].ready and heard.wishes[0].what == what


@pytest.mark.parametrize("text", ["昨天三点妈妈提醒我吃药", "公司叫我三点去开会", "谢谢你刚才提醒我", "手机八点会提醒我", "以后叫我小雨", "今天好累，三点才睡"])
def test_a_story_is_not_a_wish(r, text):
    hear(r, text)
    assert items(r) == []


def test_repeats_stay_on_the_clock():
    every = {"kind": "every", "minutes": 60}
    assert when.next_after(every, NOW.replace(hour=21, minute=30), quiet=(22, 8)).hour == 8
    assert when.next_after({"kind": "monthly", "day": 31, "at": "09:00"}, datetime(2027, 1, 31, 10)) == datetime(2027, 2, 28, 9)
    assert when.next_after({"kind": "weekly", "days": [0], "at": "14:20"}, NOW) == datetime(2027, 1, 4, 14, 20)


# ---------------------------------------------------------------------- in a conversation


def test_it_is_kept_without_a_model_and_said_in_the_conversation(r):
    heard = hear(r, "明天下午三点提醒我交房租", key="k1")
    assert "15:00" in heard.hint and "交房租" in heard.hint and len(heard.ids) == 1
    assert hear(r, "明天下午三点提醒我交房租", key="k1").ids == heard.ids and len(items(r)) == 1  # Sent again after a lost line.
    r.clock.to(14, 59, 29)
    assert 50 < r.reminders.ring() <= 60 and said(r) == []
    r.clock.to(15, 0, 29)
    r.reminders.ring()
    r.reminders.ring()
    assert said(r) == ["到时间了：交房租。"] and r.popped == [("星舟", "到时间了：交房租。")]
    assert [x["content"] for x in r.talk.page(r.soul, "dm")["lines"]] == ["到时间了：交房租。"]
    call = r.reminders.now()["calls"][0]
    r.reminders.answer(call["id"], CallAnswer())
    assert r.reminders.now()["calls"] == [] and items(r) == []


def test_the_companion_asks_when_the_time_is_missing(r):
    assert "没说清什么时候" in hear(r, "提醒我交房租").hint and items(r) == []
    assert "交房租" in hear(r, "明天三点").hint and items(r) == [("交房租", "2026-12-29T15:00")]
    # A time in a later message belongs to nothing any more.
    hear(r, "后天五点我有空")
    assert len(items(r)) == 1


def test_an_hour_that_has_passed_is_asked_about(r):
    assert "已经过去" in hear(r, "今天上午十点提醒我开会").hint and items(r) == []
    r.clock.at += timedelta(minutes=16)
    hear(r, "明天三点")
    assert items(r) == []  # Too late to still be the answer.


def test_it_can_be_moved_listed_and_cancelled_by_talking(r):
    hear(r, "明天下午三点提醒我交房租")
    assert "16:00" in hear(r, "改成四点").hint and items(r) == [("交房租", "2026-12-29T16:00")]
    hear(r, "推迟半小时")
    assert items(r) == [("交房租", "2026-12-29T16:30")]
    hear(r, "后天八点提醒我寄快递")
    listed = hear(r, "你现在记着哪些提醒？").hint
    assert "交房租" in listed and "寄快递" in listed
    assert "不确定" in hear(r, "取消提醒").hint or len(items(r)) == 1
    hear(r, "交房租不用提醒我了")
    assert ("交房租", "2026-12-29T16:30") not in items(r)
    hear(r, "所有提醒都取消")
    assert items(r) == []


def test_half_an_hour_later_is_not_a_minute_short(r):
    r.clock.to(14, 20, second=37)
    hear(r, "明天上午十点提醒我寄快递")
    hear(r, "推迟半小时")
    assert items(r) == [("寄快递", "2026-12-29T10:30")]


def test_later_brings_the_same_thing_back(r):
    hear(r, "十分钟后提醒我关火")
    r.clock.to(14, 30)
    r.reminders.ring()
    r.clock.to(14, 31)
    assert "关火" in hear(r, "好的知道了").hint
    hear(r, "等会儿再叫我")
    assert items(r) == [("关火", "2026-12-28T14:41")]


def test_an_unsaved_talk_keeps_nothing_and_says_so(r):
    assert "做不到" in hear(r, "明天三点提醒我交房租", keep=False).hint and items(r) == []


def test_other_words_for_an_answer_do_not_bring_back_what_was_removed(r):
    made = hear(r, "明天三点提醒我交房租", key="k1").ids
    assert hear(r, "明天三点提醒我交房租", key="k1", again=True).ids == made
    r.reminders.remove(r.soul, made[0])
    assert hear(r, "明天三点提醒我交房租", key="k1", again=True).ids == [] and items(r) == []


def test_a_stopped_message_takes_its_reminder_back(r):
    hear(r, "明天三点提醒我交房租", key=f"talk:{r.soul}:turn-0001")
    r.stop_turn(r.soul, "turn-0001")
    assert items(r) == []


@pytest.mark.parametrize("lines,left", [
    (["十分钟后提醒我关火", "好，到点叫你。", "我在学大提琴", "真好。"], [0, 1]),
    (["提醒我寄快递", "什么时候？", "明天上午十点", "好。", "明天十点我要去面试", "加油。"], [0, 1, 2, 3]),
    (["下周三妈妈生日，提醒我买礼物", "好。"], []),
    (["明天三点", "嗯？"], []),
    (["亲爱的，明早七点叫我起床好不好", "好。", "改成八点", "改好了。", "不用提醒我了", "好。"], [0, 1, 2, 3, 4, 5]),
    (["我改成吃素了", "真的？", "晚点再说吧，先吃饭", "好。"], []),
])
def test_what_is_only_about_a_reminder_is_told_apart(lines, left):
    assert wishes.about_reminders([("user" if i % 2 == 0 else "assistant", x) for i, x in enumerate(lines)]) == left


def test_a_reminder_does_not_become_a_memory(r):
    model(r)
    r.gateway.set_role("extraction", r.gateway.list_providers()[0]["id"], "words")
    hear(r, "十分钟后提醒我关火")
    r.clock.to(14, 30)
    r.reminders.ring()
    r.log_realtime_events(platform="playground", character_id=r.soul, external_session_id="x", audience="dm", events=[
        EventIn("user", "十分钟后提醒我关火", r.clock(), sender_principal_id=r.owner_id), EventIn("assistant", "好，两点半叫你。", r.clock(), sender_principal_id=r.soul),
        EventIn("user", "我在学大提琴", r.clock(), sender_principal_id=r.owner_id)])
    r.says["reply"] = json.dumps({"items": []})
    r.dreaming.run_dream(character_id=r.soul)
    asked = "".join(json.dumps(x, ensure_ascii=False) for x in r.calls if "dialogue_archive" in json.dumps(x))
    assert "我在学大提琴" in asked and "关火" not in asked and "两点半" not in asked


# ---------------------------------------------------------------------- late, repeated, in TA's words


def test_a_late_one_says_that_it_is_late(r):
    hear(r, "今天下午三点提醒我交房租")
    r.clock.to(18, 0)
    r.reminders.ring()
    assert said(r) == ["15:00 该提醒你「交房租」的，那会儿没赶上，现在补一句。"]


def test_a_repeated_one_goes_on_and_does_not_pile_up(r):
    hear(r, "每天早上八点提醒我吃药")
    r.clock.to(8, 0, 29)
    r.reminders.ring()
    assert said(r) == ["到时间了：吃药。"] and items(r) == [("吃药", "2026-12-30T08:00")]
    r.clock.to(21, 0, 31)  # Two days off. Yesterday's is noted, and tomorrow's comes as always.
    r.reminders.ring()
    shelf = r.reminders.shelf(r.soul)
    assert [s["state"] for s in shelf["said"]].count("missed") == 1 and len(r.popped) == 1
    assert items(r) == [("吃药", "2027-01-01T08:00")]


def test_a_model_only_chooses_the_words(r):
    hear(r, "今天下午三点提醒我交房租")
    r.reminders.tick()
    assert r.calls == []  # Nothing is connected.
    model(r)
    r.reminders.tick()
    r.reminders.tick()
    assert len(r.calls) == 1
    r.clock.to(15, 0)
    r.reminders.ring()
    assert said(r) == ["该去交房租啦，别拖。"]


@pytest.mark.parametrize("words", ["", "下午四点记得出门哦。", "今天天气真好呀。", "交房租" * 40])
def test_bad_words_fall_back_to_plain_ones(r, words):
    model(r)
    r.says["words"] = words
    hear(r, "今天下午三点提醒我交房租")
    for _ in range(4):
        r.reminders.tick()
    assert len(r.calls) == 2  # Not asked for ever.
    r.clock.to(15, 0)
    r.reminders.ring()
    assert said(r) == ["到时间了：交房租。"]


def test_own_words_can_be_switched_off(r):
    model(r)
    hear(r, "今天下午三点提醒我交房租")
    r.reminders.configure(r.soul, ReminderRules(own_words=False))
    r.reminders.tick()
    assert r.calls == [] and r.reminders.shelf(r.soul)["own_words"] is False


# ---------------------------------------------------------------------- the page


def test_the_page_adds_edits_and_removes(r):
    with owner_client(r, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        url = f"/api/souls/{r.soul}/reminders"
        one = c.post(url + "?tz=480", json={"text": "明天下午三点交房租"}).json()["added"][0]
        assert (one["what"], one["at"], one["place"], one["on"]) == ("交房租", "2026-12-29T15:00", "Anima", True)
        assert c.post(url, json={"text": "交房租"}).status_code == 422
        late = c.patch(f"{url}/{one['id']}?tz=480", json={"revision": 9, "what": "交水费"})
        assert late.status_code == 409
        weekly = c.patch(f"{url}/{one['id']}?tz=480", json={"revision": 1, "repeat": {"kind": "weekly", "at": "19:00", "days": [0, 2]}}).json()
        assert weekly["repeat"]["days"] == [0, 2] and weekly["at"] == "2026-12-28T19:00"
        assert c.patch(f"{url}/{one['id']}", json={"revision": 2, "repeat": {"kind": "weekly", "at": "19:00"}}).status_code == 422
        off = c.patch(f"{url}/{one['id']}", json={"revision": weekly["revision"], "on": False}).json()
        assert off["on"] is False
        r.clock.to(19, 1)
        r.reminders.ring()
        assert said(r) == []
        assert c.get("/api/reminders/now").json() == {"calls": [], "next": None, "tray": False}
        assert c.delete(f"{url}/{one['id']}").status_code < 300 and c.get(url).json()["items"] == []
        assert c.post("/api/souls/chr_nobody/reminders", json={"text": "明天三点"}).status_code == 404


def test_later_from_the_card_and_errors_of_the_service(r):
    one = r.reminders.add(r.soul, NewReminder(text="十分钟后关火"))[0]
    with pytest.raises(PolicyViolation):
        r.reminders.edit(r.soul, one["id"], ReminderEdit(revision=1, at="2026-12-28T10:00"))
    with pytest.raises(Conflict):
        r.reminders.edit(r.soul, one["id"], ReminderEdit(revision=2, what="开火"))
    r.clock.to(14, 30)
    r.reminders.ring()
    with pytest.raises(NotFound):
        r.reminders.edit(r.soul, one["id"], ReminderEdit(revision=1, what="开火"))
    r.reminders.answer(r.reminders.now()["calls"][0]["id"], CallAnswer(later=10))
    assert items(r) == [("关火", "2026-12-28T14:40")]


def test_the_chat_carries_the_reminder_and_keeps_it_beside_the_line(r):
    model(r)
    with owner_client(r, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        body = {"message": "明天下午三点提醒我交房租", "audience": "dm", "mode": "auto", "use_llm": True, "commit_turn": True, "history": [], "turn": "turn-0001", "tz": 480}
        got = c.post(f"/api/souls/{r.soul}/simulate", json=body)
        assert got.status_code == 200, got.text
        got = got.json()
        assert got["reminders"][0]["what"] == "交房租"
        assert "已经替你记下" in json.dumps(r.calls[-1]["messages"], ensure_ascii=False)
        lines = c.get(f"/api/souls/{r.soul}/conversation").json()["lines"]
        assert [bool(x.get("reminders")) for x in lines] == [False, True]
        assert c.post(f"/api/souls/{r.soul}/simulate", json=body | {"message": "在吗", "turn": "turn-0002"}).json()["reminders"] == []
        # Taking the words back takes the reminder back, so saying them better does not leave two.
        c.post(f"/api/souls/{r.soul}/conversation/withdraw", json={"event_ids": [got["saved"]["answer"]]})
        assert len(items(r)) == 1
        assert c.post(f"/api/souls/{r.soul}/conversation/withdraw", json={"event_ids": [got["saved"]["mine"]]}).status_code == 200
        assert items(r) == []


def test_nothing_is_left_when_the_model_failed_and_the_words_were_given_up(r):
    model(r)
    r.says["reply"] = ""
    with owner_client(r, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        body = {"message": "十分钟后提醒我关火", "audience": "dm", "mode": "auto", "use_llm": True, "commit_turn": True, "history": [], "turn": "turn-0001", "tz": 480}
        c.post(f"/api/souls/{r.soul}/simulate", json=body)
        assert len(items(r)) == 1
        r.clock.at += timedelta(minutes=2)
        c.post(f"/api/souls/{r.soul}/simulate", json=body)  # Trying again counts from the first time.
        assert items(r) == [("关火", "2026-12-28T14:30")]
        c.post(f"/api/souls/{r.soul}/conversation/stop", json={"turn": "turn-0001"})
        assert items(r) == []


# ---------------------------------------------------------------------- through a bot


def bot(a, c, people, **more):
    token = pair(c, a.soul, people, **more)
    auth = {"Authorization": "Bearer " + token}

    def ask(path, **body):
        got = c.post("/api/v1/astrbot/" + path, json=body, headers=auth)
        assert got.status_code == 200, got.text
        return got.json()

    def recall(sender, message, **extra):
        return ask("recall", platform="qq", adapter_id="bot", audience="dm", sender_tag=tag(token, sender), message=message, **extra)

    return token, ask, recall, lambda: c.get("/api/v1/astrbot/status", headers=auth).json()


@pytest.fixture()
def q(r):
    with owner_client(r, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        r.me = r.people.link(r.owner_id, "qq", "001234")["id"]
        r.friend = r.people.link(r.people.save("友人")["id"], "qq", "055567")["id"]
        yield r, c


def test_a_bot_brings_it_back_to_where_it_was_asked(q):
    a, c = q
    token, ask, recall, status = bot(a, c, [a.me, a.friend])
    me = tag(token, "001234")
    assert status()["reminders"]["next"] is None and len(status()["reminders"]["who"]) == 1
    got = recall("001234", "十分钟后提醒我关火", remind="m1")
    assert got["next"] == 600 and "关火" in got["context"]
    assert recall("001234", "十分钟后提醒我关火", remind="m1")["next"] == 600 and len(items(a)) == 1
    assert ask("outbox", adapter_id="bot", homes=[me]) == {"note": None, "next": 600}
    a.clock.to(14, 30)
    a.reminders.ring()
    assert a.popped == []  # The bot goes first.
    note = ask("outbox", adapter_id="bot", homes=[me])["note"]
    assert note["text"] == "到时间了：关火。" and note["to"] == me and note["id"].startswith("rmc_")
    assert ask("outbox", adapter_id="bot", homes=[me])["note"] is None
    ask("arrived", adapter_id="bot", note_id=note["id"], arrived=True)
    a.clock.to(14, 40)
    a.reminders.ring()
    assert a.popped == [] and a.reminders.now()["calls"] == []
    assert a.reminders.shelf(a.soul)["said"][0]["arrived"] is True


def test_what_a_bot_could_not_bring_shows_in_anima(q):
    a, c = q
    token, ask, recall, _ = bot(a, c, [a.me])
    recall("001234", "十分钟后提醒我关火", remind="m1")
    a.clock.to(14, 30)
    a.reminders.ring()
    note = ask("outbox", adapter_id="bot", homes=[tag(token, "001234")])["note"]
    ask("arrived", adapter_id="bot", note_id=note["id"], arrived=False)
    a.clock.to(14, 32)
    a.reminders.ring()
    assert a.popped == [("星舟", "到时间了：关火。")] and len(a.reminders.now()["calls"]) == 1
    assert a.reminders.shelf(a.soul)["said"][0]["lost"] is True


def test_friends_groups_and_old_plugins_get_no_promise(q):
    a, c = q
    _, ask, recall, _ = bot(a, c, [a.me, a.friend])
    for got in (recall("055567", "明天三点提醒我交房租", remind="m1"), recall("001234", "明天三点提醒我交房租")):
        assert "做不到" in got["context"] and "next" not in got
    assert items(a) == []


def test_a_friends_bot_never_gets_the_owners_reminder(q):
    a, c = q
    token, ask, recall, _ = bot(a, c, [a.me, a.friend])
    recall("001234", "十分钟后提醒我关火", remind="m1")
    a.clock.to(14, 30)
    a.reminders.ring()
    assert ask("outbox", adapter_id="bot", homes=[tag(token, "055567")])["note"] is None


def test_the_room_and_the_command_use_the_same_list(q):
    a, c = q
    token = pair(c, a.soul, [a.me], room=True)
    step = door(c, token)
    made = step("add_reminder", text="明天三点交房租", _sender="001234")
    assert made["added"][0]["what"] == "交房租" and made["items"][0]["place"] == "QQ"
    one = made["items"][0]
    assert step("change_reminder", id=one["id"], revision=1, what="交水费")["items"][0]["what"] == "交水费"
    assert step("save_reminders", own_words=False)["own_words"] is False
    assert step("drop_reminder", id=one["id"])["items"] == []
    step("drop_reminder", 403, _sender="001234", id=one["id"])


# ---------------------------------------------------------------------- through other apps


def test_an_app_can_set_one_and_it_shows_in_anima(r):
    def call(principal, text):
        reply, _ = McpDispatcher(r).handle_jsonrpc(
            {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "set_reminder", "arguments": {"text": text}}},
            token_principal={"principal_id": principal, "display_name": "星舟"})
        return reply["result"]

    made = call(r.soul, "明天下午三点交房租")["structuredContent"]
    assert made["where"] == "Anima" and "15:00" in made["reminders"][0]["when"] and items(r) == [("交房租", "2026-12-29T15:00")]
    assert call(r.soul, "交房租")["isError"]
    assert call(r.agents.create("别的应用", slug="other", platform="other")["id"], "明天下午三点交房租")["isError"] and len(items(r)) == 1


def test_dsh_keeps_it_and_says_where_it_will_show(r):
    with owner_client(r, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        work = "b" * 64
        code = c.post("/api/dsh/links", json={"soul_id": r.soul, "mode": "soul"}).json()["token"]
        token = c.post("/api/access/dsh", json={"workspace": work}, headers={"X-Anima-Pairing": code}).json()["token"]
        for _ in range(2):
            got = c.post("/api/v1/dsh/recall", json={"workspace": work, "message": "明天下午三点提醒我交房租"}, headers={"Authorization": "Bearer " + token})
            assert got.status_code == 200 and "会在 Anima 里提醒" in got.json()["context"]
        assert items(r) == [("交房租", "2026-12-29T15:00")]


# ---------------------------------------------------------------------- the clock itself


def test_the_worker_rings_on_its_own_and_is_not_held_up(tmp_path):
    with Anima.open(tmp_path / "w", secret_store=MemorySecretStore()) as a:
        soul = a.characters.create("星舟")
        rang, blocked = threading.Event(), threading.Event()
        a.reminders.pop = lambda name, text: rang.set()
        a.gateway.background_allowed = lambda: blocked.wait(20)  # Background work that hangs, or is switched off.
        worker = DreamWorker(a, poll_seconds=30)
        worker.start()
        try:
            time.sleep(.2)
            a.reminders._add(soul, "关火", datetime.now() + timedelta(seconds=1), None, "", "", a.reminders.here())
            assert rang.wait(6)
        finally:
            blocked.set()
            worker.stop(timeout=10)


@pytest.mark.parametrize("line", ["嗯" * 24 + "x", "哦" * 24 + "x", "麻烦你请你" * 9 + "x", "提醒我" + "啊" * 24 + "x"])
def test_repeated_words_are_read_at_once(line):
    """These took from seconds to minutes, twice as long with every further word."""
    from time import perf_counter

    from anima.core.services.wishes import clean, wants

    begun = perf_counter()
    clean(line), wants(line), wants(line + "，明天三点提醒我交房租")
    assert perf_counter() - begun < 1
