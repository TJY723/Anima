"""An imagined day, a diary and a first word: off at first, private, and never mistaken for something that happened."""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core import db as database
from anima.core.errors import Conflict, ModelGatewayError, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import care, daily, journal, life, pen
from anima.core.services.dates import DateIn
from anima.core.services.events import EventIn
from anima.core.services.journal import EntryPatch, WriteIn
from anima.core.services.life import LifeIn
from anima.core.worker import DreamWorker

TZ = 480
NOON = datetime(2026, 6, 17, 4, 0, tzinfo=timezone.utc)  # Wednesday, 12:00 for the owner.
HOURS = [("07:30", "煮一壶薄荷茶"), ("10:00", "修一只旧怀表"), ("14:30", "去河边散步"), ("21:00", "整理工具箱")]
ENTRY = "今天听到一件让人高兴的小事，像是有人把窗推开了一点。\n\n我把它记在这里，以后再翻的时候还能想起那种轻快。"


class Stage:
    def __init__(self, a, soul, calls, say, clock):
        self.a, self.soul, self.calls, self.says, self.clock = a, soul, calls, say, clock

    def at(self, **shift):
        self.clock["now"] = NOON + timedelta(**shift)
        return self

    def key(self):
        return self.a.life.pen.key(self.a.life.pen.target())

    def on(self, **switches):
        return self.a.life.configure(self.soul, LifeIn(**{"day": False, "journal": False, "care": False,
                                                          "model": self.key()} | switches), TZ)

    def tell(self, text, *, role="user", audience="dm", who=None, soul=None, room="room", **shift):
        soul = soul or self.soul
        at = self.clock["now"] + timedelta(**shift)
        event = EventIn(role, text, at.isoformat(timespec="microseconds"),
                        sender_principal_id=(who or self.a.owner_id) if role == "user" else soul)
        self.a.log_realtime_events(platform="qq", external_session_id=f"{soul}/{room}", audience=audience,
                                   character_id=soul, events=[event], separate_senders=bool(who))
        return self.a.db.query_one("SELECT id FROM raw_events ORDER BY rowid DESC LIMIT 1")["id"]

    def write(self, day="2026-06-17", kind="day"):
        return self.a.life.write_entry(self.soul, WriteIn(kind=kind, day=day, model=self.key()), TZ)

    def entries(self):
        return [dict(r) for r in self.a.db.query("SELECT * FROM soul_journal WHERE removed=0 ORDER BY first_day,kind")]

    def notes(self):
        return [dict(r) for r in self.a.db.query("SELECT * FROM care_notes ORDER BY written_at")]

    def sent(self):
        return json.dumps(self.calls, ensure_ascii=False)

    def tick(self):
        self.a.life._retry.clear()
        self.a.life.tick()
        return self


@pytest.fixture()
def s(tmp_path, monkeypatch):
    calls, clock = [], {"now": NOON}
    say = {"day": {"hours": [{"at": a, "doing": d, "energy": "平稳"} for a, d in HOURS], "topic": "那只怀表还差一颗螺丝"},
           "journal": {"title": "推开的窗", "body": ENTRY, "sources": [1]},
           "care": "想起你说的那件事了，不急着回我。", "during": None}

    def request(req):
        body = json.loads(req.content)
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "m"}]})
        system, prompt = body["messages"][0]["content"], body["messages"][-1]["content"]
        calls.append((system, prompt))
        if say["during"]:
            say["during"]()
        text = ("day" if "写下你自己今天的一天" in system else "journal" if "日记" in system else
                "care" if "先开口" in system and "起因" in system else "chat")
        found = say.get(text, "好呀。")
        return httpx.Response(200, json={"choices": [{"message": {
            "content": found if isinstance(found, str) else json.dumps(found, ensure_ascii=False)}}]})

    for module in (pen, daily, journal, care, life):
        monkeypatch.setattr(module, "utcnow", lambda: clock["now"].isoformat(timespec="milliseconds"))
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        soul = a.characters.create("雨燕", share_global=True, persona={
            "personality": "安静，爱观察", "speaking_style": "短句", "description": "住在河边的修表人",
            "system_prompt": "不该发送的系统内容"})
        provider = a.gateway.create_provider("测试模型", "openai_compatible", "https://mock.invalid/v1")
        a.gateway.set_role("chat", provider["id"], "model-a")
        yield Stage(a, soul, calls, say, clock)


# ---------------------------------------------------------------------- off at first


def test_nothing_is_written_until_the_owner_turns_it_on_and_approves_the_model(s):
    s.tell("明天要去面试，有点紧张", days=-1)
    s.tick()
    DreamWorker(s.a)._tick()
    read = s.a.life.read(s.soul)
    assert not (read["day"] or read["journal"] or read["care"]) and read["model"]["model"] == "model-a"
    home = s.a.life.home(s.soul, TZ)
    outside = home.pop("outside")
    assert outside == {"lunar": "五月初三", "today": [], "weather": None}
    assert home == {"life": {"day": False, "journal": False, "care": False}, "today": None, "note": None}
    assert s.a.life.for_turn(s.soul, "在干嘛") == "" and not s.calls
    with pytest.raises(PolicyViolation, match="TA 的一天"):
        s.a.life.rewrite_day(s.soul, TZ)
    with pytest.raises(Conflict, match="核对"):
        s.on(day=True, model="another")
    assert not s.calls and not s.a.db.query("SELECT * FROM soul_life")


def test_another_model_needs_another_yes(s):
    s.on(day=True)
    provider = s.a.gateway.create_provider("另一家", "openai_compatible", "https://other.invalid/v1")
    s.a.gateway.set_role("chat", provider["id"], "model-b")
    s.tick()
    read = s.a.life.read(s.soul)
    assert not s.calls and read["stale"] and "确认" in read["notice"] and read["model"]["model"] == "model-b"
    assert not s.on(day=True)["stale"]
    s.tick()
    assert len(s.calls) == 1


def test_pausing_background_work_and_archiving_stop_everything(s):
    s.on(day=True, journal=True, care=True)
    s.a.gateway.update_policy({"paused": True})
    worker = DreamWorker(s.a)
    worker._tick()
    assert not s.calls and "暂停" in s.a.life.read(s.soul)["notice"]
    s.a.gateway.update_policy({"paused": False})
    with s.a.db.tx() as c:
        c.execute("UPDATE principals SET archived_at=? WHERE id=?", (NOON.isoformat(), s.soul))
    s.tick()
    assert not s.calls


def test_a_failing_model_is_only_asked_a_few_times_a_day(s):
    s.says["day"] = "今天不想写"
    s.on(day=True)
    for _ in range(12):
        s.tick()
        s.on(day=True)
    assert len(s.calls) == life.TRIES
    s.at(days=1).tick()
    assert len(s.calls) == life.TRIES + 1 and s.a.life.home(s.soul, TZ)["today"] is None


def test_an_assistant_that_only_keeps_memories_has_no_life(s):
    helper = s.a.agents.create("整理助手")["id"]
    s.a.souls.update_modules(helper, preset="memory_only")
    with pytest.raises(PolicyViolation, match="只管理记忆"):
        s.a.life.read(helper)


# ---------------------------------------------------------------------- an imagined day


def test_the_imagined_day_comes_from_the_persona_alone_and_enters_nothing_else(s):
    a = s.a
    s.tell("主理人最近在准备搬家，别跟别人说")
    a.memories.add(a.owner_id, a.global_namespace_id, "主理人对花生过敏", pinned=True)
    before = [a.db.query_one(f"SELECT COUNT(*) FROM {t}")[0] for t in
              ("memories", "raw_events", "memory_candidates", "change_sets", "relationship_moments")]
    s.on(day=True)
    s.tick().tick()
    assert len(s.calls) == 1, "one day is written once"
    assert "修表人" in s.sent() and not any(w in s.sent() for w in ("搬家", "花生", "系统内容"))
    today = a.life.home(s.soul, TZ)["today"]
    assert [h["when"] for h in today["hours"]] == ["past", "now", "next", "next"]
    assert today["now"]["doing"] == "修一只旧怀表" and today["topic"]
    assert before == [a.db.query_one(f"SELECT COUNT(*) FROM {t}")[0] for t in
                      ("memories", "raw_events", "memory_candidates", "change_sets", "relationship_moments")]
    assert "怀表" not in json.dumps(a.chronicle.page(s.soul, view="all", limit=60), ensure_ascii=False)
    assert not a.memories.search(a.owner_id, "怀表")


def test_the_day_is_only_told_in_private_and_only_when_asked(s):
    a = s.a
    s.on(day=True)
    s.tick()

    def context(message, **more):
        return json.dumps(a.recall.recall(s.soul, message, **more), ensure_ascii=False)

    asked = context("你在干嘛呀")
    assert "修一只旧怀表" in asked and "想象" in asked and "不要说对方参与过" in asked
    assert "怀表" not in context("帮我想一个标题")
    for audience in ("group", "public"):
        assert "怀表" not in context("你在干嘛呀", audience=audience)
    a.people.link(a.people.save("路人")["id"], "qq", "10001")
    assert "怀表" not in context("你在干嘛呀", sender_platform="qq", sender_external_id="10001")
    assert "怀表" not in context("你在干嘛呀", sender_platform="qq", sender_external_id="20002")


def test_before_dawn_yesterday_is_still_going_on_and_old_days_are_forgotten(s):
    s.on(day=True)
    s.tick()
    s.at(hours=14)  # 02:00
    s.tick()
    home = s.a.life.home(s.soul, TZ)
    assert len(s.calls) == 1 and home["today"] is None
    for n in range(1, 10):
        s.at(days=n).tick()
    days = [r["day"] for r in s.a.db.query("SELECT day FROM soul_days ORDER BY day")]
    assert days[-1] == "2026-06-26" and len(days) == daily.KEEP + 1
    assert "昨天" in s.calls[-1][1] and "修一只旧怀表" in s.calls[-1][1]


def test_hours_about_the_owner_are_dropped_and_a_day_without_enough_left_is_refused(s):
    s.says["day"]["hours"] += [{"at": "16:00", "doing": "等你回来"}, {"at": "17:00", "doing": "给主人做饭"},
                               {"at": "18:00", "doing": "想着我们的约定"}]
    s.says["day"]["topic"] = "你上次说的事"
    s.on(day=True)
    s.tick()
    today = s.a.life.home(s.soul, TZ)["today"]
    assert [h["doing"] for h in today["hours"]] == [d for _, d in HOURS] and today["topic"] == ""
    s.says["day"]["hours"] = s.says["day"]["hours"][-3:]
    with pytest.raises(ModelGatewayError):
        s.a.life.rewrite_day(s.soul, TZ)
    assert s.a.life.home(s.soul, TZ)["today"] == today


def test_a_reply_about_the_day_is_never_evidence(s):
    a = s.a
    a.gateway.set_role("extraction", a.gateway.list_providers()[0]["id"], "model-a")
    s.on(day=True)
    s.tick()
    assert "怀表" in a.life.for_turn(s.soul, "在干嘛")
    asked = s.tell("在干嘛")
    reply = s.tell("我在修一只旧怀表。", role="assistant")
    assert [r["event_id"] for r in a.db.query("SELECT * FROM soul_day_lines")] == [reply]
    s.says["chat"] = json.dumps({"items": [
        {"action": "add", "target_space": space, "content": f"雨燕在修一只旧怀表（{space}）", "kind": "event",
         "realm": realm, "epistemic": "user_stated", "temporal": "completed", "importance": .8, "confidence": .95,
         "source_event_ids": [reply]} for space, realm in (("global", "reality"), ("character", "reality"),
                                                           ("character_self", "character_self"))]}, ensure_ascii=False)
    s.calls.clear()
    a.dreaming.run_dream()
    assert s.calls and asked in s.sent() and "旧怀表" not in s.sent()
    assert not a.memories.search(a.owner_id, "怀表")
    assert not a.db.query("SELECT * FROM memory_candidates")


# ---------------------------------------------------------------------- the diary


def test_a_diary_rests_on_the_owners_private_words_and_leads_back_to_them(s):
    a = s.a
    stranger = a.people.save("路人")["id"]
    first = s.tell("今天终于把拖了很久的画交出去了，松了一口气")
    s.tell("那你可以好好睡一觉了。", role="assistant", seconds=1)
    s.tell("我的身份证号是 110101199003071234", minutes=1)
    s.tell("好的，我记下证件了。", role="assistant", minutes=2)
    s.tell("群里的闲聊不算数", audience="group", room="group", minutes=3)
    s.tell("路人说的悄悄话", who=stranger, room="other", minutes=4)
    entry = s.write()
    material = s.calls[-1][1]
    assert "交出去了" in material and "好好睡一觉" in material
    assert not any(w in material for w in ("110101", "证件", "闲聊", "悄悄话"))
    assert [(g["id"], g["mine"]) for g in entry["grounds"]] == [(first, True)]
    assert entry["title"] == "推开的窗" and entry["body"] == ENTRY and entry["first_day"] == "2026-06-17"
    [item] = a.chronicle.page(s.soul, view="diary", limit=60)["items"]
    assert item["type"] == "diary" and item["origin"]["event_id"] == first and item["at"] == "2026-06-17"
    assert item["key"] in [i["key"] for i in a.chronicle.page(s.soul, view="all", limit=60)["items"]]
    for view in ("key", "mood"):
        assert all(i["type"] != "diary" for i in a.chronicle.page(s.soul, view=view, limit=60)["items"])
    # A diary is something to read. It is not remembered and never told to anyone.
    assert not a.memories.search(a.owner_id, "窗推开")
    assert "推开了一点" not in json.dumps(a.recall.recall(s.soul, "窗推开"), ensure_ascii=False)


@pytest.mark.parametrize("take_back", ["delete", "ignore"])
def test_taking_back_a_line_takes_the_diary_and_the_review_with_it(s, take_back):
    lines = []
    for n in range(3):
        s.at(days=n)
        lines.append(s.tell(f"第{n}天，我在河边走了很久，看见一只白鹭站着不动"))
        s.write(day=f"2026-06-{17 + n}")
    s.write(day="2026-06-01", kind="review")
    assert [e["kind"] for e in s.entries()] == ["review", "day", "day", "day"]
    with s.a.db.tx() as c:
        if take_back == "delete":
            s.a.events.drop(c, "id=?", (lines[1],))
        else:
            c.execute("UPDATE relationship_sources SET excluded=1 WHERE event_id=?", (lines[1],))
    assert [e["first_day"] for e in s.entries()] == ["2026-06-17", "2026-06-19"]
    assert not s.a.db.query("SELECT * FROM journal_sources WHERE entry_id NOT IN (SELECT id FROM soul_journal)")


def test_words_taken_back_while_the_model_was_writing_are_not_kept(s):
    line = s.tell("今天终于把拖了很久的画交出去了，松了一口气")
    s.tell("晚上想去吃一碗热汤面，再早点睡觉休息", minutes=1)

    def withdraw():
        with s.a.db.tx() as c:
            s.a.events.drop(c, "id=?", (line,))

    s.says["during"] = withdraw
    with pytest.raises(Conflict, match="有变化"):
        s.write()
    assert not s.entries()


def test_the_diary_writes_itself_late_in_the_evening_only_from_the_day_it_was_turned_on(s):
    s.tell("前天的事，那时候还没有打开日记这个功能", days=-2)
    s.on(journal=True)
    s.tell("今天终于把拖了很久的画交出去了，松了一口气")
    s.tick()
    assert not s.calls
    s.at(hours=11, minutes=5)  # 23:05
    s.tell("刚回到家，准备洗漱睡觉了", minutes=-5)
    s.tick()
    assert not s.calls, "still talking"
    s.at(hours=11, minutes=40).tick().tick()
    assert len(s.calls) == 1 and [e["first_day"] for e in s.entries()] == ["2026-06-17"]
    # A removed entry stays removed, until the owner asks for it.
    s.a.life.journal.remove(s.soul, s.entries()[0]["id"])
    s.at(days=1).tick()
    assert len(s.calls) == 1 and not s.entries()
    assert "窗推开" not in json.dumps([dict(r) for r in s.a.db.query("SELECT * FROM soul_journal")], ensure_ascii=False)
    s.write()
    assert len(s.entries()) == 1


def test_a_month_is_looked_back_on_when_it_is_over(s):
    s.on(journal=True)
    for n in range(3):
        s.at(days=n)
        s.tell(f"第{n}天，我在河边走了很久，看见一只白鹭站着不动")
        s.at(days=n, hours=12).tick()
    assert [e["kind"] for e in s.entries()] == ["day"] * 3
    s.at(days=14).tick().tick()  # 1 July
    review = next(e for e in s.entries() if e["kind"] == "review")
    assert (review["first_day"], review["last_day"], len(s.calls)) == ("2026-06-01", "2026-06-30", 4)
    assert "推开的窗" in s.calls[-1][1] and "白鹭" not in s.calls[-1][1]
    [item] = [i for i in s.a.chronicle.page(s.soul, view="diary", limit=60)["items"] if i["kind"] == "review"]
    assert item["month"] == "2026-06" and item["origin"] is None
    assert [g["day"] for g in s.a.life.journal.get(s.soul, item["id"])["grounds"]] == ["2026-06-17", "2026-06-18", "2026-06-19"]
    s.a.life.journal.edit(s.soul, s.entries()[1]["id"], EntryPatch(title="白鹭", body="改过的一天"))
    assert all(e["kind"] == "day" for e in s.entries()), "a changed page changes the month"


def test_a_diary_that_copies_or_has_nothing_to_tell_is_refused(s):
    s.tell("嗯")
    with pytest.raises(PolicyViolation, match="没有可以写进"):
        s.write()
    with pytest.raises(PolicyViolation, match="还没有到"):
        s.write(day="2026-07-01")
    text = "今天终于把拖了很久的画交出去了，松了一口气，晚上想去吃一碗热汤面"
    s.tell(text, minutes=1)
    s.says["journal"]["body"] = text
    with pytest.raises(ModelGatewayError, match="照抄"):
        s.write()
    s.says["journal"]["body"] = "TA 的手机号是 13800138000，我替 TA 记在这一页的最后面了。"
    with pytest.raises(ModelGatewayError):
        s.write()
    with pytest.raises(PolicyViolation, match="3 篇"):
        s.write(day="2026-06-01", kind="review")
    assert not s.entries()


def test_pausing_what_a_companion_learns_pauses_the_diary_and_care(s):
    s.tell("今天终于把拖了很久的画交出去了，松了一口气")
    s.on(journal=True, care=True)
    with s.a.db.tx() as c:
        c.execute("UPDATE relationship_settings SET paused=1")
    s.at(days=6).tick()
    with pytest.raises(PolicyViolation, match="暂停"):
        s.write()
    assert not s.calls and "暂停" in s.a.life.read(s.soul)["notice"]


# ---------------------------------------------------------------------- a first word


def test_a_note_has_a_reason_and_its_answer_stands_in_the_conversation(s):
    a = s.a
    s.on(care=True)
    a.dates.add(s.soul, DateIn(title="第一次见面", month=6, day=17, lead_days=1))
    s.tick().tick()
    [note] = s.notes()
    assert "今天是「第一次见面」" in note["reason"] and note["reason"] in s.calls[0][1] and len(s.calls) == 1
    shown = a.life.home(s.soul, TZ)["note"]
    assert shown["text"] == s.says["care"] and shown["origin"] is None and a.life.care.everyone_waiting() == {s.soul}
    a.answer_note(s.soul, shown["id"])
    with pytest.raises(NotFound):
        a.answer_note(s.soul, shown["id"])
    [line] = a.db.query("SELECT role,content FROM raw_events")
    assert tuple(line) == ("assistant", s.says["care"]) and a.life.home(s.soul, TZ)["note"] is None
    a.simulate_soul_turn(s.soul, "你先说的呀", audience="dm", commit_turn=True, turn="turn-0001",
                         history=[{"role": "assistant", "content": s.says["care"]}])
    assert "是你先开口的" in s.calls[-1][0] and s.says["care"] in s.calls[-1][0]


def test_a_worry_is_followed_up_once_with_its_words(s):
    line = s.tell("最近压力好大，晚上总是睡不着")
    s.on(care=True, topics=["worries"])
    s.tick()
    assert not s.calls, "not while talking"
    s.at(hours=20).tick()  # 08:00 the next day
    [note] = s.notes()
    assert note["source_id"] == line and "压力好大" in note["reason"]
    assert s.a.life.home(s.soul, TZ)["note"]["origin"]["event_id"] == line
    s.a.life.dismiss(s.soul, note["id"])
    s.at(hours=45).tick()
    assert len(s.notes()) == 1
    with s.a.db.tx() as c:
        s.a.events.drop(c, "id=?", (line,))
    assert not s.notes()


def test_care_respects_the_night_the_weekly_limit_and_a_wish_for_room(s):
    for n in range(8):
        day = NOON.date() + timedelta(days=n)
        s.a.dates.add(s.soul, DateIn(title=f"第{n}个日子", month=day.month, day=day.day, lead_days=0))
    s.on(care=True, topics=["dates"], weekly=2)
    s.at(hours=-6).tick()  # 06:00
    s.at(hours=11).tick()  # 23:00
    assert not s.calls
    for n in range(8):
        s.at(days=n).tick()
        for note in s.notes():
            if note["state"] == "waiting":
                s.a.life.dismiss(s.soul, note["id"])
    assert [n["written_at"][:10] for n in s.notes()] == ["2026-06-17", "2026-06-18", "2026-06-24"]
    s.tell("让我一个人静静，先别找我")
    s.a.dates.add(s.soul, DateIn(title="还没提过的日子", month=6, day=24, lead_days=0))
    assert s.a.life.care.reasons(s.soul, ["dates", "silence"], s.a.life.here(s.soul)) == []
    s.at(days=10)
    s.a.dates.add(s.soul, DateIn(title="两天之后", month=6, day=27, lead_days=0))
    assert [r.topic for r in s.a.life.care.reasons(s.soul, ["dates"], s.a.life.here(s.soul))] == ["dates"]


def test_silence_is_mentioned_once_and_never_as_a_reproach(s):
    s.tell("先忙一阵子，回头聊")
    s.on(care=True, topics=["silence"])
    s.at(days=3).tick()
    assert not s.calls
    s.says["care"] = "你怎么还不来，我一直在等你。"
    s.at(days=4).tick()
    assert not s.notes() and "不合适" in s.a.life.read(s.soul)["notice"]
    s.says["care"] = "路过河边时想起你了。"
    s.tick()
    assert [n["reason"] for n in s.notes()] == ["你们上次说话是 4 天前"]
    assert s.a.life.read(s.soul)["notice"] == ""
    s.at(days=12).tick()
    assert len(s.notes()) == 1 and s.a.life.home(s.soul, TZ)["note"] is None


def test_never_again_drops_the_kind_and_turning_it_off_clears_the_table(s):
    s.a.dates.add(s.soul, DateIn(title="第一次见面", month=6, day=17, lead_days=1))
    s.on(care=True, topics=["dates", "silence"])
    s.tick()
    s.a.life.dismiss(s.soul, s.notes()[0]["id"], never=True)
    read = s.a.life.read(s.soul)
    assert read["topics"] == ["silence"] and read["care"]
    with s.a.db.tx() as c:
        c.execute("DELETE FROM care_notes")
    s.on(care=True)
    s.tick()
    s.on(care=False, day=True)
    assert s.a.life.care.everyone_waiting() == set() and s.notes()[0]["state"] == "dismissed"


# ---------------------------------------------------------------------- upgrade and routes


def test_an_older_library_gains_a_life_that_is_off(tmp_path, monkeypatch):
    root, store = tmp_path / "old", MemorySecretStore()
    old = [m for m in database._migrations() if m[0] <= 28]
    with monkeypatch.context() as patch:
        patch.setattr(database, "_migrations", lambda: old)
        with Anima.open(root, secret_store=store) as a:
            soul = a.characters.create("雨燕")
    with Anima.open(root, secret_store=store) as a:
        read = a.life.read(soul)
        assert not (read["day"] or read["journal"] or read["care"]) and read["model"] is None
        with pytest.raises(PolicyViolation, match="对话模型"):
            a.life.configure(soul, LifeIn(day=True, journal=False, care=False), TZ)


def test_rest_routes(s):
    s.a.dates.add(s.soul, DateIn(title="第一次见面", month=6, day=17, lead_days=1))
    s.tell("今天终于把拖了很久的画交出去了，松了一口气", hours=-3)
    base = f"/api/souls/{s.soul}"
    with owner_client(s.a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "webui"}) as c:
        model = c.get(f"{base}/life").json()["model"]
        on = {"day": True, "journal": True, "care": True, "model": model["key"]}
        assert c.put(f"{base}/life?tz=480", json=on | {"model": "old"}).status_code == 409
        assert c.put(f"{base}/life?tz=480", json=on | {"weekly": 9}).status_code == 422
        assert c.put(f"{base}/life?tz=480", json=on).json()["day"] is True
        assert c.post(f"{base}/today?tz=480").json()["hours"] and c.get(f"{base}/today?tz=480").json()["now"]
        shelf = c.get(f"{base}/journal?tz=480").json()
        assert shelf["days"] == [{"day": "2026-06-17", "said": 1, "written": False}] and shelf["months"] == []
        made = c.post(f"{base}/journal?tz=480", json={"kind": "day", "day": "2026-06-17", "model": model["key"]})
        assert made.status_code == 201
        page = f"{base}/journal/{made.json()['id']}"
        assert c.patch(page, json={"title": "改过", "body": "一段\n二段"}).json()["body"] == "一段\n\n二段"
        assert c.get(f"{base}/timeline?view=diary&tz=480").json()["items"][0]["edited"] is True
        assert c.delete(page).status_code == 200 and c.get(page).status_code == 404
        s.tick()
        note = c.get(f"{base}/home?tz=480").json()["note"]
        assert [x["waiting"] for x in c.get("/api/souls").json() if x["id"] == s.soul] == [True]
        assert c.post(f"{base}/care/{note['id']}/answer").status_code == 200
        assert c.post(f"{base}/care/{note['id']}/dismiss").status_code == 404
