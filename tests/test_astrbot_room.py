"""TA's room inside AstrBot: one companion, opened by the owner, and nothing beyond it."""

import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.chat_scope import whose
from anima.core.services.dates import DateIn
from anima.core.services.life import LifeIn
from anima.core.services.pen import Here
from anima.core.services.room import IN_CHAT, STEPS

LINKS, ROOM = "/api/astrbot/links", "/api/v1/astrbot/room"


@pytest.fixture
def scene(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
            mine, other = a.characters.create("星舟", persona={"personality": "安静"}), a.characters.create("远山")
            me = a.people.link(a.owner_id, "qq", "001234")["id"]
            friend = a.people.link(a.people.save("友人")["id"], "qq", "055567")["id"]
            yield a, c, mine, other, me, friend


def space(a, soul):
    return a.characters.get(soul)["character_namespace_id"]


def pair(c, soul, accounts, **more):
    code = c.post(LINKS + "?pair=true", json={"soul_id": soul, "adapter_id": "bot", "account_ids": accounts, "mode": "both", **more})
    assert code.status_code == 201, code.text
    return c.post("/api/access/astrbot", headers={"X-Anima-Pairing": code.json()["token"]}).json()["token"]


def door(c, token):
    def step(do, _status=200, _sender=None, **data):
        body = {"do": do, "tz": 480, "data": data} | ({"sender_tag": tag(token, _sender)} if _sender else {})
        got = c.post(ROOM, json=body, headers={"Authorization": "Bearer " + token})
        assert got.status_code == _status, got.text
        return got.json()
    return step


def tag(token, sender):
    return hmac.digest(token.encode(), f"qq\nbot\n{sender}".encode(), "sha256").hex()


def test_the_room_stays_shut_until_the_owner_opens_it(scene):
    a, c, mine, _, me, friend = scene
    token = pair(c, mine, [me])
    status = c.get("/api/v1/astrbot/status", headers={"Authorization": "Bearer " + token}).json()
    assert status["room"] is False and status["name"] == "星舟"
    assert "还没有允许" in door(c, token)("look", 403)["message"]
    link = c.get(LINKS).json()[0]
    assert link["can_room"] and not link["room"]
    assert c.patch(f"{LINKS}/{link['token_id']}", json={"room": True}).json()[0]["room"] is True
    assert door(c, token)("look")["name"] == "星舟"
    # Taking the owner's account away shuts it again, without touching the switch.
    a.people.unlink(a.owner_id, me)
    door(c, token)("look", 403)


def test_a_connection_of_friends_never_gets_a_room(scene):
    _, c, mine, _, _, friend = scene
    body = {"soul_id": mine, "adapter_id": "bot", "account_ids": [friend], "mode": "both", "room": True}
    assert c.post(LINKS + "?pair=true", json=body).status_code == 422
    pair(c, mine, [friend])
    link = c.get(LINKS).json()[0]
    assert not link["can_room"] and c.patch(f"{LINKS}/{link['token_id']}", json={"room": True}).status_code == 422


def test_nothing_of_another_companion_can_be_seen_or_changed(scene):
    a, c, mine, other, me, _ = scene
    step = door(c, pair(c, mine, [me], room=True))
    secret = a.memories.add(a.owner_id, space(a, other), "只属于远山的事")
    shared = a.memories.add(a.owner_id, a.global_namespace_id, "公用的事")
    when = a.dates.add(other, DateIn(title="远山的日子", month=1, day=2))
    with a.db.tx() as t:
        t.execute("INSERT INTO soul_journal(id,soul_id,kind,first_day,last_day,title,body,mood,model,written_at) VALUES"
                  " ('j_other',?,'day','2026-01-02','2026-01-02','远山的日记','正文','','m','2026-01-02T00:00:00Z')", (other,))
        t.execute("INSERT INTO memory_candidates(id,namespace_id,character_id,kind,content,realm,epistemic,temporal,fingerprint,created_at)"
                  " VALUES ('c_other',?,?,'fact','远山的待定','reality','user_stated','timeless','x','2026-01-02T00:00:00Z')", (space(a, other), other))
    everything = json.dumps([step(k) for k in ("look", "memories", "waiting", "line", "diary", "dates", "manner", "life")], ensure_ascii=False)
    assert "远山" not in everything and "公用的事" not in everything
    for mid in (secret, shared):
        step("change", 404, id=mid, revision=1, content="改掉")
        step("mark", 404, id=mid, revision=1, action="trash")
    step("accept", 404, id="c_other")
    step("reject", 404, id="c_other")
    step("entry", 404, id="j_other")
    step("drop_entry", 404, id="j_other")
    step("edit_entry", 404, id="j_other", title="x", body="y")
    step("drop_date", 404, id=when)
    step("change_date", 404, id=when, title="x", month=1, day=2)
    assert a.memories.get(a.owner_id, secret)["content"] == "只属于远山的事"


def test_only_listed_steps_with_the_right_shape_exist(scene):
    _, c, mine, other, me, _ = scene
    token = pair(c, mine, [me], room=True)
    step = door(c, token)
    assert "先更新 Anima" in step("export", 422)["message"]
    step("remember", 422, content="x", namespace_id="ns_other")
    step("look", 422, soul_id=other)
    step("memories", 422, show="everything")
    got = c.post(ROOM, json={"do": "look", "soul_id": other}, headers={"Authorization": "Bearer " + token})
    assert got.status_code == 422
    # The key opens nothing but its own few addresses.
    for path in ("/api/souls", "/api/memories", LINKS, "/api/overview"):
        assert c.get(path, headers={"Authorization": "Bearer " + token}).status_code in (401, 403)
    assert IN_CHAT <= STEPS.keys()


def test_memories_are_kept_changed_and_brought_back(scene):
    a, c, mine, _, me, _ = scene
    step = door(c, pair(c, mine, [me], room=True))
    kept = step("remember", content="用户不吃香菜")["memory"]
    assert kept["epistemic"] == "user_confirmed"
    changed = step("change", id=kept["id"], revision=kept["revision"], content="用户不吃香菜和芹菜", cues="点菜、火锅")["memory"]
    step("change", 409, id=kept["id"], revision=kept["revision"], content="旧的一页")
    assert step("memories", q="芹菜")["items"][0]["id"] == kept["id"]
    assert step("recall", message="今晚火锅吗")["items"] == ["用户不吃香菜和芹菜"]
    pinned = step("mark", id=kept["id"], revision=changed["revision"], action="pin")["memory"]
    assert [m["id"] for m in step("memories", show="pinned")["items"]] == [kept["id"]]
    gone = step("mark", id=kept["id"], revision=pinned["revision"], action="trash")["memory"]
    assert not step("memories")["items"] and step("memories", show="trash")["items"]
    step("mark", id=kept["id"], revision=gone["revision"], action="restore")
    assert step("look")["counts"]["memories"] == 1
    assert "没有保存" in step("remember", 422, content="我的密码是 1234")["message"]
    for i in range(33):
        a.memories.add(a.owner_id, space(a, mine), f"第 {i} 件事")
    first = step("memories")
    assert len(first["items"]) == 30 and first["more"] and len(step("memories", offset=30)["items"]) == 4


def test_what_waits_for_a_yes_can_be_settled(scene):
    a, c, mine, _, me, _ = scene
    step = door(c, pair(c, mine, [me], room=True))
    with a.db.tx() as t:
        for i in range(2):
            t.execute("INSERT INTO memory_candidates(id,namespace_id,character_id,kind,content,realm,epistemic,temporal,fingerprint,created_at)"
                      " VALUES (?,?,?,'fact',?,'reality','user_stated','timeless',?,'2026-01-02T00:00:00Z')",
                      (f"c{i}", space(a, mine), mine, f"待定 {i}", f"f{i}"))
    assert step("look")["counts"]["waiting"] == 2 and len(step("waiting")["items"]) == 2
    step("accept", id="c0", content="改过的说法")
    step("reject", id="c1")
    assert step("memories")["items"][0]["content"] == "改过的说法" and not step("waiting")["items"]


def test_days_words_and_mood_are_saved_where_anima_keeps_them(scene):
    a, c, mine, _, me, _ = scene
    step = door(c, pair(c, mine, [me], room=True))
    added = step("add_date", title="看海", month=8, day=1, year=2025)["items"][0]
    assert step("change_date", id=added["id"], title="第一次看海", month=8, day=1, year=2025, lead_days=3)["items"][0]["title"] == "第一次看海"
    assert "没有这一天" in step("add_date", 422, title="x", month=2, day=31)["message"]
    assert not step("drop_date", id=added["id"])["items"]
    page = step("manner")
    saved = step("save_manner", revision=page["revision"], address="小满", manner=page["manner"] | {"phrases": ["慢慢来"]})
    assert saved["address"] == "小满" and a.manner.of(mine).phrases == ["慢慢来"]
    step("save_manner", 409, revision=page["revision"], address="旧页", manner=page["manner"])
    words = step("save_words", personality="安静，记性好", speaking_style="", background="住在海边")["words"]
    assert words["background"] == "住在海边" and a.characters.get(mine)["persona"]["personality"] == "安静，记性好"
    assert step("mood", mood="安心", note="你回来了")["mood"]["mood"] == "安心"


def test_the_page_says_why_ta_is_quiet(scene):
    a, c, mine, _, me, _ = scene
    step = door(c, pair(c, mine, [me], room=True))
    assert step("life")["standing"]["state"] == "off"
    # Without a model nothing can be switched on.
    step("save_life", 422, day=True, journal=False, care=False)
    rules = LifeIn(day=False, journal=False, care=True).model_dump() | {"asks": [], "notice": "", "stale": False}
    noon = datetime(2026, 6, 10, 4, 0, tzinfo=timezone.utc)
    care, here = a.life.care, Here(480, noon)
    assert care.standing(mine, rules, here)["state"] == "nothing"
    assert care.standing(mine, rules | {"quiet_from": 11, "quiet_to": 13}, here)["state"] == "night"
    with a.db.tx() as t:
        for i, ago in enumerate((30, 60)):
            t.execute("INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,model,written_at,until,state) VALUES (?,?,'plans',?,'起因','话','m',?,?,'answered')",
                      (f"n{i}", mine, f"c{i}", (noon - timedelta(hours=ago)).isoformat(timespec="milliseconds"), noon.isoformat()))
    assert care.standing(mine, rules | {"weekly": 2}, here)["state"] == "enough"
    assert care.standing(mine, rules | {"weekly": 3}, here)["state"] == "nothing"


def test_words_typed_in_a_chat_only_work_for_the_owner(scene):
    _, c, mine, _, me, friend = scene
    token = pair(c, mine, [me, friend], room=True)
    step = door(c, token)
    assert step("remember", _sender="001234", content="用户周三练琴")["memory"]["content"] == "用户周三练琴"
    step("look", 403, _sender="055567")
    step("look", 403, _sender="999999")
    step("save_words", 403, _sender="001234", personality="")
    homes = {"adapter_id": "bot", "homes": [tag(token, "055567"), tag(token, "001234")]}
    got = c.post("/api/v1/astrbot/home", json=homes, headers={"Authorization": "Bearer " + token}).json()
    assert got == {"to": tag(token, "001234")}
    assert hashlib.sha256(got["to"].encode()).hexdigest() in c.get("/api/v1/astrbot/status", headers={"Authorization": "Bearer " + token}).json()["accounts"]


def test_a_private_chat_knows_the_day_and_the_dates(scene):
    a, c, mine, _, me, friend = scene
    token = pair(c, mine, [me, friend])
    now = a.life.here(mine, 0)
    with a.db.tx() as t:
        t.execute("INSERT INTO soul_life(soul_id,day_on,journal_on,care_on,weekly,quiet_from,quiet_to,topics_json,asks_json,tz,updated_at)"
                  " VALUES (?,1,0,0,2,22,8,'[]','[]',0,?)", (mine, datetime.now(timezone.utc).isoformat()))
        t.execute("INSERT INTO soul_days(soul_id,day,hours_json,topic,model,written_at) VALUES (?,?,?,'','m','')",
                  (mine, now.today.isoformat(), json.dumps([{"at": "00:00", "doing": "给阳台的薄荷浇水", "energy": ""}], ensure_ascii=False)))

    def recall(sender):
        body = {"platform": "qq", "adapter_id": "bot", "audience": "dm", "sender_tag": tag(token, sender), "message": "你在干嘛"}
        return c.post("/api/v1/astrbot/recall", json=body, headers={"Authorization": "Bearer " + token}).json()["context"]

    assert "薄荷" in recall("001234") and "想象出来的日常" in recall("001234")
    assert "薄荷" not in recall("055567")
    # What TA says about an imagined day is never learned as something that happened.
    turn = {"platform": "qq", "adapter_id": "bot", "audience": "dm", "sender_tag": tag(token, "001234"), "message": "你在干嘛",
            "reply": "在给薄荷浇水", "message_id": "m1", "conversation_id": "c1"}
    assert c.post("/api/v1/astrbot/capture", json=turn, headers={"Authorization": "Bearer " + token}).status_code == 201
    assert a.db.query_one("SELECT COUNT(*) AS n FROM soul_day_lines")["n"] == 1


def test_the_owners_own_words_are_not_taken_for_the_companions(scene):
    a, c, mine, _, me, _ = scene
    token = pair(c, mine, [me], room=True)
    door(c, token)("remember", content="我怕吃辣")
    a.memories.add(a.owner_id, space(a, mine), "用户怕吃香菜")
    a.memories.add(a.owner_id, space(a, mine), "我们约好一起吃火锅")
    body = {"platform": "qq", "adapter_id": "bot", "audience": "dm", "sender_tag": tag(token, "001234"), "message": "晚上吃火锅，怕吃辣和香菜的怎么办"}
    context = c.post("/api/v1/astrbot/recall", json=body, headers={"Authorization": "Bearer " + token}).json()["context"]
    assert "我怕吃辣（「我」是用户本人）" in context
    assert "用户怕吃香菜（" not in context and "一起吃火锅（" not in context
    assert whose("我答应过要陪着", "agt_1") == "我答应过要陪着" and whose("自我介绍") == "自我介绍"


def test_where_ta_lives_is_chosen_here_but_not_where_the_owner_does(scene):
    a, c, mine, other, me, _ = scene
    asked = []
    a.outside.transport = httpx.MockTransport(lambda req: (asked.append(str(req.url)), httpx.Response(503))[1])
    token = pair(c, mine, [me], room=True)
    step = door(c, token)
    assert step("look")["outside"]["weather"] is None and step("outside") == {"yours": None, "mode": "same", "place": None, "weather": [], "trouble": ""}
    city = step("find_city", q="杭州")["found"][0]
    assert not asked
    own = step("save_outside", mode="own", place=city)
    assert own["mode"] == "own" and own["place"]["name"] == "杭州" and own["trouble"] and len(asked) == 1 and "latitude=30.3" in asked[0]
    assert a.outside.yours() is None and a.outside.read(other, a.life.here(other, 480))["mode"] == "same"
    step("save_outside", 422, mode="own")
    step("save_outside", 422, mode="same", yours=city)
    assert step("save_outside", mode="off")["place"]["name"] == "杭州"
    assert not {"outside", "save_outside", "find_city"} & IN_CHAT
