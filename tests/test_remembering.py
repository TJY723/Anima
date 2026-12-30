"""What TA does not remember is said to be forgotten. All names, facts and conversations here are made up."""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from pydantic import ValidationError

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.gateway import Stopped
from anima.core.services.live import Live
from anima.core.services.manner import Manner, MannerIn
from anima.core.services.remembering import FAINT, GUESS, ROOM, aside, asks, invents, looked_up, told
from anima.mcp_server import McpDispatcher
from test_astrbot_links import auth, create_link, request
from test_live import sse

ASKED = {
    "你还记得我们上次去哪里玩吗？": "none", "还记得我的猫叫什么吗": "none", "你记不记得我跟你说过的那个面试？": "none", "我有没有跟你提过我姐姐": "none",
    "我上次说我要去哪来着？": "none", "昨天我们聊了什么？": "none", "我生日是哪天？": "none", "我最喜欢的颜色是什么": "none", "我对什么过敏？": "none",
    "我们第一次见面是在哪儿？": "none", "我记得你说过喜欢海，对吗？": "none", "你上次答应我什么了": "none", "早呀，今天好冷。你还记得我说想学滑雪吗？": "none",
    "那台旧相机是谁留下的？还记得吗": "none", "你忘了吗": "vague", "那件事你还有印象吗": "vague", "你还记得上次那件事吗": "vague", "你还记得我吗？": "known", "你是不是忘了我？": "known",
}
ORDINARY = [
    "我还记得那天的海", "记得早点睡，好吗？", "你要记得吃饭哦", "别忘了明天的会，知道吗", "我都说过多少次了！", "你听说过黑洞吗", "我的代码错在哪里", "我该喜欢什么样的人",
    "今天吃什么", "昨天你怎么没理我？", "之前那段代码哪里报错了", "我忘了带伞，怎么办？", "你叫什么名字", "我怕黑，怎么办", "上次的饭真好吃", "你喜欢什么", "你还记得静夜思吗？",
    "推荐几部电影吧，我之前看过什么都行", "", "```\n还记得吗？\n```",
]


@pytest.mark.parametrize("line", ASKED)
def test_a_question_about_the_past_is_noticed(line):
    assert asks(line).level() == ASKED[line]


@pytest.mark.parametrize("line", ORDINARY)
def test_everything_else_stays_an_ordinary_message(line):
    assert asks(line) is None


def test_what_counts_as_an_answer():
    cat = asks("还记得我的猫叫什么吗")
    assert cat.touches("用户养了一只猫，叫年糕") and not cat.touches("用户在学大提琴")
    assert asks("还记得我们去青岛吃海鲜吗").touches("在青岛吃过一次海鲜")
    assert asks("你忘了吗").touches("随便什么") is False
    # An application may use any words for what it looks up.
    assert looked_up("猫的名字").units and looked_up("？") is None


def test_dates_nobody_wrote_down_are_noticed():
    known = "用户 11 月 17 日去看展，早上九点半出门"
    assert not invents("clear", "是十一月十七号，九点半出的门。", known)
    assert invents("clear", "是十二月三日。", known) and invents("faint", "凌晨三点吧", known)
    assert not invents("clear", "一点也不远，去过一次。", known) and not invents(None, "十二月三日", known)
    for honest in ("想不起来了，讲给我听？", "是哪件事？", "我没有印象", "你没跟我说过", "忘了"):
        assert not invents("none", honest)
    assert invents("none", "当然记得，怎么会忘。") and invents("vague", "记得，你站了很久。")


@pytest.fixture()
def s(tmp_path):
    calls, answers = [], []

    def answer(req):
        calls.append(json.loads(req.content)["messages"])
        text = answers.pop(0) if answers else "想不起来了，讲给我听？"
        if text is None:
            return httpx.Response(503, json={})
        return sse(text) if b'"stream"' in req.content else httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(answer)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"}, share_global=True)
        a.ns = a.characters.get(a.soul)["character_namespace_id"]
        a.gateway.set_role("chat", a.gateway.create_provider("服务", "openai_compatible", "https://mock.invalid/v1", api_key="sk-test")["id"], "words")
        a.calls, a.answers = calls, answers
        a.keep = lambda text, **more: a.memories.add(a.owner_id, a.ns, text, **more)
        yield a


def test_nothing_found_is_said_plainly_and_last(s):
    s.keep("用户不吃香菜。")
    turn = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？")
    system, said = s.calls[0][0]["content"], s.calls[0][-1]["content"]
    assert turn["asked"] == "none" and system.endswith(told("none")) and said == "还记得我的猫叫什么吗？" + aside("none")
    assert turn["said"] == "还记得我的猫叫什么吗？" and len(s.calls) == 1
    # An ordinary message is sent exactly as it was written.
    s.simulate_soul_turn(s.soul, "今天有点累")
    assert s.calls[-1][-1]["content"] == "今天有点累" and "以前的事" not in s.calls[-1][0]["content"]


def test_a_memory_in_other_words_is_found_by_a_wider_look(s):
    s.keep("用户喜欢先看例子。", cues="*", pinned=True)
    s.keep("用户在学大提琴，每周三晚上上课。")
    turn = s.simulate_soul_turn(s.soul, "你还记得我学什么乐器吗？")
    assert turn["asked"] == "clear" and "大提琴" in s.calls[0][0]["content"] and s.calls[0][0]["content"].endswith(told("clear"))
    assert "大提琴" in turn["memories"][0]["content"] and len(turn["memories"]) == 2
    # Nothing shares a word with this one. What might answer it stands there, and it is still called not found.
    turn = s.simulate_soul_turn(s.soul, "我最怕什么？")
    assert turn["asked"] == "none" and "大提琴" in s.calls[-1][0]["content"]


def test_faded_memories_and_guesses_are_told_apart(s):
    s.keep("用户养过一只猫，叫年糕。", activation=0.05)
    turn = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？")
    assert turn["asked"] == "faint" and FAINT in s.calls[-1][0]["content"]
    s.keep("用户大概喜欢爬山。", epistemic="ai_inferred")
    turn = s.simulate_soul_turn(s.soul, "你还记得我喜欢爬山吗？")
    assert turn["asked"] == "faint" and GUESS in s.calls[-1][0]["content"]
    s.keep("用户在青岛看过海。", occurred_at="2020-05-02")
    s.simulate_soul_turn(s.soul, "你还记得我去青岛那次吗？")
    assert "（2020 年 5 月 2 日的事）" in s.calls[-1][0]["content"]


def test_what_was_just_said_in_the_chat_is_remembered(s):
    s.answers.append("叫年糕。")
    before = [{"role": "user", "content": "我今天接了只猫，叫年糕"}, {"role": "assistant", "content": "听着就软。"}]
    turn = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", history=before)
    assert turn["asked"] == "clear" and turn["reply"] == "叫年糕。" and len(s.calls) == 1


def test_an_invented_memory_is_checked_once_and_never_shown(s):
    s.answers += ["当然记得，那天海风很大。", "想不起来了，你讲给我听。"]
    seen = []
    turn = s.simulate_soul_turn(s.soul, "还记得我们上次去哪里吃饭吗？", commit_turn=True, live=Live(seen.append))
    assert turn["reply"] == "想不起来了，你讲给我听。" and "海风" not in "".join(seen) and len(s.calls) == 2
    assert turn["evidence_check"]["review"] == "completed"
    assert "当然记得，那天海风很大。" in s.calls[1][-1]["content"]
    page = s.talk.page(s.soul, "dm")["lines"]
    assert [line["content"] for line in page] == ["还记得我们上次去哪里吃饭吗？", "想不起来了，你讲给我听。"]
    # A date nobody wrote down is named, so that it is not simply said again.
    s.keep("用户去看过海边的摄影展。")
    s.answers += ["是十一月十七日。", "哪一天记不清了。"]
    assert s.simulate_soul_turn(s.soul, "你还记得我哪天去看的摄影展吗？")["reply"] == "哪一天记不清了。"
    assert "「十一月十七日」，但记忆里没有写" in s.calls[-1][-1]["content"]
    # Even a failed final attempt cannot release either invented story.
    s.answers += ["记得，是火锅。", "记得，是面。"]
    before = len(s.calls)
    again = s.simulate_soul_turn(s.soul, "还记得我们上次去哪里吃饭吗？")
    assert len(s.calls) == before + 2 and again["evidence_check"]["result"] == "fallback"
    assert "火锅" not in again["reply"] and "面" not in again["reply"]
    s.answers += ["记得，是火锅。", None]
    failed = s.simulate_soul_turn(s.soul, "还记得我们上次去哪里吃饭吗？")
    assert len(s.calls) == before + 4 and "火锅" not in failed["reply"]
    assert failed["evidence_check"]["result"] == "fallback"
    assert failed["evidence_check"]["review"] == "failed"


def test_being_known_needs_no_invented_scene(s):
    s.simulate_soul_turn(s.soul, "你还记得我吗？")
    assert s.calls.pop()[-1]["content"] == "你还记得我吗？" + aside("known", bare=True)
    s.keep("用户怕黑，夜里走路喜欢有人说话。")
    s.answers += ["记得。你昨晚说怕黑，我开了灯。", "当然认得。你怕黑，走夜路要有人说话。"]
    turn = s.simulate_soul_turn(s.soul, "你还记得我吗？")
    assert turn["asked"] == "known" and turn["reply"].startswith("当然认得") and len(s.calls) == 2
    assert s.calls[0][-1]["content"] == "你还记得我吗？" + aside("known") and "「昨晚」" in s.calls[1][-1]["content"]
    # Time references must have a source even when a different fact was confirmed.
    s.answers.append("记得，你怕黑。")
    s.simulate_soul_turn(s.soul, "你还记得我吗？")
    assert len(s.calls) == 3
    assert "怕黑" in turn["memories"][0]["content"]
    assert not invents("known", "昨晚聊到的", "昨晚聊到薄荷") and invents("clear", "昨晚聊到的")


def test_the_owner_can_disable_extra_calls_but_not_leak_unverified_details(s):
    s.manner.save(s.soul, MannerIn(manner=Manner(mend="off"), revision=0))
    s.answers.append("当然记得。")
    turn = s.simulate_soul_turn(s.soul, "还记得我们上次去哪里吃饭吗？")
    assert turn["reply"] != "当然记得。" and len(s.calls) == 1
    assert turn["evidence_check"]["result"] == "fallback"
    # A scene is made up by both of them, so nothing in it is a lost memory.
    turn = s.simulate_soul_turn(s.soul, "还记得我们上次去哪里吃饭吗？", scene="下着雨的旧车站")
    assert turn["asked"] is None and "以前的事" not in s.calls[-1][0]["content"]


def test_yesterday_is_read_again(s):
    now = datetime.now(timezone.utc)
    for days, text in ((1, "把薄荷分了三盆"), (3, "去看了牙医")):
        s.log_realtime_events(platform="playground", character_id=s.soul, external_session_id=f"d{days}", audience="dm", events=[
            EventIn("user", text, (now - timedelta(days=days)).isoformat(timespec="milliseconds"), sender_principal_id=s.owner_id)])
    turn = s.simulate_soul_turn(s.soul, "昨天我们聊了什么？")
    system = s.calls[0][0]["content"]
    assert turn["asked"] == "clear" and "薄荷" in system and "牙医" not in system
    assert s.simulate_soul_turn(s.soul, "前天我们聊了什么？")["asked"] == "none"
    # Another companion was not there.
    other = s.characters.create("远山")
    assert s.simulate_soul_turn(other, "昨天我们聊了什么？")["asked"] == "none" and "薄荷" not in s.calls[-1][0]["content"]


def test_the_owner_writes_how_forgetting_sounds(s):
    manner = Manner(forgot="皱一下眉，说这一页好像被水打湿了")
    assert any("被水打湿" in line for line in manner.lines("还记得我的猫吗"))
    assert not any("被水打湿" in line for line in manner.lines("今天有点累"))
    for bad in ("两行\n文字", "长" * 81):
        with pytest.raises(ValidationError):
            Manner(forgot=bad)


def test_a_group_never_learns_that_something_private_exists(s):
    s.keep("用户养了一只猫，叫年糕。")
    turn = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", audience="group")
    system = s.calls[0][0]["content"]
    assert turn["asked"] == "none" and "年糕" not in system and system.endswith(told("none", "group")) and "私" not in told("none", "group")


def test_qq_and_other_apps_are_told_the_same(s):
    with owner_client(s, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        me = s.people.link(s.owner_id, "qq", "001234")["id"]
        token = create_link(c, s.soul, [me]).json()["token"]

        def heard(message):
            return c.post("/api/v1/astrbot/recall", json=request(token, message=message), headers=auth(token)).raise_for_status().json()["context"]

        for i in range(40):
            s.keep(f"用户的猫第 {i} 次打翻水杯。" + "水" * 200)
        faded = s.keep("用户养过一只兔子，叫云朵。", activation=0.05)
        full = heard("还记得我的猫吗？")
        assert full.endswith(told("clear")) and len(full) <= 3000 and full.count("· ") > 1
        assert heard("还记得我的狗叫什么吗？").endswith(told("none")) and "猫" not in heard("还记得我的狗叫什么吗？")
        rabbit = heard("还记得我的兔子叫什么吗？")
        assert "云朵" in rabbit and FAINT in rabbit and rabbit.endswith(told("faint"))
        assert "以前的事" not in heard("今天有点累")
        s.memories.delete(s.owner_id, faded)
        assert heard("还记得我的兔子叫什么吗？").endswith(told("none"))
    who = {"principal_id": s.soul, "name": "潮汐", "platform": "test"}
    mcp = McpDispatcher(s)
    found = mcp._call_tool(who, "recall_memory", {"query": "猫"})
    missing = mcp._call_tool(who, "recall_memory", {"query": "滑雪"})
    assert found["found"] == "clear" and missing["found"] == "none" and "不要编" in missing["advice"]
    assert ROOM >= len(told("none")) and "滑雪" not in missing["advice"]


@pytest.mark.parametrize("answer", ["", None, "不太确定，但你穿白衬衫，坐在窗边。"])
def test_unverified_tail_never_reaches_the_stream_or_the_saved_reply(s, answer):
    s.answers += ["记不清了，但你那天穿着白衬衫坐在窗边。", answer]
    seen = []
    result = s.simulate_soul_turn(s.soul, "你还记得我那天穿了什么吗？", live=Live(seen.append), commit_turn=True)
    assert not seen and len(s.calls) == 2
    checked = "completed" if answer else "failed"
    assert result["evidence_check"] == {"level": "none", "result": "fallback", "checked_final": True, "review": checked}
    assert "白衬衫" not in result["reply"] and "窗边" not in result["reply"]
    assert s.talk.page(s.soul, "dm")["lines"][-1]["content"] == result["reply"]
    assert sorted(r["purpose"] for r in s.gateway.list_egress()) == ["soul_evidence", "soul_playground"]


def test_local_only_and_after_style_rewriting_check_the_last_words(s):
    s.manner.save(s.soul, MannerIn(manner=Manner(mend="off"), revision=0))
    s.answers.append("想不起来了。不过那天你去了南京。")
    shown = []
    result = s.simulate_soul_turn(s.soul, "还记得我们上次去哪了吗？", live=Live(shown.append))
    assert "南京" not in result["reply"] and not shown and len(s.calls) == 1
    assert result["evidence_check"]["review"] == "local_only"
    s.manner.save(s.soul, MannerIn(manner=Manner(mend="model", avoid=["嗯"]), revision=1))
    s.keep("我们见过一面。", cues="见面")
    s.answers += ["嗯，我们见过一面，在哪里我想不起来了。", "我们在青岛的咖啡馆见过一面。"]
    result = s.simulate_soul_turn(s.soul, "你还记得我们在哪儿见面吗？", live=Live(shown.append), commit_turn=True)
    assert len(s.calls) == 3 and not shown
    assert sorted(r["purpose"] for r in s.gateway.list_egress()) == ["soul_playground", "soul_playground", "soul_rewrite"]
    assert "见过一面" in result["reply"] and "青岛" not in result["reply"] and "咖啡馆" not in result["reply"]
    assert result["evidence_check"]["result"] == "partial"
    assert s.talk.page(s.soul, "dm")["lines"][-1]["content"] == result["reply"]


def test_stop_during_fact_review_never_releases_either_draft(s, monkeypatch):
    live = Live(lambda _: pytest.fail("Unchecked draft reached stream"))
    original = s.gateway.chat

    def stop(*args, **kwargs):
        if kwargs["purpose"] == "soul_evidence":
            live.stop()
        return original(*args, **kwargs)

    monkeypatch.setattr(s.gateway, "chat", stop)
    s.answers += ["你在青岛的咖啡馆。", "我记不清了，但你去过厦门。"]
    with pytest.raises(Stopped):
        s.simulate_soul_turn(s.soul, "还记得我们上次在哪儿吗？", live=live, commit_turn=True)
    assert len(s.calls) == 2 and s.talk.page(s.soul, "dm")["lines"] == []


def test_retracted_source_cannot_reach_a_later_style_request(s, monkeypatch):
    s.manner.save(s.soul, MannerIn(manner=Manner(mend="model", avoid=["嗯"]), revision=0))
    mid = s.keep("用户的猫叫年糕。")
    s.answers += ["嗯，叫年糕。", "叫年糕。"]
    original = s.gateway.chat

    def retract(*args, **kwargs):
        result = original(*args, **kwargs)
        if kwargs["purpose"] == "soul_playground":
            s.memories.update(s.owner_id, mid, {"content": "用户的猫叫豆包。"}, revision=1)
        return result

    monkeypatch.setattr(s.gateway, "chat", retract)
    result = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", commit_turn=True)
    assert len(s.calls) == 1 and "年糕" not in result["reply"] and "豆包" not in result["reply"]
    assert result["evidence_check"]["review"] == "not_run"


def test_question_style_examples_and_old_model_guesses_are_not_evidence(s):
    s.keep("我们见过一面。", cues="见面")
    s.manner.save(s.soul, MannerIn(revision=0, manner=Manner(examples=[{"you": "天气呢", "ta": "在青岛的咖啡馆。"}])))
    s.answers += ["是的，在青岛的咖啡馆。", "记不清了，但应该是在青岛的咖啡馆。"]
    history = [{"role": "user", "content": "在青岛吗？"}, {"role": "assistant", "content": "在青岛的咖啡馆。"}]
    turn = s.simulate_soul_turn(s.soul, "还记得我们是在青岛的咖啡馆见面的吗？", history=history)
    assert "青岛" not in turn["reply"] and "见过一面" in turn["reply"]
    assert len(s.calls) == 2 and turn["evidence_check"]["result"] == "partial"


@pytest.mark.parametrize(("fact", "claim"), [
    ("用户没有去过青岛。", "你去过青岛。"),
    ("用户见过一面。", "你那天买了两束花。"),
    ("小雨的同学叫林海。", "你叫林海。"),
    ("用户的猫叫年糕。", "叫豆包。"),
    ("用户喜欢拍照。", "你拍过七次照片。"),
    ("用户改到周五去看展。", "你周三去看展。"),
    ("用户见过一面。", "你说过「明天去看海」。"),
    ("你没有穿白衬衫。", "你穿了白衬衫。"),
])
def test_check_subject_polarity_amount_and_actions(fact, claim):
    assert invents("clear", claim, fact)


def test_new_suggestions_and_uncertainty_are_not_invented_events():
    assert not invents("clear", "我们见过一面。下次可以去青岛看看。", "我们见过一面。")
    assert not invents("faint", "我印象有点模糊，好像是年糕？", "猫叫年糕。")
    assert invents("faint", "当然，你的猫叫年糕。", "猫叫年糕。")
    assert not invents("clear", "你没去过青岛。", "用户没有去过青岛。")
    assert not invents("clear", "是周五。", "现在改到周五。")


def test_even_an_honest_answer_is_checked_again_if_its_only_source_changes(s, monkeypatch):
    mid = s.keep("用户的猫叫年糕。")
    send = s.gateway.chat

    def change(*args, **kwargs):
        answer = send(*args, **kwargs)
        s.memories.update(s.owner_id, mid, {"content": "用户的猫叫奶糖。"}, revision=1)
        return answer

    monkeypatch.setattr(s.gateway, "chat", change)
    s.answers.append("叫年糕。")
    seen = []
    turn = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", commit_turn=True, live=Live(seen.append))
    assert "年糕" not in turn["reply"] and not seen and len(s.calls) == 1
    assert turn["evidence_check"]["result"] == "fallback" and turn["receipt"]["memories"][0]["corrected"]


def test_disable_review_and_real_stream_output_has_only_the_checked_frame(s):
    s.answers.append("我不太确定，你那天下午六点去了南京。")
    with owner_client(s, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        url = f"/api/souls/{s.soul}/simulate/stream"
        r = c.post(url, json={"turn": "safe-test", "message": "记得我上次去哪儿了吗？", "commit_turn": True,
                              "use_llm": True, "review_memory": False}).raise_for_status()
        frames = [json.loads(line) for line in r.text.splitlines()]
    assert len(frames) == len(s.calls) == 1 and "南京" not in r.text
    assert frames[0]["done"]["evidence_check"]["result"] == "fallback"


@pytest.mark.parametrize("line", [
    "想不起来了。给我个提示吧？",
    "这事我记不太清了，再和我说说吧。",
    "具体我也记不清了，你愿意再跟我讲讲吗？",
    "抱歉，一时想不起来，能提醒我一下吗？",
    "印象已经很模糊了，能再说一遍吗？",
])
def test_short_admissions_can_keep_the_companions_own_wording(line):
    assert not invents("none", line)
    assert invents("none", line + "那天你戴了一顶蓝色的帽子。")


@pytest.mark.parametrize(("fact", "claim"), [
    ("朋友小雨去过青岛。", "你去过青岛。"),
    ("用户的朋友小雨去了青岛。", "你去了青岛。"),
    ("用户周五去看了摄影展。", "我周五去看了摄影展。"),
    ("用户的同学有一只叫云朵的兔子。", "你有一只叫云朵的兔子。"),
    ("用户12月3日去看海。\n用户去看过摄影展。", "你12月3日去看过摄影展。"),
    ("用户去过青岛。", "下次可以再去你上次住过的青岛海景酒店。"),
    ("我们见过一面。", "我们见过一面。建议再去那家我们上次见面的咖啡馆。"),
])
def test_facts_cannot_change_speaker_join_an_unrelated_date_or_hide_in_a_suggestion(fact, claim):
    assert invents("clear", claim, fact)


def test_day_question_uses_only_the_actual_owners_lines_and_rechecks_them(s, monkeypatch):
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="milliseconds")
    s.log_realtime_events(platform="playground", character_id=s.soul, external_session_id="past", audience="dm",
                          events=[EventIn("user", "把薄荷分了三盆", yesterday, sender_principal_id=s.owner_id)])
    mid = s.db.query_one("SELECT id FROM raw_events WHERE content='把薄荷分了三盆'")[0]
    s.answers.append("把薄荷分了三盆。")
    turn = s.simulate_soul_turn(s.soul, "昨天我们聊了什么？", review_memory=False)
    assert "薄荷" in turn["reply"]
    assert mid in next(section for section in turn["compiled_context"]["sections"] if section["id"] == "that_day")["refs"]
    original = s.gateway.chat

    def withdraw(*args, **kwargs):
        reply = original(*args, **kwargs)
        with s.db.tx() as c:
            s.events.drop(c, "id=?", (mid,))
        return reply

    monkeypatch.setattr(s.gateway, "chat", withdraw)
    s.answers.append("把薄荷分了三盆。")
    turn = s.simulate_soul_turn(s.soul, "昨天我们聊了什么？", review_memory=False)
    assert "薄荷" not in turn["reply"] and turn["evidence_check"]["result"] == "fallback"


def test_a_role_without_a_confirmed_speaker_cannot_supply_a_personal_fact(s):
    yesterday = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="milliseconds")
    speaker = s.people.save("路人")["id"]
    s.log_realtime_events(platform="playground", character_id=s.soul, external_session_id="past", audience="dm",
                          events=[EventIn("user", "把薄荷分了三盆", yesterday, sender_principal_id=speaker)])
    s.answers.append("把薄荷分了三盆。")
    turn = s.simulate_soul_turn(s.soul, "昨天我们聊了什么？", review_memory=False)
    assert "薄荷" not in turn["reply"]


@pytest.mark.parametrize("second", [None, "", "它叫年糕，是你在青岛捡到的。"])
def test_remember_the_name_without_inventing_the_story_or_asking_for_it_again(s, second):
    s.keep("用户的猫叫年糕。", cues="猫")
    s.answers += ["叫年糕。那天你在南京遇到它。", second]
    seen = []
    result = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", live=Live(seen.append), commit_turn=True)
    assert len(s.calls) == 2 and not seen
    assert result["evidence_check"]["result"] == "partial"
    assert "年糕" in result["reply"] and "南京" not in result["reply"] and "青岛" not in result["reply"]
    assert "？" not in result["reply"] and result["reply"] == s.talk.page(s.soul, "dm")["lines"][-1]["content"]


def test_one_supported_preference_survives_an_invented_detail(s):
    s.keep("用户喜欢先看例子。", cues="例子")
    s.answers.append("你喜欢先看例子，去年你在北京学过编程。")
    result = s.simulate_soul_turn(s.soul, "你记得我喜欢先看例子吗？", review_memory=False)
    assert "喜欢先看例子" in result["reply"] and "北京" not in result["reply"]
    assert result["evidence_check"]["result"] == "partial" and len(s.calls) == 1


def test_another_persons_pet_name_is_not_the_owners_and_two_names_are_ambiguous(s):
    s.keep("朋友小雨的猫叫桃子。", cues="猫")
    s.answers.append("叫桃子。")
    wrong = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", review_memory=False)
    assert "桃子" not in wrong["reply"]
    s.keep("用户的猫叫奶糖。", cues="猫")
    s.keep("用户的猫叫年糕。", cues="猫")
    s.answers.append("肯定叫奶糖。")
    both = s.simulate_soul_turn(s.soul, "还记得我的猫叫什么吗？", review_memory=False)
    assert all(name not in both["reply"] for name in ("桃子", "奶糖", "年糕"))
    assert "哪" in both["reply"] and both["evidence_check"]["result"] == "clarify"


@pytest.mark.parametrize("plan", ["用户计划去青岛", "用户明天要去青岛", "朋友小雨去过青岛。"])
def test_an_intention_or_a_friends_experience_is_not_a_trip_the_owner_took(plan):
    assert invents("clear", "你去过青岛。", plan)


@pytest.mark.parametrize("loss", ["none", "before", "during", "other_soul", "group"])
def test_saved_browser_history_is_bound_to_its_own_live_source(s, monkeypatch, loss):
    """A stale second window cannot use a withdrawn line or the last open companion's conversation."""
    text = "我家的猫叫年糕"
    question = "还记得我的猫叫什么吗？"
    s.answers += ["听着就软。", "叫年糕。"]
    first = s.simulate_soul_turn(s.soul, text, commit_turn=True)
    history = [{"role": "user", "content": text}, {"role": "assistant", "content": first["reply"]}]
    source = first["saved"]["mine"]
    target = s.soul
    if loss == "other_soul":
        target = s.characters.create("贝壳", persona={"personality": "安静"}, share_global=False)
    if loss == "before":
        s.talk.withdraw(s.soul, [source])
    if loss == "during":
        original = s.gateway.chat

        def remove(*args, **kwargs):
            answer = original(*args, **kwargs)
            s.talk.withdraw(s.soul, [source])
            return answer

        monkeypatch.setattr(s.gateway, "chat", remove)
    result = s.simulate_soul_turn(target, question, commit_turn=True, history=history, review_memory=False,
                                  audience="group" if loss == "group" else "dm")
    sent = str(s.calls[-1])
    if loss == "none":
        assert text in sent and result["reply"] == "叫年糕。" and result["asked"] == "clear"
    else:
        if loss != "during":
            assert text not in sent and "听着就软" not in sent
        assert "年糕" not in result["reply"] and result["evidence_check"]["checked_final"]
        assert s.talk.answered(target, result["turn"]) == result["reply"]
