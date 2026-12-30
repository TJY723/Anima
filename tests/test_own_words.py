"""Beside every ready-made choice the owner may write their own, and it takes the place of that choice."""

import json
from datetime import datetime, timezone

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.db import utcnow
from anima.core.secrets import MemorySecretStore
from anima.core.services.circle import TieIn
from anima.core.services.life import LifeIn
from anima.core.services.manner import Manner
from anima.core.services.pen import Here
from anima.core.services.voice import Voice


@pytest.fixture
def anima(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        yield a


def test_own_words_replace_the_line_and_step_back_when_it_is_serious():
    manner = Manner(length="short", length_own="先一句结论，我追问再展开", emoji_own="只用 ❄️", actions_own="动作写在星号里",
                    marks_own=["说完会停一下再补半句"], heat="steady", heat_own=1.2)
    lines = manner.lines("在干嘛")
    assert lines[0] == "先一句结论，我追问再展开" and {"只用 ❄️", "动作写在星号里", "说完会停一下再补半句"} <= set(lines)
    assert manner.temperature == 1.2 and Manner(heat="steady").temperature == .35
    grave = manner.lines("我外婆今天去世了")
    assert not {"只用 ❄️", "说完会停一下再补半句"} & set(grave) and "不用表情符号和颜文字。" in grave
    with pytest.raises(ValueError):
        Manner(length_own="两行\n不行")
    with pytest.raises(ValueError):
        Manner(marks_own=["x" * 61])


def test_own_tone_and_initiative_reach_the_model(anima):
    sid = anima.characters.create("青藤")
    voice = Voice(tone="gentle", tone_own="冷冷的，但句尾会软下来", initiative_own="我卡住超过两句再出主意")
    said = voice.guidance("今天写了一点", turns=0, recent_replies=[])
    assert "冷冷的，但句尾会软下来。" in said and "我卡住超过两句再出主意。" in said and "语气温和" not in said
    with pytest.raises(ValueError):
        Voice(tone_own="我的密码是 hunter2hunter2")
    anima.souls.update_values_and_self(sid, will_note="我连着两天没提毕设，就问一句")
    anima.souls.create_goal(sid, kind="goal", title="写完毕设")
    text = anima.recall.recall(sid, "晚上好")["compiled_context"]["text"]
    assert "什么时候主动提起：我连着两天没提毕设，就问一句" in text and "自主意愿档位" not in text


def test_how_to_be_with_a_friend(anima):
    sid, pid = anima.characters.create("青藤"), anima.people.save("小满")["id"]
    anima.circle.save(sid, pid, TieIn(revision=0, weight="known", how="别提考研，多聊猫"))
    assert anima.circle.read(sid, pid)["how"] == "别提考研，多聊猫"
    said = anima.circle.for_turn(sid, pid, "在吗")
    assert "别提考研，多聊猫" in said and "你们是熟人" not in said


def test_reminders_come_on_their_day_once_and_can_be_dropped(anima):
    sid = anima.characters.create("青藤")
    p = anima.gateway.create_provider("Local", "openai_compatible", "http://127.0.0.1:9999/v1")
    anima.gateway.set_role("extraction", p["id"], "small")
    key = anima.life.read(sid)["model"]["key"]
    rules = {"day": False, "journal": False, "care": True, "topics": ["dates"], "model": key}
    ask = {"id": "piano", "text": "问我练琴了没", "days": [2], "hour": 19}
    saved = anima.life.configure(sid, LifeIn.model_validate(rules | {"asks": [ask]}), 0)
    assert saved["asks"] == [ask]
    # An older page does not know about reminders and must not wipe them.
    assert anima.life.configure(sid, LifeIn.model_validate(rules), 0)["asks"] == [ask]
    life, care = anima.life._saved(sid), anima.life.care
    wednesday = Here(0, datetime(2026, 12, 30, 19, 30, tzinfo=timezone.utc))
    reason = care.due(sid, life, wednesday)
    assert "练琴" in reason.text and reason.cause == "ask:piano:2026-12-30"
    assert care.due(sid, life, Here(0, datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc))) is None
    assert care.due(sid, life, Here(0, datetime(2026, 12, 31, 19, 30, tzinfo=timezone.utc))) is None
    with anima.db.tx() as c:
        c.execute("INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,model,written_at,until) VALUES ('n',?,'plans',?,?,'琴碰了吗','m',?,'2099-01-01')",
                  (sid, reason.cause, reason.text, utcnow()))
    assert care.due(sid, life, wednesday) is None and care.waiting(sid, wednesday)["topic"] == "asks"
    anima.life.dismiss(sid, "n", never=True)
    after = anima.life.read(sid)
    assert after["asks"] == [] and after["topics"] == ["dates"] and after["care"]


def test_the_board_tells_only_what_is_known(anima):
    client = owner_client(anima, base_url="http://127.0.0.1:7437")
    board = client.get("/api/board").json()
    states = {a["id"]: a["state"] for a in board["apps"]}
    assert states["qq"] == states["wechat"] == "off" and board["models"]["talk"]["state"] == "missing"
    p = anima.gateway.create_provider("Local", "openai_compatible", "http://127.0.0.1:9999/v1")
    anima.gateway.set_role("chat", p["id"], "talker")
    anima.gateway.set_role("embedding", p["id"], "finder")
    models = client.get("/api/board").json()["models"]
    assert models["talk"] | {"state": "untried", "model": "talker"} == models["talk"] and models["search"]["model"] == "finder"
    sid = anima.characters.create("青藤")
    token = anima.agents.issue_token(sid, label="Cherry · 笔记本")
    mine = next(a for a in client.get("/api/board").json()["apps"] if a["name"] == "Cherry")
    assert mine["state"] == "new" and mine["soul"]["name"] == "青藤" and token["token"] not in json.dumps(board)
    anima.agents.verify_token(token["token"])
    assert next(a for a in client.get("/api/board").json()["apps"] if a["name"] == "Cherry")["state"] == "now"


def test_a_code_that_ran_out_was_never_a_broken_connection(anima):
    client = owner_client(anima, base_url="http://127.0.0.1:7437")
    sid = anima.characters.create("青藤")
    made = client.post("/api/dsh/links", json={"soul_id": sid, "label": "写作"}, headers={"X-Anima-Client": "qa"})
    assert made.status_code == 201, made.text

    def row():
        return next(a for a in client.get("/api/board").json()["apps"] if a["id"] == "deepseek")

    assert row()["state"] == "wait"
    with anima.db.tx() as c:
        c.execute("UPDATE app_tokens SET created_at='2026-01-01T00:00:00.000+00:00'")
    assert (row()["state"], row()["note"]) == ("fix", "连接码过期了，重新生成一个就好")
