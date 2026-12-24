"""Common words must not award trust, close a conflict, or invent an illness."""

import pytest

from anima.core.services.appraisal import appraise, eligible_text
from test_response_direction import a as a
from test_response_direction import say


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("我和好朋友去看了电影。", ""),
        ("这本书讲的是如何和好友相处。", ""),
        ("我跟同事和好了。", ""),
        ("我和她已经说开了。", ""),
        ("我们和好吧。", "tentative"),
        ("我们已经和好啦。", "repair"),
        ("能不能和好？", "tentative"),
        ("我们会和好吗？", ""),
        ("刚才话说重了，我们和好吧。", "tentative"),
        ("我答应你的事情还没做完。", ""),
        ("上次答应你要写好的文档我还没写好。", ""),
        ("我们约好的事没做完。", ""),
        ("我只是答应你会做完作业。", "plan"),
        ("我答应你的作业做完了。", "kept"),
        ("我并没有如约赴约。", ""),
        ("我没能按时交稿。", "letdown"),
        ("我会如约带来作品。", "plan"),
        ("谢谢你帮我把代码改完。", "thanks"),
        ("谢谢你。", "thanks"),
        ("Thank you!", "thanks"),
        ("谢谢你一直陪着我。", "warm"),
        ("我在看一个关于失眠的讲座。", ""),
        ("我整理了关于如何缓解焦虑的资料。", ""),
        ("I talked to my friend who had a rough day.", ""),
        ("我最近不太想再提这件事了。", "distance"),
        ("别再提那件事了。", "distance"),
        ("不用再问我关于学习的事了。", "distance"),
        ("我考试没过。", "care"),
        ("别再催我，我会完成的。", "distance"),
        ("我没那么紧张了。", "relief"),
    ],
)
def test_cautious_readings(message, expected):
    assert appraise(message) == expected
    if not expected:
        assert not eligible_text(message)


def test_wait_for_real_evidence(a):
    sid = a.characters.create("沙洲")

    def read():
        return a.relationships.get(a.owner_id, sid)["feelings"]

    start = read()
    say(a, sid, "谢谢你。")
    assert read()["warmth"] == start["warmth"]
    say(a, sid, "我们明天一起写作业。")
    say(a, sid, "我答应你的事情还没做完。")
    assert read()["pending"]["kind"] == "plan"
    assert read()["trust"] == start["trust"]
    say(a, sid, "我答应你的作业做完了。")
    assert read()["trust"] > start["trust"]
    say(a, sid, "我真的讨厌你。")
    say(a, sid, "我和好朋友去散步了。")
    say(a, sid, "我们和好吧。")
    assert read()["pending"]["kind"] == "repair"
    assert "已经解决" in a.relationships.hint(a.owner_id, sid, "回来啦。")


def test_an_explicit_request_to_stop_persists_into_the_next_session(a):
    sid = a.characters.create("沙洲")
    say(a, sid, "我昨晚又失眠了。")
    say(a, sid, "别再提这件事了。")
    assert "睡眠" not in a.relationships.hint(a.owner_id, sid, "我回来啦。")
    say(a, sid, "我现在愿意接着聊了。")
    assert "睡眠" in a.relationships.hint(a.owner_id, sid, "上次的睡眠还记得吗？")


def test_a_concrete_creative_invitation_is_not_filtered_out(a):
    sid = a.characters.create("沙洲")
    hint = a.relationships.hint(a.owner_id, sid, "我准备做一本四季手账，能给个不同的思路吗？")
    assert "小尝试" in hint


@pytest.mark.parametrize(
    "message",
    [
        "我失去了最亲的伙伴。",
        "我昨天刚失去了陪我很久的小狗。",
        "今天，我的妈妈去世了。",
        "我爸昨晚过世了。",
        "我爸爸过世了。你能陪我说说话吗？",
        "昨天我参加了奶奶的葬礼。",
        "我的好朋友离世了。",
        "My dad passed away yesterday.",
        "I lost my cat.",
    ],
)
def test_allow_direct_disclosures_of_a_personal_loss_even_when_the_subject_is_a_relative(message):
    assert appraise(message) == "loss"


@pytest.mark.parametrize(
    "message",
    [
        "我刚失去了网络连接。",
        "我刚失去了管理员权限。",
        "我刚失去了一次测试机会。",
        "我没有失去最好的朋友。",
        "我担心自己会失去最好的朋友。",
        "我朋友的爸爸去世了。",
        "我妈妈没有去世。",
        "我妈去世了吗？",
        "我妈去世了？",
        "我在看一个关于葬礼的纪录片。",
        "My mom didn't pass away.",
        "I lost my cat-shaped keychain.",
        "I lost my dog photos.",
    ],
)
def test_a_reference_to_loss_does_not_always_mean_bereavement(message):
    assert appraise(message) != "loss"
