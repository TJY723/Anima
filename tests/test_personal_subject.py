"""Short personal questions must have an explicit topic and keep the reader's scope."""

import pytest

from anima import Anima
from anima.core import textsearch
from anima.core.secrets import MemorySecretStore


@pytest.mark.parametrize(
    ("question", "fact", "unrelated"),
    [
        ("你还记得我的猫叫什么？", "我养的猫叫泡芙。", "我的猫粮需要补货。"),
        ("我更喜欢哪种花？", "我买花只挑向日葵。", "我的花瓶是陶瓷的。"),
        ("我喜欢喝什么茶？", "晚饭后我喜欢喝乌龙茶。", "我喜欢用茶轴键盘。"),
        ("我平时喜欢喝什么样的茶？", "我平时喝茉莉花茶。", "我的茶杯是白色的。"),
        ("还记得我的包吗？", "我的包放在走廊。", "我常吃面包。"),
        ("你记得我的书签吗", "我把一张车票做成了书签。", "我的车票夹放在书桌上。"),
        ("还记得我的车是什么？", "我的车是蓝色的。", "我的笔记本有一张车票。"),
    ],
)
def test_subject_recall_after_reopening(tmp_path, question, fact, unrelated):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        who = a.agents.create("Reader", share_global=True)["id"]
        private = a.agents.create("Other")["namespace_id"]
        ns = a.global_namespace_id
        target = a.memories.add(a.owner_id, ns, fact)
        a.memories.add(a.owner_id, ns, unrelated)
        a.memories.add(a.owner_id, ns, fact + "旧版", temporal="expired")
        a.memories.add(a.owner_id, private, fact + "未授权")

    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        assert [row["id"] for row in a.memories.search(who, question)] == [target]
        assert not a.memories.search(who, question, allowed_visibilities=("public",))
        assert not a.memories.search(who, question, namespaces=[private])
        assert not a.gateway.list_egress()


@pytest.mark.parametrize("query", [
    "还记得我吗", "好", "我喜欢什么？", "我喜欢什么样的人？", "我喜欢什么颜色？", "我不喜欢哪种花？",
    "还记得我的茶吗？顺便看看昨天的项目。", "帮我翻译「还记得我的茶吗」", "今天不要提我的茶。",
])
def test_no_rewrite_of_vague_negative_or_embedded_questions(query):
    assert textsearch.personal_subject(query) is None
