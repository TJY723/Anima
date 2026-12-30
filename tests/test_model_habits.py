"""Every model has its own tics, so what is kept out belongs to the model. A companion keeps habits and secret signs."""

import json

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.manner import FAMILIES, TICS, HabitsIn, Manner, MannerIn, family, through, writing_note

OWN = {"base_url": "http://127.0.0.1:7437", "headers": {"X-Anima-Client": "test"}}


@pytest.fixture
def s(tmp_path):
    calls, say = [], ["好呀。"]

    def request(req):
        body = json.loads(req.content)
        calls.append(body)
        return httpx.Response(200, json={"choices": [{"message": {"content": say.pop(0) if len(say) > 1 else say[0]}}]})

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.calls, a.say = calls, say
        a.one, a.two = a.characters.create("潮汐"), a.characters.create("青藤")
        a.provider = a.gateway.create_provider("测试", "openai_compatible", "https://mock.invalid/v1")["id"]
        a.gateway.set_role("chat", a.provider, "deepseek-chat")
        yield a


def habits(a, model, **values):
    return a.manner.set_habits(HabitsIn(model=model, **values))


def talk(a, soul, message="今天有点累", **more):
    turn = a.simulate_soul_turn(soul, message, use_llm=True, commit_turn=True, **more)
    return turn["reply"], a.calls[-1]["messages"][0]["content"]


def test_one_model_one_set_of_rules_for_every_companion(s):
    habits(s, "deepseek-chat", plain=["purple"], avoid=["稳稳地"], note="少用比喻")
    for soul in (s.one, s.two):
        told = talk(s, soul)[1]
        assert TICS["purple"].rule in told and "「稳稳地」" in told and "少用比喻" in told
        assert TICS["service"].rule not in told
    # Another model does not inherit them.
    s.gateway.set_role("chat", s.provider, "qwen-max")
    told = talk(s, s.one)[1]
    assert "稳稳地" not in told and TICS["service"].rule in told


def test_until_a_model_has_its_own_settings_the_earlier_ones_count(s):
    s.manner.save(s.one, MannerIn(revision=0, manner=Manner(plain=["dash"], mend="off")))
    s.say[:] = ["**好**——"]
    assert talk(s, s.one)[0] == "**好**——"
    habits(s, "deepseek-chat", plain=["layout"], mend="local")
    assert talk(s, s.one)[0] == "好——"


def test_what_the_companion_likes_to_say_wins_over_the_model(s):
    s.manner.save(s.one, MannerIn(revision=0, manner=Manner(phrases=["慢慢来"], avoid=["随便"])))
    habits(s, "deepseek-chat", avoid=["慢慢来", "说白了"])
    heard = through(s.db, s.manner.of(s.one), "deepseek-chat")
    assert heard.avoid == ["随便", "说白了"] and heard.phrases == ["慢慢来"]


def test_a_second_look_follows_the_model(s):
    habits(s, "deepseek-chat", plain=["purple"], mend="model")
    s.say[:] = ["空气仿佛凝固了，今天早点睡吧。", "屋里很静，今天早点睡吧。"]
    assert talk(s, s.one)[0] == "屋里很静，今天早点睡吧。"
    assert TICS["purple"].rule in s.calls[-1]["messages"][0]["content"]


def test_apps_with_a_model_of_their_own_have_their_own_settings(s):
    assert s.manner.hint(s.one, "你好", audience="dm", to_owner=True, through="app:dsh") == ""
    habits(s, "app:dsh", plain=["dash"], note="别写小标题")
    said = s.manner.hint(s.one, "你好", audience="dm", to_owner=True, through="app:dsh")
    assert TICS["dash"].rule in said and "别写小标题" in said and TICS["service"].rule not in said
    assert s.manner.hint(s.one, "你好", audience="dm", to_owner=True, through="app:astrbot") == ""


def test_pages_written_alone_follow_the_model_too(s):
    assert writing_note(s.db, "deepseek-chat", [None]) == ""
    assert TICS["purple"].rule in writing_note(s.db, "deepseek-chat", [Manner()])
    habits(s, "deepseek-chat", plain=["dash"], avoid=["仿若"], note="写具体的事")
    text = writing_note(s.db, "deepseek-chat", [Manner()])
    assert TICS["dash"].rule in text and TICS["purple"].rule not in text and "仿若" in text and "写具体的事" in text


def test_counted_per_model_and_never_mixed(s):
    s.say[:] = ["希望对你有帮助。"]
    for _ in range(3):
        talk(s, s.one)
    s.gateway.set_role("chat", s.provider, "qwen-max")
    s.say[:] = ["我在想——"]
    talk(s, s.two)
    first, second = s.manner.heard_from("deepseek-chat"), s.manner.heard_from("qwen-max")
    assert first["replies"] == 3 and first["tics"] == [{"key": "service", "count": 3}]
    assert second["replies"] == 1 and second["tics"] == [{"key": "dash", "count": 1}]
    assert s.manner.heard_from("app:dsh")["replies"] == 0


def test_the_page_lists_what_really_speaks(s):
    with owner_client(s, **OWN) as c:
        page = c.get("/api/manner/speakers").json()
        assert [x["model"] for x in page["speakers"]] == ["deepseek-chat"]
        assert page["speakers"][0] | {"habits": 0} == {
            "model": "deepseek-chat", "provider": "测试", "speaks": True, "note": "", "starter": page["speakers"][0]["starter"],
            "app": False, "saved": False, "habits": 0, "family": "deepseek"}
        assert all(f["note"] and set(f["plain"]) <= TICS.keys() for f in page["families"])
        body = {"model": "deepseek-chat", "plain": ["dash"], "avoid": [], "mend": "off", "note": "短一点"}
        saved = c.put("/api/manner/speakers", json=body).json()["speakers"][0]
        assert saved["saved"] and saved["habits"] == {"plain": ["dash"], "avoid": [], "mend": "off"} and saved["note"] == "短一点"
        for wrong in ({"plain": ["x"]}, {"avoid": ["api_key=abcdefabcdef"]}, {"mend": "always"}, {"model": ""}):
            assert c.put("/api/manner/speakers", json=body | wrong).status_code == 422
        assert c.get("/api/manner/heard", params={"model": "deepseek-chat"}).json()["replies"] == 0


@pytest.mark.parametrize("model, key", [
    ("deepseek-v3.2", "deepseek"), ("Qwen/Qwen3-32B", "qwen"), ("glm-4.6", "glm"), ("doubao-seed-1.6", "doubao"),
    ("moonshot-v1-8k", "kimi"), ("gpt-5.2", "gpt"), ("o4-mini", "gpt"), ("claude-sonnet-5", "claude"), ("gemini-3-pro", "gemini"),
])
def test_families_are_told_apart(model, key):
    assert family(model).key == key


def test_every_family_suggests_less_than_everything():
    assert all(0 < len(f.plain) < len(TICS) for f in FAMILIES) and family("my-own-model") is None


# ------------------------------------------------------------------ secret signs


SIGNS = [{"you": "红灯", "ta": "我需要安静，陪着就好，不要问"}, {"you": "老地方", "ta": "指河边的旧书店"}]


def test_a_sign_is_understood_at_once_and_stays_between_the_two(s):
    s.manner.save(s.one, MannerIn(revision=0, manner=Manner(signs=SIGNS)))
    told = talk(s, s.one, "红灯")[1].split("## 你怎么说话\n")[1]
    assert told.startswith("对方刚说了你们的暗号") and "不要问" in told.split("\n")[0] and "旧书店" not in told
    # Unused response rules should never be forwarded, even in an ordinary private chat.
    ordinary = talk(s, s.one, "在干嘛")[1]
    assert "你们之间的暗号" not in ordinary and "陪着就好" not in ordinary and "旧书店" not in ordinary
    assert "旧书店" not in talk(s, s.one, "我外婆今天去世了")[1]
    # A sign counts at a hard moment as well: that may be what it is for.
    assert "陪着就好" in talk(s, s.one, "红灯，我外婆今天去世了")[1]
    for hidden in (talk(s, s.one, "红灯", audience="group")[1],
                   s.manner.hint(s.one, "红灯", audience="dm", to_owner=False, through="app:astrbot"),
                   s.manner.hint(s.one, "红灯", audience="group", to_owner=True, through="app:astrbot")):
        assert "陪着就好" not in hidden and "旧书店" not in hidden
    assert "陪着就好" in s.manner.hint(s.one, "红灯", audience="dm", to_owner=True, through="app:astrbot")


@pytest.mark.parametrize("bad", [{"you": "", "ta": "x"}, {"you": "两\n行", "ta": "x"}, {"you": "x", "ta": "密码是 hunter2"}, {"you": "长" * 41, "ta": "x"}])
def test_signs_are_short_and_hold_no_secrets(bad):
    with pytest.raises(ValueError):
        Manner(signs=[bad])


def test_too_many_words_are_refused(s):
    with pytest.raises((PolicyViolation, ValueError)):
        habits(s, "deepseek-chat", avoid=[f"词{i}" for i in range(61)])
