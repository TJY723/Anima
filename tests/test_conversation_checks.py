"""Regression cases for private cues and the last answer that leaves the server."""

import json

import pytest

from anima.core.services.manner import Manner, MannerIn
from anima.core.services.remembering import invents
from test_remembering import s  # noqa: F401


@pytest.mark.parametrize(
    "message", ["今天在街上看到一只小狗", "小狗模式结束了", "他喊「小狗，过来」", "小狗是暗号吗？", "在干嘛"]
)
def test_a_mention_cannot_leak_the_response_rule(message):
    manner = Manner(signs=[{"you": "小狗", "ta": "回应示例"}])
    assert "回应示例" in "".join(manner.lines("小狗，过来"))
    assert "回应示例" not in "".join(manner.lines(message))


@pytest.mark.parametrize(
    ("level", "known", "text"),
    [
        ("none", "", "我记不清了，但你那天穿了白衬衫，坐在窗边"),
        ("clear", "我们见过一面", "我们在青岛的咖啡馆见过一面。"),
        ("faint", "可能见过一面", "当然，我们肯定见过三次。"),
    ],
)
def test_a_disclaimer_or_a_partial_match_is_not_evidence(level, known, text):
    assert invents(level, text, known)


@pytest.mark.parametrize(
    "message",
    [
        "小狗模式结束了",
        "他说「小狗，过来」",
        "“小狗模式结束了”是例句吗？",
        "我只是提到小狗",
        "别叫我小狗",
        "不要再当小狗了",
        "小狗，难道是让你进入模式吗？",
        "这条规则写着小狗",
        "小狗，今天不要这样说了",
        "他叫我小狗，过来",
        "小狗是我的暗号",
        "停止小狗模式",
        "小狗，过来只是个例子",
    ],
)
def test_direct_mode_rejects_observations_and_refusals(message):
    assert not any("示例应答" in line for line in sign_manner().lines(message))


def sign_manner(**fields):
    return Manner(signs=[{"you": "小狗", "ta": "示例应答", **fields}, {"you": "小猫", "ta": "另一条专属回应"}])


@pytest.mark.parametrize(
    "message", ["小狗，过来", "小狗", "小狗！", "现在进入小狗模式吧", "小狗，过来。「结束」只是个例子。"]
)
def test_direct_mode_hears_a_call_or_explicit_request(message):
    hint = "".join(sign_manner().lines(message))
    assert "示例应答" in hint and "另一条专属回应" not in hint


def test_matching_modes_and_exit_precedence():
    for mode in ("direct", "contains", "exact"):
        manner = sign_manner(match=mode)
        assert "示例应答" in str(manner.lines("小狗"))
        assert "示例应答" not in str(manner.lines("「小狗」"))
        assert "示例应答" not in str(manner.lines("小狗模式结束了"))
        assert "示例应答" not in str(manner.lines("不要开启小狗模式"))
        assert ("示例应答" in str(manner.lines("看到一只小狗"))) == (mode == "contains")
        assert ("示例应答" in str(manner.lines("小狗，过来"))) == (mode != "exact")


def test_state_only_in_real_thread_expires_and_does_not_reopen_on_replay(s):  # noqa: F811
    s.manner.save(s.soul, MannerIn(revision=0, manner=sign_manner(until_exit=True)))
    clock = [1.0]
    s.interaction.now = lambda: clock[0]

    def chat(message, **kw):
        s.simulate_soul_turn(s.soul, message, **{"commit_turn": True, **kw})
        return "示例应答" in s.calls[-1][0]["content"]

    assert chat("小狗，过来", turn="open-0001")
    assert chat("坐这里吧")
    assert not chat("然后呢", commit_turn=False)
    assert not chat("然后呢", audience="group")
    assert not chat("然后呢", commit_turn=False, scene="下雨的车站")
    assert "示例应答" not in s.manner.hint(s.soul, "再来", audience="dm", to_owner=True, through="app:astrbot")
    assert chat("接下来呢")
    assert not chat("小狗模式结束了")
    n = len(s.calls)
    s.simulate_soul_turn(s.soul, "小狗，过来", turn="open-0001", commit_turn=True)
    assert len(s.calls) == n and not chat("接下来呢")
    assert chat("小狗，过来")
    clock[0] += 900
    assert not chat("接下来呢")
    for interruption in ["小狗模式结束了", "帮我检查这段代码", "我外婆今天去世了", "先停一下", "小猫，来"]:
        assert chat("小狗，过来") and not chat(interruption) and not chat("然后呢")


def test_default_is_one_turn_and_legacy_storage_does_not_gain_unknown_fields(s):  # noqa: F811
    configured = s.manner.save(s.soul, MannerIn(revision=0, manner=sign_manner(match="exact", until_exit=True)))
    assert configured["manner"]["signs"][0]["match"] == "exact"
    assert configured["manner"]["signs"][0]["until_exit"]
    raw = s.db.query_one("SELECT manner_json FROM soul_manner WHERE soul_id=?", (s.soul,))[0]
    assert set(json.loads(raw)["signs"][0]) == {"you", "ta"}
    s.manner.save(s.soul, MannerIn(revision=1, manner=sign_manner()))
    assert s.manner.of(s.soul).signs[0].match == "exact"
    s.simulate_soul_turn(s.soul, "小狗", commit_turn=True)
    line = s.talk.page(s.soul, "dm")["lines"][0]
    s.talk.withdraw(s.soul, [line["id"]])
    s.simulate_soul_turn(s.soul, "继续", commit_turn=True)
    assert "示例应答" not in s.calls[-1][0]["content"]
    s.simulate_soul_turn(s.soul, "小猫", commit_turn=True)
    s.simulate_soul_turn(s.soul, "继续", commit_turn=True)
    assert "另一条专属回应" not in s.calls[-1][0]["content"]


@pytest.mark.parametrize(
    "phrase", ["小狗，先停一下。", "小狗，别闹了。", "小狗，正常说话", "小狗，今天先不玩了", "小狗，退出吧"]
)
def test_addressing_the_companion_to_stop_still_stops(phrase):
    for mode in ["direct", "contains"]:
        assert "示例应答" not in str(sign_manner(match=mode).lines(phrase))


def test_a_quote_can_be_discussed_without_ending_an_active_interaction(s):  # noqa: F811
    s.manner.save(s.soul, MannerIn(revision=0, manner=sign_manner(until_exit=True)))

    def says(words):
        s.simulate_soul_turn(s.soul, words, commit_turn=True)
        return "示例应答" in s.calls[-1][0]["content"]

    assert says("小狗，过来")
    assert not says("「小狗模式结束了」这句只是个例子。")
    assert says("继续说呀")
    assert not says("「小狗，过来」是个例子，先退出吧。")
    assert not says("继续说呀")


def test_an_earlier_slow_call_cannot_restart_a_mode_after_an_exit_or_stop(s):  # noqa: F811
    signs = sign_manner(until_exit=True).signs
    lines = s.simulate_soul_turn(s.soul, "今天挺开心。", commit_turn=True)["saved"]
    pair = (lines["mine"], lines["answer"])
    for stop in ("退出", "停止"):
        pending = s.interaction.plan(s.soul, signs, "小狗，过来", False)
        assert pending.sign
        if stop == "退出":
            leave = s.interaction.plan(s.soul, signs, "小狗模式结束了", False)
            s.interaction.commit(s.soul, leave, pair)
        else:
            s.interaction.reset(s.soul)
        s.interaction.commit(s.soul, pending, pair)
        assert s.interaction.plan(s.soul, signs, "接着呢", False).sign is None
