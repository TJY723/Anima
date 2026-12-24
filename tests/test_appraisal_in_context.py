"""Short conversational turns whose meaning is easy to invert or overstate."""

import pytest

from anima.core.services.appraisal import appraise
from anima.core.services.relationships import Correction, StylePreview
from test_response_direction import a as a
from test_response_direction import say


@pytest.mark.parametrize(
    ("line", "kind"),
    [
        ("我这次项目终于上线了！", "joy"),
        ("终于把项目发布出去了。", "joy"),
        ("这版终于跑通了。", "joy"),
        ("我终于把那首曲子写完了！", "joy"),
        ("我终于拿到录取通知书了！不过一想到要离家我也很难过。", "mixed"),
        ("我这次项目终于上线了，但我一点也不开心。", "care"),
        ("我这次项目终于没能上线。", ""),
        ("她的项目终于上线了，我来帮忙整理文档。", ""),
        ("我考试没通过。", "care"),
        ("我是不是考上了？", ""),
        ("我考上了吗？", ""),
        ("这段话该怎么翻译：我好难过。", ""),
        ("把「失眠」翻译成英文。", ""),
        ("我昨天又失眠了，你能陪我说会话吗？", "care"),
        ("我朋友昨晚失眠，我在写作业。", ""),
        ("我今天不失眠了，昨晚终于睡踏实了。", "relief"),
        ("我已经不难过了。", "relief"),
        ("我还没有好转，还是很难过。", "care"),
        ("我没有原谅你。", ""),
        ("还不想跟你和好。", ""),
        ("我们和好了吗？", ""),
        ("我想跟你和好，可以吗？", "tentative"),
        ("我希望我们可以和好。", "tentative"),
        ("我已经原谅你了。", "repair"),
        ("那次的事情我们已经说开了。", "repair"),
        ("我现在愿意继续聊了。", "resume"),
        ("不用再问我那次考试的事了。", "distance"),
        ("我已经说过了，你不要替我做决定。", "distance"),
        ("我答应你明天把这个项目做完。", "plan"),
        ("我没能按时交项目，是我食言了。", "letdown"),
        ("I didn't pass the exam.", "care"),
        ("I'm not ready to talk about it.", "distance"),
        ("I'm ready to talk about this now.", "resume"),
        ("Are we good now?", ""),
        ("I hope we can make up.", "tentative"),
        ("I finally got accepted!", "joy"),
        ("I haven't forgiven you.", ""),
        ("We shipped it, but I'm not happy.", "care"),
    ],
)
def test_what_a_message_actually_claims(line, kind):
    assert appraise(line) == kind


def test_a_request_to_make_up_is_not_yet_a_repair_and_reopening_is_not_an_apology(a):
    sid = a.characters.create("岸")

    def state():
        return a.relationships.get(a.owner_id, sid)["feelings"]

    say(a, sid, "你又忘了，我一个人等到散场。")
    say(a, sid, "给我点空间。")
    previous = state()["trust"]
    assert {t["kind"] for t in state()["threads"]} == {"repair", "space"}
    say(a, sid, "我现在愿意继续聊了。")
    assert [t["kind"] for t in state()["threads"]] == ["repair"]
    say(a, sid, "我想和好，可以吗？")
    assert state()["pending"]["kind"] == "repair" and state()["trust"] == previous
    assert "和好" in a.relationships.hint(a.owner_id, sid, "我回来了")
    say(a, sid, "上次的误会已经解开了。")
    assert not state()["threads"] and state()["mood"] == "释然"


def test_tone_in_examples_is_variable_without_changing_the_underlying_evidence(a):
    sid = a.characters.create("岸")
    for text in ["我好累。", "先听我说完。", "我考上了！", "给我点空间。", "帮我想个新点子。", "我想和你和好。"]:
        examples = set()
        for style in ["gentle", "calm", "frank", "playful"]:
            reply = a.relationships.preview(a.owner_id, sid, StylePreview(query=text, voice={}, disposition=style))
            assert reply["example"]
            examples.add(reply["example"])
        assert len(examples) >= 3
    assert not a.relationships.get(a.owner_id, sid)["messages"]


def test_longstanding_concern_gets_a_single_check_in_across_repeated_greetings_even_without_assistant_storage(a):
    sid = a.characters.create("岸")
    say(a, sid, "我昨天又失眠了。")
    first = a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "睡眠" in first
    say(a, sid, "我回来了")
    after = a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "睡眠" not in after and "重复" in after
    assert "睡眠" in a.relationships.hint(a.owner_id, sid, "上次睡眠的事情还记得吗？")
    state = a.relationships.get(a.owner_id, sid)
    a.relationships.edit(
        a.owner_id,
        sid,
        Correction(
            revision=state["revision"], reading={"id": state["feelings"]["timeline"][0]["id"], "kind": "ignore"}
        ),
    )
    assert first == a.relationships.hint(a.owner_id, sid, "我回来了")
