"""Offline calibration examples. Samples are supplied newest first."""

from anima.core.services.relationship_signals import infer


def read(*texts):
    return infer([(str(i), text) for i, text in enumerate(texts)])


def test_wait_for_repeated_distinct_evidence():
    for samples in [
        ["先说结论吧"],
        ["先说结论吧", "先说结论吧！"],
        ["我朋友说先说结论", "她说先说结论", "“先说结论”是什么意思"],
        ["不要先说结论", "我不喜欢直接给答案"],
        ["我讨厌这道题", "这道题很烦"],
        ["平时我经常看电影", "今天先说结论"],
    ]:
        result = read(*samples)
        assert not result["impression"] and not result["attitude"]
    result = read("这次也请直接给答案", "先说结论吧")
    assert "结论" in result["impression"]
    assert "重点" in result["attitude"]
    assert {e["id"] for e in result["evidence"]} == {"0", "1"}


def test_examples_first_requires_distinct_first_hand_requests():
    preferences = ["讲新概念时请先举个例子", "先看一个例子，再讲原理吧"]
    assert not read(preferences[0])["impression"]
    result = read(*preferences)
    assert "先看例子" in result["impression"]
    assert "场景" in result["attitude"]
    assert len(result["evidence"]) == 2
    assert not read("不要先举例子", *preferences)["impression"]
    assert not read("她说先举个例子", "先看一个例子")["impression"]


def test_changes_in_preference_and_rapport():
    old = ["先说结论吧", "请直接给答案"]
    changed = read("以后一步一步讲", "详细解释一下", *old)
    assert "结论" not in changed["impression"]
    assert "过程" in changed["impression"]
    assert not read("以后不要先说结论", *old)["impression"]
    together = read("上次的方案很有用", "谢谢你，我们一起调试代码吧", "一起做这个项目")
    assert "一起" in together["impression"]
    assert "一起" in together["attitude"]
    assert "信任" not in together["attitude"]


def test_conversation_style_and_fresh_evidence():
    result = read("我想先说完", "听我说完再给建议", "上周又在准备考试", "复习得差不多了")
    assert "听" in result["attitude"] and "学习" in result["impression"]
    assert "上周" not in str(result)
    alternative = read("不要一味附和我", "你可以反驳我", "上次是你提醒我")
    assert "不同" in alternative["attitude"]
    recent = read(*[f"今天记录{i}" for i in range(80)], "先说结论", "直接给答案")
    assert not recent["evidence"]


def test_frequent_conversation_markers_are_not_instructions_to_mimic():
    lines = ["它也可以换个做法，对不对？", "这里应该再顺一点，对不对", "我是在想能不能这样，对不对？"]
    assert not read(*lines[:2])["evidence"]
    out = read(*lines)
    assert "对不对" in out["impression"] and "判断" in out["attitude"]
    assert "不同" in read("我希望你能有不同意见", "如果你有不同意见就说", *lines)["attitude"]
    assert not read("不要学我说对不对", "口癖是对不对", "小夏说：对不对？")["impression"]


def test_direct_boundary_is_not_a_negative_personality_label():
    out = read("不要替我决定", "先让我试一下")
    assert "空间" in out["attitude"]
    assert not read("我不希望你反驳我", "现在别反驳我", "你可以反驳我")["impression"]


def test_pause_words_need_distinct_contexts_and_never_become_an_instruction_to_repeat():
    lines = [
        "我在想，就是，地图得有一条线",
        "标记一下，就是，这里是起点",
        "可以慢慢改，就是，先看整体",
    ]
    assert not read(*lines[:2])["impression"]
    result = read(*lines)
    assert "「就是」" in result["impression"] and "停顿" in result["impression"]
    assert "就是" not in result["attitude"]
    assert result["signals"][0]["count"] == 3
    assert not read("这就是第一天", "那就是第二天", "地图就是蓝色")["impression"]
    assert not read("比如说，就是，开头用这个", "绝对，就是，就是，就是，多说几遍")["impression"]
    assert not read(*lines, *[f"一段新话{i}" for i in range(13)])["impression"]
