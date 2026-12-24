"""How a companion talks: told to the model where it belongs, kept private where it must be, and really checked."""

import json
import sqlite3

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.manner import TICS, Manner, MannerIn, NoteIn, from_card, grave, starter
from anima.core.services.relationships import Correction


@pytest.fixture()
def s(tmp_path):
    calls, say = [], ["好呀。"]

    def request(req):
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "deepseek-chat"}]})
        body = json.loads(req.content)
        calls.append(body)
        text = say.pop(0) if len(say) > 1 else say[0]
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"})
        provider = a.gateway.create_provider("测试", "openai_compatible", "https://mock.invalid/v1")
        a.gateway.set_role("chat", provider["id"], "deepseek-chat")
        a.calls, a.say = calls, say
        yield a


def put(a, revision=0, address=None, **manner):
    return a.manner.save(a.soul, MannerIn(revision=revision, manner=Manner(**manner), address=address))


def talk(a, message="今天有点累", **other):
    turn = a.simulate_soul_turn(a.soul, message, use_llm=True, commit_turn=True, **other)
    return turn, a.calls[-1]["messages"][0]["content"]


FULL = dict(length="short", self_name="小潮", emoji="none", marks=["no_period"], phrases=["慢慢来"], avoid=["总的来说"],
            in_group="话少一点", prompt="我们常聊海边的旧书馆", examples=[{"you": "我回来了", "ta": "灯给你留着呢"}])


def test_everything_reaches_the_model_and_only_private_chats_get_private_parts(s):
    put(s, address="船长", **FULL)
    _, told = talk(s)
    how = told.split("## 你怎么说话\n")[1]
    for text in ("一两句就够", "自称「小潮」", "「船长」", "「总的来说」", "「慢慢来」", "不用表情", "旧书馆", "灯给你留着呢",
                 TICS["service"].rule, TICS["comfort"].rule):
        assert text in how
    assert "在群里" not in how
    _, group = talk(s, audience="group")
    assert "在群里：话少一点" in group and "自称「小潮」" in group
    assert not any(t in group for t in ("船长", "旧书馆", "灯给你留着呢"))


def test_other_apps_get_it_only_after_it_was_saved_and_a_friend_never_gets_the_private_parts(s):
    before = s.recall.recall(s.soul, "你好")["compiled_context"]
    assert all(x["id"] != "manner" for x in before["sections"])
    put(s, **FULL)
    after = s.recall.recall(s.soul, "你好")["compiled_context"]
    assert "旧书馆" in next(x["text"] for x in after["sections"] if x["id"] == "manner")
    # It has room of its own, so memories keep theirs.
    assert after["budget_tokens"] > before["budget_tokens"] and after["estimated_tokens"] <= after["budget_tokens"]
    s.people.link(s.people.save("友人")["id"], "qq", "20002")
    text = s.recall.recall(s.soul, "你好", sender_platform="qq", sender_external_id="20002")["compiled_context"]["text"]
    assert "自称「小潮」" in text and "旧书馆" not in text and "灯给你留着呢" not in text


def test_favourite_phrases_take_turns_and_step_back_when_it_is_serious(s):
    s.say[0] = "慢慢来，不急"
    put(s, phrases=["慢慢来", "我猜你也这么想"], phrase_rate="some")
    assert "口头禅：" in talk(s, "今天去看海了")[1]
    assert "这次不用" in talk(s, "明天也去")[1]
    s.say[0] = "嗯"
    for n in range(3):
        talk(s, f"走了第 {n} 段路")
    told = talk(s, "到家了")[1]
    assert "口头禅：「我猜你也这么想」" in told
    assert "口头禅" not in talk(s, "我奶奶去世了")[1].split("## 你怎么说话")[1]


def test_easy_fixes_need_no_second_call_and_wording_is_left_alone(s):
    put(s, emoji="none", marks=["no_period"], mend="local")
    s.say[0] = "**先睡一觉**吧，明天再想🙂\n希望这对你有帮助！\n- 灯我来关。"
    turn, _ = talk(s)
    assert turn["reply"] == "先睡一觉吧，明天再想\n灯我来关" and turn["spoken"]["tidied"] and len(s.calls) == 1
    # A list that was asked for stays a list, and nothing is touched when things are serious.
    s.say[0] = "- 牛奶\n- 面包。"
    assert talk(s, "帮我列个清单")[0]["reply"].startswith("- 牛奶")
    s.say[0] = "我在。如果你有任何需要，马上告诉我。"
    assert talk(s, "我奶奶去世了")[0]["reply"] == s.say[0]
    s.say[0] = "希望这对你有帮助。"
    assert talk(s)[0]["reply"] == "希望这对你有帮助"


def test_a_second_call_is_made_only_when_allowed_and_only_kept_when_better(s):
    s.say[:] = ["这不是结束，而是开始，早点睡。", "以后还会有的，早点睡。"]
    put(s, mend="model")
    turn, _ = talk(s)
    assert turn["reply"] == "以后还会有的，早点睡。" and turn["spoken"] == {"tidied": False, "rewritten": True, "left": []}
    sent = json.dumps(s.calls[-1], ensure_ascii=False)
    assert "这不是结束" in sent and "潮汐" not in sent and "今天有点累" not in sent
    assert s.db.query_one("SELECT COUNT(*) AS n FROM egress_log WHERE purpose='soul_rewrite'")["n"] == 1
    s.say[:] = ["这不是结束，而是开始，早点睡。", "嗯"]
    turn, _ = talk(s)
    assert turn["reply"].startswith("这不是结束") and turn["spoken"]["left"] == [TICS["contrast"].label]
    put(s, revision=1, mend="local")
    s.say[:] = ["这不是结束，而是开始，早点睡。"]
    count = len(s.calls)
    talk(s)
    assert len(s.calls) == count + 1


def test_an_honest_answer_about_being_an_ai_is_never_counted_or_removed():
    m = Manner()
    line = "作为一个 AI，我没有身体，但我记得你说过的话。"
    assert "machine" in m.found(line, "今天吃什么") and "machine" not in m.found(line, "你是真人吗")
    assert m.tidy(line, "你是真人吗") == line == m.tidy(line, "今天吃什么")
    assert "如实回答" in TICS["machine"].rule


def test_each_tic_finds_its_own_example_and_ordinary_talk_is_clean():
    for key, tic in TICS.items():
        assert tic.found.search(tic.example), key
    for line in ("灯给你留着呢，慢点走。", "那家店周三不开门，换一天吧。", "我不太同意，你上次也这么说。", "行，九点叫你。"):
        assert Manner().found(line) == [], line
    # One question is only a question. Three in a row are a habit.
    assert Manner().found("吃了吗？") == [] and Manner().found("吃了吗？", "", ["几点？", "真的？"]) == ["question"]


def test_grief_is_noticed_and_a_figure_of_speech_is_not():
    assert all(map(grave, ("我奶奶去世了", "我家狗死了", "我失恋了", "今天好难过", "我不想活了", "别用口头禅")))
    assert not any(map(grave, ("笑死了", "累死了今天", "我回来了", "晚上吃什么")))


def test_words_for_one_model_follow_that_model_everywhere(s):
    assert starter("deepseek-chat") and not starter("unknown-model")
    [model] = s.manner.set_note(NoteIn(model="deepseek-chat", note="少写比喻"))
    assert model["note"] == "少写比喻" and model["speaks"]
    assert "少写比喻" in talk(s)[1]
    pen = s.life.pen
    pen.ask("规则", pen.author(s.soul), "材料", pen.target(), purpose="soul_day", as_json=False)
    assert "少写比喻" in s.calls[-1]["messages"][0]["content"]
    s.manner.set_note(NoteIn(model="deepseek-chat", note=""))
    assert "少写比喻" not in talk(s)[1]
    with pytest.raises(PolicyViolation):
        s.manner.set_note(NoteIn(model="deepseek-chat", note="密码是 1234"))


def test_phrases_from_the_older_dialog_move_here_once(s):
    voice = {"tone": "gentle", "initiative": "listen", "phrases": ["慢慢来"], "avoid": ["你说得太对了"]}
    s.relationships.edit(s.owner_id, s.soul, Correction(revision=0, voice=voice))
    shown = s.manner.read(s.soul)
    assert shown["revision"] == 0 and shown["manner"]["phrases"] == ["慢慢来"] and shown["manner"]["avoid"] == ["你说得太对了"]
    saved = put(s, phrases=["慢慢来", "行吧"], avoid=["你说得太对了"])
    assert saved["revision"] == 1 and saved["manner"]["phrases"] == ["慢慢来", "行吧"]
    now = s.relationships.get(s.owner_id, s.soul)["voice"]
    assert now == {"tone": "gentle", "initiative": "listen", "phrases": [], "avoid": []}
    with pytest.raises(Conflict):
        put(s, revision=0)


@pytest.mark.parametrize("bad", [
    {"phrases": ["行"], "avoid": ["行"]}, {"phrases": ["一" * 25]}, {"prompt": "api_key=abcdefabcdef"}, {"plain": ["unknown"]},
    {"examples": [{"you": "密码是多少", "ta": "1234"}]}, {"phrases": [str(n) for n in range(13)]}, {"length": "endless"}])
def test_settings_that_cannot_work_or_would_leak_are_refused(bad):
    with pytest.raises(ValueError):
        Manner(**bad)


def test_a_card_only_offers_its_words(s):
    card = {"mes_example": "<START>\n{{user}}: 你在看什么？\n{{char}}: 一本关于雪的书。\n很薄。\n{{user}}: 好看吗\n{{char}}: 还行",
            "system_prompt": "{{original}}你是{{char}}，陪着{{user}}。", "post_history_instructions": "别写动作"}
    s.characters.update_persona(s.soul, card)
    offered = s.manner.read(s.soul)["card"]
    assert offered == from_card(card, "潮汐") == {
        "examples": [{"you": "你在看什么？", "ta": "一本关于雪的书。\n很薄。"}, {"you": "好看吗", "ta": "还行"}],
        "prompt": "你是潮汐，陪着对方。\n别写动作"}
    assert "关于雪" not in talk(s)[1] and "别写动作" not in talk(s)[1]


def test_what_is_shown_is_what_is_sent_and_a_trial_leaves_nothing_behind(s):
    put(s, address="船长", **FULL)
    client = owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"})
    base = f"/api/souls/{s.soul}/manner"
    got = client.get(base)
    assert got.status_code == 200, got.text
    manner = got.json()["manner"]
    shown = client.post(base + "/text", json={"message": "今天有点累", "manner": manner}).json()
    assert "model" in shown, shown
    assert not s.calls and shown["model"] == "deepseek-chat" and shown["tokens"] > 100
    events = s.db.query_one("SELECT COUNT(*) AS n FROM raw_events")["n"]
    tried = client.post(base + "/try", json={"message": "今天有点累", "manner": manner | {"self_name": "阿汐"}, "address": "老板"}).json()
    assert tried["reply"] == "好呀" and s.db.query_one("SELECT COUNT(*) AS n FROM raw_events")["n"] == events
    told = s.calls[-1]["messages"][0]["content"]
    assert "自称「阿汐」" in told and "老板" in told and client.get(base).json()["address"] == "船长"
    how = lambda text: text.split("## 你怎么说话")[1]  # noqa: E731
    assert how(shown["text"]) == how(told).replace("阿汐", "小潮").replace("老板", "船长")
    assert client.put(base, json={"revision": 1, "manner": manner | {"extra": 1}}).status_code == 422
    assert client.put(base, json={"revision": 0, "manner": manner}).status_code == 409


def test_habits_are_counted_from_real_replies_without_a_model(s):
    s.say[0] = "先喝口水，我理解你的感受。"
    for n in range(4):
        talk(s, f"第 {n} 天")
    calls = len(s.calls)
    seen = s.manner.habits(s.soul)
    assert seen["replies"] == 4 and seen["tics"] == [{"key": "comfort", "count": 4}]
    assert {"text": "先喝口水", "count": 4} in seen["often"] and len(s.calls) == calls


def test_diaries_and_the_small_world_know_the_habits_but_not_the_private_parts(s):
    put(s, **FULL)
    author = s.life.pen.author(s.soul)
    assert "自称「小潮」" in author.intro and "总的来说" in author.intro and "旧书馆" not in author.intro
    card = s.world._people()[s.soul]["card"]
    assert "小潮" in card["说话习惯"] and "旧书馆" not in json.dumps(card, ensure_ascii=False)


def test_it_travels_in_a_private_package_only(s):
    put(s, **FULL)
    copy = s.archive.import_soul_bundle(s.archive.export_soul_bundle(s.soul, mode="private_full"))["soul_id"]
    assert s.manner.of(copy) == Manner(**FULL)
    shared = s.archive.import_soul_bundle(s.archive.export_soul_bundle(s.soul, mode="share_sanitized"))["soul_id"]
    assert s.manner.of(shared) == Manner()
    assert "旧书馆" not in json.dumps(s.archive.share_preview(s.soul), ensure_ascii=False)


def test_an_older_library_opens_unchanged(tmp_path):
    with Anima.open(tmp_path / "old", secret_store=MemorySecretStore()) as a:
        a.characters.create("岛屿")
        version = a.db.query_one("SELECT MAX(version) AS v FROM schema_migrations")["v"] if a.db.query_one(
            "SELECT 1 FROM sqlite_master WHERE name='schema_migrations'") else None
    with sqlite3.connect(tmp_path / "old" / "anima.db") as c:
        assert c.execute("SELECT COUNT(*) FROM soul_manner").fetchone()[0] == 0
    assert version is None or version >= 30
