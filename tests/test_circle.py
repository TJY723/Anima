"""Other people: kept apart from the owner and from each other, read only with a yes, and forgotten completely."""

import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.db import utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import circle
from anima.core.services.astrbot import AstrBotLinks, Grant
from anima.core.services.circle import TieIn
from anima.core.services.events import EventIn
from anima.core.services.life import LifeIn


@pytest.fixture()
def s(tmp_path):
    calls, say = [], ["好呀。"]

    def request(req):
        body = json.loads(req.content)
        calls.append(body)
        return httpx.Response(200, json={"choices": [{"message": {"content": say.pop(0) if len(say) > 1 else say[0]}}]})

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"})
        provider = a.gateway.create_provider("测试", "openai_compatible", "https://mock.invalid/v1")
        a.gateway.set_role("chat", provider["id"], "deepseek-chat")
        a.lin, a.qiao = a.people.save("小林")["id"], a.people.save("阿乔")["id"]
        a.accounts = {p: a.people.link(p, "qq", n)["id"] for p, n in ((a.owner_id, "10001"), (a.lin, "20002"), (a.qiao, "30003"))}
        a.calls, a.say, a.key = calls, say, a.life.pen.key(a.life.pen.target())
        yield a


def said(a, person, *lines, ago=2):
    at = datetime.now(timezone.utc) - timedelta(hours=ago)
    a.log_realtime_events(platform="qq", character_id=a.soul, external_session_id="dm-" + person, audience="dm",
                          separate_senders=person != a.owner_id,
                          events=[EventIn("user", t, (at + timedelta(seconds=i)).isoformat(), sender_principal_id=person)
                                  for i, t in enumerate(lines)])


def found(*items):
    return json.dumps({"notes": [{"text": t, "sources": s} for t, s in items]}, ensure_ascii=False)


def heard(a, person, text="你好呀", number=None):
    number = number or {a.owner_id: "10001", a.lin: "20002", a.qiao: "30003"}[person]
    return a.recall.recall(a.soul, text, sender_platform="qq", sender_external_id=number)["compiled_context"]["text"]


def test_what_one_person_said_reaches_only_that_person(s):
    s.circle.add(s.soul, s.lin, "对方在学大提琴")
    s.circle.add(s.soul, s.qiao, "对方养了一只叫豆包的猫")
    s.memories.add(s.owner_id, s.characters.get(s.soul)["character_namespace_id"], "我怕打雷")
    lin, qiao, mine = heard(s, s.lin), heard(s, s.qiao), s.recall.recall(s.soul, "大提琴、猫、打雷")["compiled_context"]["text"]
    assert "大提琴" in lin and "豆包" not in lin and "打雷" not in lin
    assert "豆包" in qiao and "大提琴" not in qiao
    assert "学大提琴" not in mine and "豆包" not in mine
    group = s.recall.recall(s.soul, "大提琴", audience="group", sender_platform="qq", sender_external_id="20002")
    assert "学大提琴" not in group["compiled_context"]["text"]
    with pytest.raises(PolicyViolation):
        s.circle.add(s.soul, s.owner_id, "我自己的事")


def test_the_owner_hears_who_a_name_belongs_to_and_nothing_more(s):
    said(s, s.lin, "我最近在学大提琴，先别告诉别人")
    s.circle.add(s.soul, s.lin, "对方在学大提琴")
    s.circle.save(s.soul, s.lin, TieIn(revision=0, weight="dear", intro="我大学同学"))
    text = s.recall.recall(s.soul, "小林最近怎么样")["compiled_context"]["text"]
    assert "我大学同学" in text and "重要的人" in text and "大提琴" not in text
    assert "小林" not in s.recall.recall(s.soul, "今天天气不错")["compiled_context"]["text"]
    assert "很重要" in heard(s, s.lin)


def test_closeness_is_guessed_carefully_and_the_owner_decides(s):
    for day in (24, 48, 72, 96):
        said(s, s.lin, f"第 {day} 句", ago=day)
    people = {p["name"]: p for p in s.circle.people(s.soul)}
    assert people["小林"]["weight"] == "known" and not people["小林"]["chosen"] and people["阿乔"]["weight"] == "nod"
    assert s.circle.people(s.soul)[0]["name"] == "小林" and len(people) == 2
    s.circle.save(s.soul, s.lin, TieIn(revision=0, weight="nod"))
    with pytest.raises(Conflict):
        s.circle.save(s.soul, s.lin, TieIn(revision=0, weight="dear"))


def test_listening_keeps_only_grounded_harmless_notes(s):
    said(s, s.lin, "我在学大提琴", "下周三有演出", "我的密码是 abc")
    s.say[:] = [found(("对方在学大提琴", [1]), ("对方下周三有演出", [2]), ("对方电话 13800001234", [1]),
                      ("对方在学大提琴。", [1]), ("对方住在海边", [9]))]
    result = s.circle.listen(s.soul, s.lin, s.key)
    assert result["kept"] == 2 and {n["text"] for n in result["notes"]} == {"对方在学大提琴", "对方下周三有演出"}
    assert "密码" not in s.calls[-1]["messages"][1]["content"] and all(n["source"] for n in result["notes"])
    with pytest.raises(PolicyViolation, match="没有新的"):
        s.circle.listen(s.soul, s.lin, s.key)
    # Taking a line back takes its note along. What the owner wrote or corrected stays.
    show = next(n for n in result["notes"] if "演出" in n["text"])
    s.circle.edit(s.soul, s.lin, show["id"], "对方下周三晚上有演出")
    with s.db.tx() as c:
        s.events.drop(c, "session_id=?", (show["source"]["session_id"],))
    assert [n["text"] for n in s.circle.read(s.soul, s.lin)["notes"]] == ["对方下周三晚上有演出"]


def test_nothing_is_read_in_the_background_without_a_yes_and_calls_are_counted(s, monkeypatch):
    said(s, s.lin, *[f"今天练了第 {i} 首曲子" for i in range(7)])
    s.circle.tick()
    assert not s.calls
    s.circle.save(s.soul, s.lin, TieIn(revision=0, listen=True, model=s.key))
    s.say[:] = [found(("对方每天练曲子", [1, 2]))]
    s.circle.tick()
    s.circle.tick()
    assert len(s.calls) == 1 and s.circle.read(s.soul, s.lin)["notes"][0]["text"] == "对方每天练曲子"
    # A model that keeps failing is asked three times a day at most.
    s.say[:] = ["不是 JSON"]
    monkeypatch.setattr(circle, "REST", timedelta(0))
    said(s, s.lin, *[f"又练了第 {i} 首" for i in range(7)])
    for _ in range(6):
        s.circle.tick()
    assert len(s.calls) == 3
    # Another model needs another yes.
    provider = s.gateway.create_provider("别家", "openai_compatible", "https://other.invalid/v1")
    s.gateway.set_role("chat", provider["id"], "other")
    assert s.circle.read(s.soul, s.lin)["stale"]


def test_the_page_can_read_change_and_forget(s):
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        base = f"/api/souls/{s.soul}/circle"
        assert [p["notes"] for p in c.get(base).json()] == [0, 0]
        note = c.post(f"{base}/{s.lin}/notes", json={"text": "对方不吃香菜"}).json()["notes"][0]
        assert c.patch(f"{base}/{s.lin}/notes/{note['id']}", json={"text": "对方不吃葱"}).json()["notes"][0]["text"] == "对方不吃葱"
        assert c.delete(f"{base}/{s.qiao}/notes/{note['id']}").status_code == 404
        assert c.delete(f"{base}/{s.lin}/notes/{note['id']}").json()["notes"] == []
        assert c.post(f"{base}/{s.lin}/notes", json={"text": "密码是 123"}).status_code >= 400
        assert c.get(f"{base}/{s.owner_id}").status_code >= 400


# ------------------------------------------------------------------ another answer, and an imagined place


def test_another_answer_replaces_the_newest_one_only(s):
    s.say[:] = ["第一种说法", "第二种说法"]
    first = s.simulate_soul_turn(s.soul, "你怎么看", commit_turn=True, turn="turnaaaaaaaa0001")
    again = s.simulate_soul_turn(s.soul, "你怎么看", commit_turn=True, turn="turnaaaaaaaa0001", again=True)
    assert first["reply"] == "第一种说法" and again["reply"] == "第二种说法"
    assert "第一种说法" in s.calls[-1]["messages"][0]["content"]
    assert [x["content"] for x in s.talk.page(s.soul, "dm")["lines"]] == ["你怎么看", "第二种说法"]
    s.simulate_soul_turn(s.soul, "那好吧", commit_turn=True, turn="turnaaaaaaaa0002")
    with pytest.raises(PolicyViolation, match="最近一句"):
        s.simulate_soul_turn(s.soul, "你怎么看", commit_turn=True, turn="turnaaaaaaaa0001", again=True)


def test_an_imagined_place_is_told_to_the_model_and_never_kept(s):
    s.simulate_soul_turn(s.soul, "你好", scene="下雨的旧车站")
    assert "下雨的旧车站" in s.calls[-1]["messages"][0]["content"]
    with pytest.raises(PolicyViolation):
        s.simulate_soul_turn(s.soul, "你好", scene="下雨的旧车站", commit_turn=True)


# ------------------------------------------------------------------ a first word, brought to QQ


@pytest.fixture()
def post(s):
    links = AstrBotLinks(s)
    made = links.create(Grant(adapter_id="bot", soul_id=s.soul, account_ids=[s.accounts[s.owner_id]], mode="both"))
    s.life.configure(s.soul, LifeIn(day=False, journal=False, care=True, quiet_from=0, quiet_to=0, model=s.key), 480)

    def note(text="摄影展快到了", n=1):
        with s.db.tx() as c:
            c.execute("INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,model,written_at,until) VALUES (?,?,'dates',?,'原因',?,'m',?,?)",
                      (f"car_{n}", s.soul, f"c{n}", text, utcnow(), "2099-01-01T00:00:00.000+00:00"))

    tag = hmac.digest(made["token"].encode(), b"qq\nbot\n10001", "sha256").hex()
    ask = lambda **k: links.outbox(made["id"], made["token"], _box(tag, **k))  # noqa: E731
    return links, made, note, ask, tag


def _box(tag, **other):
    from anima.core.services.astrbot import Outbox

    return Outbox(**{"adapter_id": "bot", "homes": [tag], **other})


def _arrival(note, arrived=True):
    from anima.core.services.astrbot import Arrival

    return Arrival(adapter_id="bot", note_id=note, arrived=arrived)


def test_a_first_word_is_handed_out_once_and_only_where_it_was_allowed(s, post):
    links, made, note, ask, tag = post
    note()
    assert ask()["note"] is None  # Off until the owner switches it on.
    links.set_deliver(made["id"], True)
    assert ask(busy=True)["note"] is None and links.list_active()[0]["deliver_note"] == "busy"
    assert ask(homes=[])["note"] is None and links.list_active()[0]["deliver_note"] == "home"
    given = ask()["note"]
    assert given == {"id": "car_1", "text": "摄影展快到了", "to": tag}
    assert ask()["note"] is None
    # Not confirmed: it still waits on the first page.
    assert s.life.home(s.soul, 480)["note"]["id"] == "car_1"
    links.arrived(made["id"], made["token"], _arrival("car_1"))
    assert s.life.home(s.soul, 480)["note"] is None
    assert s.db.query_one("SELECT COUNT(*) AS n FROM raw_events WHERE content='摄影展快到了' AND role='assistant'")["n"] == 1
    with pytest.raises(NotFound):
        links.arrived(made["id"], made["token"], _arrival("car_1"))
    from anima.core.services.astrbot import Inquiry

    told = lambda: links.recall(made["id"], made["token"], Inquiry(  # noqa: E731
        adapter_id="bot", platform="qq", audience="dm", sender_tag=tag, message="好呀"))["context"]
    assert "主动对对方说过：「摄影展快到了」" in told()
    said(s, s.owner_id, "收到", ago=-0.01)
    assert "主动对对方说过" not in told()


def test_a_failed_delivery_stays_in_anima_and_a_friend_never_gets_one(s, post):
    links, made, note, ask, _ = post
    links.set_deliver(made["id"], True)
    note()
    links.arrived(made["id"], made["token"], _arrival(ask()["note"]["id"], False))
    assert ask()["note"] is None and s.life.home(s.soul, 480)["note"]
    friend = links.create(Grant(adapter_id="other", soul_id=s.soul, account_ids=[s.accounts[s.lin]], mode="both"))
    with pytest.raises(PolicyViolation):
        links.set_deliver(friend["id"], True)


def test_nothing_is_delivered_while_talking_or_after_switching_off(s, post):
    links, made, note, ask, _ = post
    links.set_deliver(made["id"], True)
    note()
    said(s, s.owner_id, "在聊呢", ago=0.1)
    assert ask()["note"] is None
    with s.db.tx() as c:
        c.execute("DELETE FROM raw_events")
    s.life.configure(s.soul, LifeIn(day=False, journal=False, care=False), 480)
    assert ask()["note"] is None


def test_routes_and_status_tell_the_plugin(s, post):
    _, made, note, _, tag = post
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        h = {"Authorization": "Bearer " + made["token"]}
        assert c.get("/api/v1/astrbot/status", headers=h).json()["deliver"] is False
        assert c.patch("/api/astrbot/links/" + made["id"], json={"deliver": True}).json()[0]["deliver"] is True
        status = c.get("/api/v1/astrbot/status", headers=h).json()
        assert status["deliver"] is True and status["accounts"] == [hashlib.sha256(tag.encode()).hexdigest()]
        note()
        got = c.post("/api/v1/astrbot/outbox", headers=h, json={"adapter_id": "bot", "homes": [tag]}).json()["note"]
        assert c.post("/api/v1/astrbot/arrived", headers=h, json={"adapter_id": "bot", "note_id": got["id"], "arrived": True}).json()["ok"]
        assert c.post("/api/v1/astrbot/outbox", json={"adapter_id": "bot", "homes": []}).status_code in (401, 403)


def test_the_overview_tells_who_lives_where(s, post):
    links, made, note, ask, tag = post
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        s.vessels.detect = lambda: []  # Never look at the real computer.
        cards = lambda: {x["key"]: x for x in c.get("/api/connections").json()}  # noqa: E731
        first = cards()
        assert list(first) == ["qq", "wechat", "deepseek", "gemini"] and first["wechat"]["state"] == "none"
        assert first["qq"]["state"] == "quiet" and first["qq"]["soul"]["name"] == "潮汐" and first["qq"]["delivery"]["on"] is False
        h = {"Authorization": "Bearer " + made["token"]}
        c.post("/api/v1/astrbot/recall", headers=h, json={"adapter_id": "bot", "platform": "qq", "audience": "dm", "sender_tag": tag, "message": "在吗"})
        links.set_deliver(made["id"], True)
        ask(busy=True)
        now = cards()["qq"]
        assert now["state"] == "live" and now["last_read_at"] and now["delivery"] == {
            "token_id": made["id"], "soul": "潮汐", "on": True, "hint": "busy"}
        s.vessels.detect = lambda: [{"id": "antigravity", "detected": True, "infused": True, "connection": "ready", "soul": {"id": "x", "name": "薄雾"}}]
        assert cards()["gemini"]["state"] == "quiet" and cards()["gemini"]["soul"]["name"] == "薄雾"


def test_first_steps_tick_themselves(s, post):
    steps = lambda c: c.get(f"/api/souls/{s.soul}/home?tz=480").json()["steps"]  # noqa: E731
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        assert steps(c) == {"model": True, "voice": False, "chat": False, "date": False, "place": True}
        s.simulate_soul_turn(s.soul, "你好", commit_turn=True)
        assert steps(c)["chat"] is True
