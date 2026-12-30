"""Regression cases for private cues and the last answer that leaves the server."""

import pytest

from anima.core.services.manner import Manner
from anima.core.services.remembering import invents


@pytest.mark.parametrize("message", ["今天在街上看到一只小狗", "小狗模式结束了", "他喊「小狗，过来」", "小狗是暗号吗？", "在干嘛"])
def test_a_mention_cannot_leak_the_response_rule(message):
    manner = Manner(signs=[{"you": "小狗", "ta": "回应示例"}])
    assert "回应示例" in "".join(manner.lines("小狗，过来"))
    assert "回应示例" not in "".join(manner.lines(message))


@pytest.mark.parametrize(("level", "known", "text"), [
    ("none", "", "我记不清了，但你那天穿了白衬衫，坐在窗边"),
    ("clear", "我们见过一面", "我们在青岛的咖啡馆见过一面。"),
    ("faint", "可能见过一面", "当然，我们肯定见过三次。"),
])
def test_a_disclaimer_or_a_partial_match_is_not_evidence(level, known, text):
    assert invents(level, text, known)
