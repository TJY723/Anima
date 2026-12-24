"""Companions meet on their own. The owner's memories never enter, and theirs never leave as facts."""

import json
import threading
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import world as module
from anima.core.services.events import EventIn
from anima.core.services.world import Gathering, WorldSettings
from anima.core.worker import DreamWorker

SECRET = "主理人下周二要去医院复查"


@pytest.fixture()
def scene(tmp_path, monkeypatch):
    calls = []
    behave = {"line": lambda system, prompt: f"第{len(calls)}句，灯塔的光好像慢了半拍。", "fail": None}
    clock = {"now": datetime.now(timezone.utc)}

    def request(req):
        body = json.loads(req.content)
        system, prompt = (m["content"] for m in body["messages"])
        calls.append((system, prompt))
        if behave["fail"] and behave["fail"](len(calls)):
            return httpx.Response(500, json={})
        if "这次聊天结束了" in prompt:
            me = system.split("「")[1].split("」")[0]
            other = next(n for n in ("晨雾", "星光", "远山") if n != me and n in prompt)
            text = json.dumps({"title": "灯塔的光", "memory": f"我记住了：{me}记得灯塔的光慢了半拍。",
                               "views": [{"name": other, "text": f"{me}觉得{other}看得很细。"},
                                         {"name": "不在场的人", "text": "无关"}]}, ensure_ascii=False)
        else:
            text = behave["line"](system, prompt)
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

    monkeypatch.setattr(module, "utcnow", lambda: clock["now"].isoformat())
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        souls = [a.characters.create(n, share_global=True, persona={
            "personality": p, "speaking_style": "短句", "system_prompt": "不该发送的系统内容"})
            for n, p in (("晨雾", "安静，爱观察"), ("星光", "俏皮，爱反问"), ("远山", "沉稳"))]
        a.memories.add(a.owner_id, a.global_namespace_id, SECRET, pinned=True)
        a.memories.add(a.owner_id, a.characters.get(souls[0])["character_namespace_id"], SECRET + "，只告诉晨雾")
        provider = a.gateway.create_provider("测试模型", "openai_compatible", "https://mock.invalid/v1")
        a.gateway.set_role("chat", provider["id"], "model-a")
        yield a, souls, calls, behave, clock


def turn_on(a, souls, **changes):
    return a.world.configure(WorldSettings(**{"enabled": True, "members": souls, "daily": 3, "idle_minutes": 30} | changes))


def test_each_companion_speaks_for_itself_and_keeps_its_own_memory(scene):
    a, (fog, star, _), calls, _, _ = scene
    before = [a.db.query_one(f"SELECT COUNT(*) FROM {t}")[0] for t in ("memories", "raw_events", "sessions")]
    done = a.world.gather(Gathering(members=[fog, star], topic="灯塔"))
    assert done["state"] == "done" and done["title"] == "灯塔的光"
    assert [line["soul_id"] for line in done["talk"]] == [fog, star] * 3 and len(calls) == 8
    # Persona only, and only the speaker's own.
    for i, (system, prompt) in enumerate(calls[:6]):
        assert ("安静，爱观察" in system) is (i % 2 == 0) and ("俏皮，爱反问" in system) is (i % 2 == 1)
        assert "灯塔" in prompt and "系统内容" not in system + prompt
    sent = json.dumps(calls, ensure_ascii=False)
    assert "医院" not in sent and SECRET not in sent
    # A separate world: nothing becomes a fact about the owner.
    assert before == [a.db.query_one(f"SELECT COUNT(*) FROM {t}")[0] for t in ("memories", "raw_events", "sessions")]
    mine = a.world.memories(fog)
    assert [m["text"] for m in mine["items"]] == ["晨雾记得灯塔的光慢了半拍。"] and mine["items"][0]["with"] == ["星光"]
    assert mine["views"][0]["text"] == "晨雾觉得星光看得很细。" and len(mine["views"]) == 1
    # They remember the previous meeting, each from their own side.
    a.world.gather(Gathering(members=[star, fog]))
    system = calls[8][0]
    assert "星光记得灯塔的光慢了半拍" in system and "晨雾记得" not in system and "星光觉得晨雾看得很细" in system
    assert {e["purpose"] for e in a.gateway.list_egress()} == {"soul_world"}


def test_background_waits_for_absence_and_respects_every_limit(scene):
    a, souls, calls, _, clock = scene
    tick, now = a.world.tick, clock["now"]
    assert tick() is None and not calls  # Off until the owner turns it on.
    turn_on(a, souls, daily=2)
    a.log_realtime_events(platform="chat", external_session_id="s", character_id=souls[0], audience="dm",
                          events=[EventIn("user", "我在呢", now.isoformat(), sender_principal_id=a.owner_id)])
    assert tick() is None
    clock["now"] = now + timedelta(minutes=31)
    first = tick()
    assert first["origin"] == "auto" and first["state"] == "done"
    assert tick() is None  # They do not meet back to back.
    a.gateway.update_policy({"paused": True})
    clock["now"] += timedelta(hours=26)
    assert tick() is None and "休息" in a.world.overview()["notice"]
    a.gateway.update_policy({"paused": False})
    second = tick()
    assert {c["id"] for c in second["cast"]} != {c["id"] for c in first["cast"]}  # The pair that waited longest.
    count = len(calls)
    a.gateway.update_policy({"daily_token_budget": 1})
    a.db._conn.execute("UPDATE egress_log SET tokens_in=50")
    clock["now"] += timedelta(hours=26)
    assert tick() is None and len(calls) == count
    assert "上限" in a.world.overview()["notice"]


def test_daily_limit(scene, monkeypatch):
    a, souls, _, _, clock = scene
    turn_on(a, souls, daily=1, idle_minutes=5)
    monkeypatch.setattr(module, "SPACING", timedelta(0))
    assert a.world.tick()
    monkeypatch.setattr(a.world, "_today", lambda: 1)
    clock["now"] += timedelta(hours=20)
    assert a.world.tick() is None


def test_changing_the_model_needs_a_new_approval(scene):
    a, souls, calls, _, clock = scene
    turn_on(a, souls)
    other = a.gateway.create_provider("另一个", "openai_compatible", "https://other.invalid/v1")
    a.gateway.set_role("chat", other["id"], "model-b")
    clock["now"] += timedelta(hours=5)
    assert a.world.tick() is None and not calls and "更换" in a.world.overview()["notice"]
    turn_on(a, souls)
    assert a.world.tick()["model"] == "model-b"


def test_failure_keeps_a_real_exchange_and_drops_a_lonely_line(scene):
    a, (fog, star, _), calls, behave, _ = scene
    behave["fail"] = lambda n: n == 2
    with pytest.raises(Exception, match="500"):
        a.world.gather(Gathering(members=[fog, star]))
    assert not a.world.overview()["scenes"]
    behave["fail"] = lambda n: n == 7
    with pytest.raises(Exception, match="500"):
        a.world.gather(Gathering(members=[fog, star]))
    [kept] = a.world.overview()["scenes"]
    assert kept["state"] == "cut" and kept["lines"] == 4 and a.world.overview()["notice"]
    behave["fail"] = None
    a.world.gather(Gathering(members=[fog, star]))
    assert not a.world.overview()["notice"]


def test_lines_are_cleaned_and_unsafe_text_is_never_kept(scene):
    a, (fog, star, _), _, behave, _ = scene
    behave["line"] = lambda *_: "<think>想一想</think>晨雾：「今天的风很轻。」"
    talk = a.world.gather(Gathering(members=[fog, star]))["talk"]
    assert talk[0]["text"] == "今天的风很轻。"
    behave["line"] = lambda *_: "我的密码是 123456"
    with pytest.raises(Exception, match="内容检查"):
        a.world.gather(Gathering(members=[fog, star]))
    assert "123456" not in json.dumps([dict(r) for r in a.db.query("SELECT text FROM world_lines")])


def test_stopping_deleting_and_overlapping(scene):
    a, (fog, star, far), calls, behave, clock = scene
    turn_on(a, [fog, star])
    stop = threading.Event()

    def line(*_):
        if len(calls) == 3:
            stop.set()
        if len(calls) == 1:
            with pytest.raises(Conflict):
                a.world.gather(Gathering(members=[fog, far]))
        return "嗯，我也这么想。"

    behave["line"] = line
    clock["now"] += timedelta(hours=1)
    cut = a.world.tick(stop)
    assert cut["state"] == "cut" and len(cut["talk"]) == 3 and not cut["memories"]
    behave["line"] = lambda *_: "好呀。"
    done = a.world.gather(Gathering(members=[fog, star]))
    a.world.delete_scene(done["id"])
    assert not a.world.memories(fog)["items"] and not a.world.memories(fog)["views"]

    def erase(*_):
        for r in a.db.query("SELECT id FROM world_scenes WHERE state='live'"):
            a.world.delete_scene(r["id"])
        return "说到一半。"

    behave["line"] = erase
    with pytest.raises(Conflict):
        a.world.gather(Gathering(members=[fog, star]))
    assert a.db.query_one("SELECT COUNT(*) FROM world_lines")[0] == 3


def test_a_companion_can_tell_the_owner_but_nobody_else(scene):
    a, (fog, star, far), _, _, _ = scene
    a.world.gather(Gathering(members=[fog, star]))
    asked = a.recall.recall(fog, "你最近在忙什么")["compiled_context"]["text"]
    assert "晨雾记得灯塔" in asked and "用户当时不在场" in asked
    assert "晨雾记得灯塔" in a.world.for_turn(fog, "星光最近怎么样") and not a.world.for_turn(far, "你最近在忙什么")
    assert not a.world.for_turn(fog, "帮我看看这段话")
    assert "灯塔" not in a.recall.recall(fog, "你最近在忙什么", audience="group")["compiled_context"]["text"]
    friend = a.people.save("友人")["id"]
    a.people.link(friend, "qq", "20001")
    seen = a.recall.recall(fog, "你最近在忙什么", sender_platform="qq", sender_external_id="20001")
    assert "灯塔" not in seen["compiled_context"]["text"]


def test_api_worker_and_restart(scene):
    a, souls, calls, behave, clock = scene
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:
        body = {"enabled": True, "members": souls[:1], "daily": 3, "idle_minutes": 30}
        assert c.put("/api/world", json=body).status_code == 422
        assert c.put("/api/world", json=body | {"members": ["missing", souls[0]]}).status_code == 404
        assert c.put("/api/world", json=body | {"members": souls}).json()["settings"]["enabled"]
        assert c.post("/api/world/scenes", json={"topic": "密码是什么"}).status_code == 422 and not calls
        made = c.post("/api/world/scenes", json={"topic": "看海"}).json()
        view = c.get("/api/world").json()
        assert view["scenes"][0]["id"] == made["id"] and view["live"] is None and view["model"]["model"] == "model-a"
        assert c.get("/api/world/scenes/" + made["id"]).json()["talk"]
        note = made["memories"][0]
        assert c.delete("/api/world/memories/" + note["id"]).is_success
        assert c.get("/api/world/souls/" + note["soul_id"]).json()["items"] == []
        assert c.delete("/api/world/scenes/" + made["id"]).is_success
        assert c.get("/api/world/scenes/" + made["id"]).status_code == 404
    clock["now"] += timedelta(hours=2)
    DreamWorker(a)._tick()
    assert len(a.world.overview()["scenes"]) == 1
    # An interrupted process leaves no conversation that looks like it is still going on.
    a.db._conn.execute("UPDATE world_scenes SET state='live'")
    again = module.WorldService(a.db, a.gateway, a.owner_id)
    assert again.overview()["scenes"][0]["state"] == "cut"
    # A conversation running now is never mistaken for an interrupted one.
    again, seen = module.WorldService(a.db, a.gateway, a.owner_id), []
    behave["line"] = lambda *_: seen.append(again.overview()["live"]) or "嗯。"
    assert again.gather(Gathering(members=souls[:2]))["state"] == "done" and all(seen)


def test_needs_two_companions_and_a_model(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        one = a.characters.create("独自")
        with pytest.raises(PolicyViolation, match="两个伙伴"):
            a.world.gather(Gathering())
        two = a.characters.create("同伴")
        with pytest.raises(PolicyViolation, match="模型"):
            a.world.gather(Gathering())
        with pytest.raises(PolicyViolation, match="模型"):
            turn_on(a, [one, two])
