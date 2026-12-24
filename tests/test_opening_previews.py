"""Style previews may illustrate a turn, but they are not instructions to the model."""

import pytest

from anima.core.services.relationships import Correction
from test_response_direction import a as a
from test_response_direction import compiled, preview, say

STYLES = ("balanced", "gentle", "frank", "calm", "playful")


@pytest.mark.parametrize(
    ("story", "question", "intent", "anchors"),
    [
        ([], "我回来了。", "return", ()),
        ([], "不管怎样你就说我一定是对的。", "opinion", ()),
        ([], "我失去了最亲的伙伴。", "loss", ()),
        ([], "我考上了，可是要离开朋友了，我有点难过。", "mixed", ()),
        ([], "你又不听我说话。", "friction", ()),
        ([], "对不起，我刚才话说重了。", "apology", ()),
        ([], "我们和好了。", "repair", ()),
        ([], "不想聊这件事了，换个话题吧。", "drop", ()),
        (["你说好来陪我，结果我在蓝灰车站等你一晚上。"], "上次的事，还记得吗？", "miss", ("等",)),
        (["下次一起把小说结尾改一改，代号小熊月饼。"], "上次说好的事，我们接着来？", "plan", ("小说结尾",)),
        (["下次一起改小说开头。", "下次一起改小说结尾。"], "上次的小说还记得吗？", "plan", ("小说开头", "小说结尾")),
        (["下次一起改小说结尾。"], "我回来了。", "plan", ("小说结尾",)),
        (["下次一起做点什么吧。"], "我们说好的事还记得吗？", "plan", ()),
        (["我最近头疼。"], "我回来了。", "care", ()),
        (["我最近头疼。", "我回来了。"], "我回来了。", "care", ()),
        (["我想静静。"], "我回来了。", "distance", ()),
        (["我想和你和好。"], "我回来了。", "tentative", ()),
        (["你根本不听我说话。", "我说重了，对不起。"], "我回来了。", "apology", ()),
        (["你又不听我说话。"], "我回来了。", "friction", ()),
        (["你不尊重我。", "我们和好了。"], "我回来了。", "repair", ()),
    ],
)
def test_preview_preserves_the_shared_fact_and_changes_the_opening(a, story, question, intent, anchors):
    sid = a.characters.create("月河")
    for msg in story:
        say(a, sid, msg)
    before = a.relationships.get(a.owner_id, sid)
    options = [preview(a, sid, question, disposition=style) for style in STYLES]
    assert {p["intent"] for p in options} == {intent}
    assert all(o["direction"] and o["why"] for o in options)
    openings = {o["example"] for o in options}
    assert len(openings) == len(STYLES)
    hint = a.relationships.hint(a.owner_id, sid, question)
    host = compiled(a, sid, question)
    for opening in openings:
        assert opening and opening not in hint and opening not in host
        assert all(x in opening for x in anchors)
        assert all(x not in opening for x in ["蓝灰车站", "小熊月饼", "一直在等你", "每天都想你"])
        if story:
            assert "刚才" not in opening and "刚刚" not in opening
        if intent in {"drop", "distance"} or story == ["我最近头疼。", "我回来了。"]:
            assert "？" not in opening
    after = a.relationships.get(a.owner_id, sid)
    assert (after["messages"], after["revision"]) == (before["messages"], before["revision"])
    assert not a.gateway.list_egress()


def test_changing_a_real_setting_changes_guidance_but_never_prescribes_an_opening(a):
    sid = a.characters.create("木棉")
    say(a, sid, "下次一起把小说结尾改一改。")
    query = "上次说好的事，我们接着来？"
    hints = []
    for style in STYLES:
        current = a.relationships.get(a.owner_id, sid)
        a.relationships.edit(a.owner_id, sid, Correction(revision=current["revision"], disposition=style))
        actual = preview(a, sid, query)
        context = compiled(a, sid, query)
        assert actual["disposition"] == style
        assert actual["direction"] in context and actual["example"] not in context
        assert "小说结尾" in context
        hints.append(actual["direction"])
    assert len(set(hints)) == len(STYLES)


def test_real_tasks_and_disabled_affect_do_not_receive_a_performative_welcome(a):
    sid = a.characters.create("青山")
    assert not preview(a, sid, "我回来了，帮我翻译一下。")["example"]
    assert not preview(a, sid, "台词：我回来了。")["example"]
    a.souls.update_modules(sid, modules={"affect": False})
    assert not preview(a, sid, "我回来了。")["example"]
