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


@pytest.mark.parametrize(
    ("task", "detail"),
    [
        ("把小说结尾改一改", "小说结尾"),
        ("给小说《雪的另一面》换个开头", "小说开头"),
        ("把视频分镜排出来", "分镜"),
        ("复习期末考试", "考试"),
        ("改论文草稿", "论文"),
        ("看看项目接口", "接口"),
        ("改一改编曲", "编曲"),
    ],
)
def test_explicit_handoff_names_the_safe_subject_without_exporting_a_transcript(a, task, detail):
    sid = a.characters.create("北岸")
    say(a, sid, "下次一起" + task + "，代号是小熊月饼。")
    question = "上次说好的事，我们接着来？"
    hint = a.relationships.hint(a.owner_id, sid, question)
    assert detail in hint and "先点明" in hint and "进度" in hint
    assert "小熊月饼" not in hint and "雪的另一面" not in hint
    sample = a.relationships.preview(a.owner_id, sid, StylePreview(query=question, voice={}))
    assert detail in sample["example"] and sample["example"] not in hint
    assert detail not in a.relationships.hint(a.owner_id, sid, "今天换个话题吧。")


def test_similar_commitments_need_clarification_before_any_one_is_assumed_or_closed(a):
    sid = a.characters.create("河畔")
    say(a, sid, "下次一起改小说开头。")
    say(a, sid, "下次一起改小说结尾。")

    def view():
        return a.relationships.get(a.owner_id, sid)["feelings"]

    threads = view()["threads"]
    assert {t["topic_label"] for t in threads} == {"小说开头", "小说结尾"}
    question = "上次说好的小说，继续吗？"
    hint = a.relationships.hint(a.owner_id, sid, question)
    assert "小说开头" in hint and "小说结尾" in hint and "确认" in hint
    assert "小说开头" not in a.relationships.hint(a.owner_id, sid, "接上次的小说结尾？")
    say(a, sid, "我按约定把小说写好了。")
    assert len(view()["threads"]) == 2
    say(a, sid, "我按约定把小说结尾写好了。")
    assert [t["topic_label"] for t in view()["threads"]] == ["小说开头"]


def test_a_vague_promise_has_no_invented_specifics_or_date(a):
    sid = a.characters.create("原野")
    say(a, sid, "下次一起做点什么吧。")
    hint = a.relationships.hint(a.owner_id, sid, "那件事还记得吗？")
    assert "具体内容" in hint and "不确定" in hint and "小说" not in hint
    assert "只问" in hint


def test_explicit_plan_beats_unrelated_checkin_but_not_a_request_to_pause(a):
    sid = a.characters.create("北岸")
    say(a, sid, "下次一起写一首歌。")
    say(a, sid, "我今天失眠了。")
    question = "我们说好的事还记得吗？"
    hint = a.relationships.hint(a.owner_id, sid, question)
    assert "写歌" in hint and "睡眠" not in hint
    say(a, sid, "先别问我，让我静一静。")
    assert "写歌" not in a.relationships.hint(a.owner_id, sid, question)


def test_vague_greeting_does_not_choose_one_of_several_plans_or_invent_a_finer_topic(a):
    sid = a.characters.create("北岸")
    say(a, sid, "下次一起研究小说，不聊开头和结尾。")
    assert a.relationships.get(a.owner_id, sid)["feelings"]["pending"]["topic_label"] == "小说"
    say(a, sid, "下次一起复习考试。")
    greeting = a.relationships.hint(a.owner_id, sid, "好久不见。")
    assert "考试" not in greeting and "小说" not in greeting
    assert "连续" in greeting


def test_asking_about_a_technical_commitment_is_different_from_starting_unrelated_work(a):
    sid = a.characters.create("日晷")
    say(a, sid, "下次一起看看项目接口。")
    say(a, sid, "我昨晚没有睡好，最近又失眠了。")
    for query in ["还记得上次说好的项目接口吗？", "上次约好的那个接口呢？"]:
        hint = a.relationships.hint(a.owner_id, sid, query)
        assert "先点明" in hint and "接口" in hint and "睡眠" not in hint
    for query in ["帮我检查上次的接口报错", "先把上次约好的项目接口重构了。", "我回来了，帮我改代码。"]:
        response = a.relationships.preview(a.owner_id, sid, StylePreview(query=query, voice={}))
        assert not response["example"] and not response["direction"]
    say(a, sid, "我想静静。")
    assert "接口" not in a.relationships.hint(a.owner_id, sid, "还记得上次说好的接口吗？")


def test_a_question_about_an_unrecorded_promise_does_not_retrieve_a_different_subject(a):
    sid = a.characters.create("书签")
    say(a, sid, "下次一起写小说结尾。")
    say(a, sid, "我昨晚又失眠了。")
    query = "还记得约好的那场电影吗？"
    hint = a.relationships.hint(a.owner_id, sid, query)
    assert "小说结尾" not in hint and "睡眠" not in hint and "不确定" in hint
    assert "电影" not in hint
    assert "睡眠" in a.relationships.hint(a.owner_id, sid, "我回来啦。")
