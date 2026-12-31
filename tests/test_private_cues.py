"""Private cues have to respect intent, sender, and the configured mode."""

import pytest

from anima.core.services.interaction import match_sign
from anima.core.services.manner import Manner, MannerIn, Sign
from test_astrbot_links import MANAGE
from test_continuity import pair as pair
from test_continuity import qq, web
from test_continuity import s as s


def cue(name="小狗", mode="direct", lasting=False):
    return Sign(you=name, ta="专用答复", match=mode, until_exit=lasting)


@pytest.mark.parametrize(
    "message",
    [
        "小狗真乖", "小狗，真乖", "小狗想我了没", "小狗想我没", "小狗你想我了吗？",
        "小狗在干嘛呀", "小狗在吗", "嘿，小狗好乖呀！", "小狗你真乖", "小狗抱抱",
        "现在进入小狗模式吧", "小狗有没有想我呀", "小狗想不想我", "小狗晚安~",
    ],
)
def test_short_addresses_are_not_bound_to_one_name_or_comma(message):
    signs = [cue("小"), cue(), cue("Ｍｉｎｔ")]
    assert match_sign(signs, message) == signs[1]
    assert match_sign(signs, message.replace("小狗", "mint")) == signs[2]


@pytest.mark.parametrize(
    "message",
    [
        "今天在街上看到一只小狗", "他说‘小狗真乖’", "他说小狗真乖", "小狗，过来是一个例子",
        "小狗过来的是一对游客", "小狗陪我去公园的照片", "小狗真乖是书名", "小狗，指的是哪种动物？",
        "小狗，帮我改一下报告", "小狗，帮我写代码", "小狗，不要", "小狗我不想玩了",
        "小狗先停一下", "小狗，先别叫我主人，模式结束了", "小狗，给你举个例子",
        "「小狗」", "小狗‘真乖’", "小狗，歌词里经常出现这个称呼",
    ],
)
def test_direct_rejects_mentions_quote_fragments_and_interruptions(message):
    assert match_sign([cue()], message) is None


@pytest.mark.parametrize("message", ["他说小狗真乖", "规则中提到小狗", "小狗只是举例", "小狗，不要", "小狗，回到工作"])
def test_even_contains_yields_to_other_people_rules_and_boundaries(message):
    assert match_sign([cue(mode="contains")], message) is None


def test_exact_compares_the_entire_original_utterance_and_contains_is_opt_in():
    exact = cue("MINT", "exact")
    assert match_sign([exact], "  ｍｉｎｔ  ") == exact
    for text in ["Mint！", "Mint想我了没", "Mint「这是例子」", "“Mint”", "路过 Mint"]:
        assert match_sign([exact], text) is None
    opted_in = cue(mode="contains")
    assert match_sign([opted_in], "街上看到一只小狗") == opted_in


def test_exit_suppresses_the_old_address_in_the_actual_owner_dm(pair):
    a = pair
    a.manner.save(a.soul, MannerIn(revision=0, manner=Manner(signs=[cue(lasting=True)]), address="船长"))
    web(a, "小狗真乖", "收到。")
    assert "专用答复" in a.calls[-1][0]["content"]
    web(a, "先别叫我船长，模式结束了", "好的。")
    prompt = a.calls[-1][0]["content"]
    assert "专用答复" not in prompt and "你平时叫对方「船长」" not in prompt
    web(a, "然后呢", "嗯。")
    assert "专用答复" not in a.calls[-1][0]["content"]
    assert a.manner.read(a.soul)["address"] == "船长"  # No silent change to the saved setting.


def test_qq_uses_only_the_authenticated_owners_dm_and_respects_a_refusal(pair):
    a = pair
    a.manner.save(a.soul, MannerIn(revision=0, manner=Manner(signs=[cue()]), address="船长"))
    request = {"soul_id": a.soul, "adapter_id": "test_adapter", "account_ids": [a.me, a.friend],
               "mode": "both", "persona": True}
    a.token = a.c.post(MANAGE, json=request).raise_for_status().json()["token"]
    assert "专用答复" in qq(a, "小狗想我了没").raise_for_status().json()["context"]
    visitor = qq(a, "小狗真乖", sender="055567").raise_for_status().json()["context"]
    assert "专用答复" not in visitor and "船长" not in visitor
    refusal = qq(a, "先别叫我船长，模式结束了").raise_for_status().json()["context"]
    assert "专用答复" not in refusal and "私聊称呼：船长" not in refusal
    assert "私聊称呼：船长" in qq(a, "“不要叫我船长”是例句。").raise_for_status().json()["context"]
