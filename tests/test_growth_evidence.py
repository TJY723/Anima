"""A meeting establishes no place, clothing, quotation or precise count by itself."""

import json

import httpx
import pytest

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.evidence import fallback
from anima.core.services.live import Live
from anima.core.services.remembering import asks, invents


@pytest.mark.parametrize("query", [
    "我们见过面吗？",
    "那次见面时我穿了什么衣服？",
    "我们见面时你还知道我穿的什么吗？",
    "我们见面时我穿的是什么衣服？",
    "我们见面时在哪儿？",
    "见面那天穿的什么颜色？",
])
def test_an_unspecified_past_meeting_can_be_a_memory_question(query):
    assert asks(query) is not None


@pytest.mark.parametrize("query", [
    "明天我们见面穿什么衣服？",
    "下次见面你推荐我穿什么？",
    "第一次见面怎么穿更合适？",
    "我们准备见面，在哪里比较好？",
    "我们见面时我穿什么比较好？",
    "我们见面时在哪里等你更合适？",
    "电影里他们见面时穿了什么？",
])
def test_prospective_or_unrelated_meetings_do_not_trigger_personal_memory_review(query):
    assert asks(query) is None


@pytest.mark.parametrize("reply", [
    "我记不清了，但你穿的是白衬衣。",
    "记不清具体细节，应该是在杭州的茶馆。",
    "我们见过面。不如再去我们见面的那家茶馆。",
    "想不起来了，下次可以穿我们见面时的那件蓝毛衣。",
    "记不清了。不如去咱们见面的咖啡馆。",
    "我不确定，建议穿我们见面穿的那件白衬衫。",
    "我们只见过一面。",
    "我们见过一面。",
])
def test_admissions_and_suggestions_do_not_license_invented_details(reply):
    assert invents("clear", reply, "我们见过面。")


def test_a_disclaimer_does_not_move_another_persons_experience_to_the_owner():
    assert invents("clear", "记不清细节，但你去过青岛。", "我的同学去过青岛。")


@pytest.mark.parametrize("known", [
    "我和别人见过面。", "我和阿岚见过面。", "我们见过面。\n我们其实并没有见过面。",
    "我们和朋友见过面。", "我和你未曾见过面。",
    "我们以前从未见过面。\n我们没见过面。",
])
def test_another_pair_or_a_conflict_cannot_confirm_a_meeting(known):
    assert invents("clear", "我们见过面。", known)
    assert "见过面" not in fallback("clear", "我们见面时在哪儿？", known)[0]


def test_a_meeting_count_also_belongs_to_the_matching_pair():
    assert invents("clear", "我们见过一面。", "我们见过面。\n我和同事见过一面。")


def test_a_future_suggestion_and_honest_partial_memory_are_still_allowed():
    assert not invents("clear", "我们见过面。下次可以一起喝茶。", "我们见过面。")
    assert not invents("clear", "我只记得我们见过面。", "上次我们在露台见过面。")
    assert not invents("clear", "我们见过面。下次可以一起喝茶。", "我和你见过面。")
    assert not invents("clear", "只记得我们见过面，地点记不清了。", "我们见过面。")
    reply, result = fallback("clear", "我们见面时在哪儿？", "我们见过面。")
    assert result == "partial" and "见过面" in reply and "一面" not in reply
    assert "见过面" not in fallback("clear", "我们见面时在哪儿？", "我们没见过面。")[0]
    assert "见过面" not in fallback("clear", "我们见面时在哪儿？", "我和别人见过面。")[0]
    assert "见过" not in fallback("clear", "我们见面时在哪儿？", "如果我们见过一面就好了。")[0]


def test_unverified_drafts_never_reach_the_stream_or_saved_reply(tmp_path):
    answers = iter(["我记不清了，但你那天穿的是白衬衣。", "应该是在杭州的茶馆。"])
    calls = []

    def reply(request):
        calls.append(json.loads(request.content)["messages"])
        return httpx.Response(200, json={"choices": [{"message": {"content": next(answers)}}]})

    with Anima.open(tmp_path / "chat", secret_store=MemorySecretStore(), transport=httpx.MockTransport(reply)) as a:
        soul = a.characters.create("舟", share_global=False)
        space = a.characters.get(soul)["character_namespace_id"]
        a.memories.add(a.owner_id, space, "我们见过面。", cues="见面", epistemic="user_confirmed")
        provider = a.gateway.create_provider("测试", "openai_compatible", "http://127.0.0.1:9999/v1")
        a.gateway.set_role("chat", provider["id"], "mock")
        chunks = []
        turn = a.simulate_soul_turn(soul, "我们见面时我穿的是什么衣服？", commit_turn=True, live=Live(chunks.append))
        assert len(calls) == 2 and not chunks
        assert turn["evidence_check"]["result"] == "partial"
        assert "见过面" in turn["reply"] and "白衬衣" not in turn["reply"] and "杭州" not in turn["reply"]
        assert a.talk.page(soul, "dm")["lines"][-1]["content"] == turn["reply"]
