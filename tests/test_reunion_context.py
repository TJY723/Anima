"""A speaker's habits belong to the speaker. A reunion should not invent a shared past."""

import pytest

from anima.core.services.relationships import StylePreview
from test_response_direction import a as a
from test_response_direction import compiled, say


def test_discourse_marker_is_evidence_for_the_owner_but_not_a_phrase_for_the_model(a):
    sid = a.characters.create("晴沙")
    for msg in ["说近况时请先听我讲，对不对？", "谈心先听我说完，对不对？", "让我说完，对不对？"]:
        say(a, sid, msg)
    assert "对不对" in a.relationships.get(a.owner_id, sid)["automatic"]["impression"]
    question = "我今天碰上一件说不清的小事。"
    for text in [a.relationships.hint(a.owner_id, sid, question), compiled(a, sid, question)]:
        assert "对不对" not in text
        assert "句尾" in text and "自己的话" in text and "听" in text
    preview = a.relationships.preview(a.owner_id, sid, StylePreview(query=question, voice={}))
    assert "对不对" not in preview["impression"]


@pytest.mark.parametrize(("phrase", "position"), [("我寻思", "开头"), ("然后呢", "停顿")])
def test_pause_and_opening_are_interpreted_but_not_quoted(a, phrase, position):
    sid = a.characters.create("灯塔")
    for i in range(3):
        say(a, sid, f"第{i}天，{phrase}，下雪了。" if position == "停顿" else f"{phrase}，试试第{i}种办法。")
    view = a.relationships.get(a.owner_id, sid)
    assert phrase in view["automatic"]["impression"]
    hint = a.relationships.hint(a.owner_id, sid, "昨天的事你觉得呢？")
    assert phrase not in hint and position in hint


@pytest.mark.parametrize(
    ("story", "anchor"),
    [
        (["你说好来陪我，结果我在蓝灰车站等你一晚上。"], "等候"),
        (["你又不听我说话。"], "不满"),
        (["你根本不在乎我。", "我想跟你和好。"], "和好"),
        (["你不尊重我。", "我们已经和好了。"], "和解"),
    ],
)
def test_an_explicit_question_gets_a_bounded_fact_instead_of_a_generic_mood(a, story, anchor):
    sid = a.characters.create("晴天")
    for msg in story:
        say(a, sid, msg)
    question = "上次的事，还记得吗？"
    hint = a.relationships.hint(a.owner_id, sid, question)
    assert "只记得" in hint and anchor in hint
    assert "蓝灰车站" not in hint and "不编" in hint
    assert "硬拉回去" not in hint
    sample = a.relationships.preview(a.owner_id, sid, StylePreview(query=question, voice={}))
    assert sample["example"] and "刚才" not in sample["example"]


@pytest.mark.parametrize("last", ["我这次失约了。", "我希望我们可以和好。", "我现在好多了。", "我刚失去了最亲的伙伴。"])
def test_a_reunion_does_not_imply_a_private_life_or_a_claim_about_the_present(a, last):
    sid = a.characters.create("岸")
    say(a, sid, last)
    hint = a.relationships.hint(a.owner_id, sid, "好久不见。")
    assert "离线生活" in hint and "当下" in hint and "索取" in hint


@pytest.mark.parametrize("message", ["明天一起写稿子。", "你根本没听懂我。"])
def test_repeated_greeting_does_not_demand_repeated_repair_or_progress(a, message):
    sid = a.characters.create("岸")
    say(a, sid, message)
    first = a.relationships.hint(a.owner_id, sid, "我回来了")
    assert first
    say(a, sid, "我回来了")
    assert "重复" in a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "重复" not in a.relationships.hint(a.owner_id, sid, "还记得上次的事吗？")
