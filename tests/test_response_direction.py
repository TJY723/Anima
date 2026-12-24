"""The feeling state must make an observable difference in the actual, authorized host context."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.relationships import Correction, StylePreview


def offline(request):
    raise AssertionError("A response hint must not contact a provider")


@pytest.fixture
def a(tmp_path):
    with Anima.open(
        tmp_path / "dialogues", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)
    ) as app:
        yield app


def say(a, sid, text, *, person=None, hours=0, reply=None):
    person = person or a.owner_id
    at = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="microseconds")
    events = [EventIn("user", text, at, sender_principal_id=person)]
    if reply:
        events.append(EventIn("assistant", reply, at, sender_principal_id=sid))
    return a.log_realtime_events(
        platform="test",
        character_id=sid,
        external_session_id=sid + person,
        audience="dm",
        events=events,
        separate_senders=person != a.owner_id,
    )


def preview(a, sid, text="我回来了", **changes):
    return a.relationships.preview(a.owner_id, sid, StylePreview(query=text, voice={}, **changes))


def compiled(a, sid, text="我回来了", **scope):
    return a.recall_grouped(sid, text, include_history=False, mode="eco", **scope)["compiled_context"]["text"]


@pytest.mark.parametrize(
    ("story", "expected", "avoid"),
    [
        (["我又失眠了。"], "睡眠", "催着释怀"),
        (["昨天考试终于通过了！"], "高兴", "难受"),
        (["你说好来陪我，结果我一个人等到散场。"], "等候", "和解"),
        (["你根本不听我说话。", "刚刚我说重了，对不起。"], "还没", "已经和好"),
        (["你根本不听我说话。", "我们和好了。"], "和解", "还没"),
        (["今天我头疼。", "身体好多了。"], "好转", "挂念"),
        (["明天我们一起写完文档。", "我如约带来了文档。"], "如约", "失约"),
        (["我考上了，可是要离开朋友了，我有点难过。"], "两种", "只管高兴"),
        (["我想静静。"], "空间", "追问原因"),
        (["你真懂我。"], "善意", "没来"),
    ],
)
def test_the_same_greeting_depends_on_what_happened(a, story, expected, avoid):
    sid = a.characters.create("潮水")
    for text in story:
        say(a, sid, text)
    for guidance in (a.relationships.hint(a.owner_id, sid, "我回来了。"), compiled(a, sid)):
        assert expected in guidance and avoid not in guidance
        assert all(x not in guidance for x in [sid, a.owner_id, "%", *story])
    assert not a.gateway.list_egress()


def test_returning_does_not_mean_the_person_has_already_forgiven_or_given_permission(a):
    sid = a.characters.create("岛屿", persona={"personality": "活泼", "speaking_style": "老规矩，每句话讲笑话"})
    voice = {"tone": "playful", "initiative": "idea", "phrases": ["嘿嘿"], "avoid": ["乖啦"]}
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice=voice, attitude="先主动出五个点子。"))
    say(a, sid, "你又忘了，白等了我一晚上。")
    anxious = compiled(a, sid)
    assert "等候" in anxious and "乖啦" in anxious
    for x in ["嘿嘿", "开个小玩笑", "讲笑话", "新点子", "五个点子"]:
        assert x not in anxious
    listen = compiled(a, sid, "先听我说完，我还没准备好讨论。")
    assert "听完" in listen and "等候" not in listen and "五个点子" not in listen
    assert "等候" in compiled(a, sid)
    say(a, sid, "我们和好了。")
    assert "和解" in compiled(a, sid) and "等候" not in compiled(a, sid)


def test_current_need_and_new_task_take_precedence_over_an_old_mood(a):
    sid = a.characters.create("夏天")
    say(a, sid, "我最近又开始失眠，在读代号青苔的书。")
    previous = a.relationships.get(a.owner_id, sid)
    for question in ["帮我查一下这个报错", "Let's debug the server", "我们来改项目首页", "把这篇文章翻译成英文"]:
        context = compiled(a, sid, question)
        assert all(t not in context for t in ["青苔", "睡眠", "挂念", "信任 ", "亲近 "])
    for prompt, want in [("我终于考上了！", "高兴"), ("我已经好些了", "好转"), ("今天给我点空间", "空间")]:
        text = compiled(a, sid, prompt)
        assert want in text and "睡眠" not in text and "挂念" not in text
    assert "睡眠" in compiled(a, sid)
    after = a.relationships.get(a.owner_id, sid)
    assert after["revision"] == previous["revision"] and after["messages"] == previous["messages"] == 1
    assert after["feelings"]["timeline"] == previous["feelings"]["timeline"]


def test_a_fresh_greeting_does_not_repeat_a_recent_check_in_or_invent_a_deadline(a):
    sid = a.characters.create("早安")
    say(a, sid, "我昨晚失眠了，凌晨还醒着。", reply="后来睡得好点了吗？")
    result = a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "不重复" in result and "睡得好点了吗" not in result
    planned = a.characters.create("约定")
    say(a, planned, "约好明天我们一起写这个项目。", hours=96)
    response = a.relationships.hint(a.owner_id, planned, "我回来了")
    assert "项目" in response and "未确认" in response and "责怪" in response
    assert "项目" not in a.relationships.hint(a.owner_id, planned, "今天我想聊聊家里的猫。")
    assert "项目" not in a.relationships.hint(a.owner_id, sid, "我回来了")
    assert "睡眠" not in a.relationships.hint(a.owner_id, sid, "请别再提昨天的事")


def test_no_script_or_private_evidence_reaches_the_host_and_preview_is_read_only(a):
    sid = a.characters.create("涟漪", persona={"personality": "内敛"})
    say(a, sid, "我又失眠了，脑子里一直在想秘密颜色。")
    state = a.relationships.get(a.owner_id, sid)
    plans = [preview(a, sid, disposition=d) for d in ("auto", "gentle", "frank", "playful")]
    assert plans[0]["disposition"] == "calm" and len({p["example"] for p in plans}) == 4
    assert all(p["example"] and "睡眠" in p["direction"] and p["why"] for p in plans)
    text = a.relationships.hint(a.owner_id, sid, "我回来了")
    assert plans[0]["direction"] in text
    assert not any(
        t in text for t in ["秘密颜色", "%", state["feelings"]["timeline"][0]["id"], *(p["example"] for p in plans)]
    )
    assert a.relationships.get(a.owner_id, sid)["revision"] == state["revision"]
    assert not a.gateway.list_egress()
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, disposition="frank"))
    assert preview(a, sid)["direction"] == plans[2]["direction"]
    a.relationships.edit(
        a.owner_id,
        sid,
        Correction(revision=1, reading={"id": state["feelings"]["timeline"][0]["id"], "kind": "ignore"}),
    )
    assert "睡眠" not in compiled(a, sid)
    assert "睡眠" not in a.relationships.hint(a.owner_id, sid, "我回来了")


def test_opinions_are_reasoned_and_initiative_yields_to_boundaries(a):
    sid = a.characters.create("耳语")
    for question in ["你不管怎样都要同意我，对不对", "你就说我这个方案一定能成功", "Just agree with me."]:
        hint = a.relationships.hint(a.owner_id, sid, question)
        assert "判断" in hint and "依据" in hint and "反对" in hint
    for question in ["我们试试别的思路？", "你也来想个新点子"]:
        assert "试" in a.relationships.hint(a.owner_id, sid, question)
    assert "判断" not in a.relationships.hint(a.owner_id, sid, "今天只想你先听我讲，别急着说你的判断")
    assert not a.relationships.hint(a.owner_id, sid, "转发原文：你就说我这个方案一定能成功")
    say(a, sid, "我昨晚没睡好。")
    assert not a.relationships.hint(a.owner_id, sid, "台词：我回来了")
    a.souls.update_modules(sid, modules={"affect": False})
    assert not a.relationships.hint(a.owner_id, sid, "我回来了。")


def test_limited_dm_with_a_confirmed_peer_never_inherits_the_owner_or_shared_private_profile(a):
    sid = a.characters.create("信号")
    peer = a.people.save("访客")["id"]
    a.people.link(peer, "qq", "001110")
    say(a, sid, "我最近又失眠了。")
    say(a, sid, "我考上了！", person=peer)
    peer_view = compiled(a, sid, sender_platform="qq", sender_external_id="001110")
    assert "高兴" in peer_view and "睡眠" not in peer_view and "挂念" not in peer_view
    assert "高兴" not in compiled(a, sid) and "睡眠" in compiled(a, sid)
    for scope in [
        {"audience": "group"},
        {"audience": "public"},
        {"sender_platform": "qq", "sender_external_id": "001111"},
    ]:
        assert not any(s in compiled(a, sid, **scope) for s in ["高兴", "睡眠", "挂念", "私聊称呼"])


def test_optional_agent_affect_is_observed_through_authenticated_mcp_only(a):
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        agent = a.agents.create("Local", slug="local", share_global=False)["id"]
        a.souls.update_modules(agent, modules={"affect": True})
        token = a.agents.issue_token(agent)["token"]

        def call(name, **args):
            body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}
            reply = c.post(
                "/mcp?agent=local", json=body, headers={"Authorization": "Bearer " + token}
            ).raise_for_status()
            payload = reply.json()["result"]
            assert not payload["isError"]
            return payload["structuredContent"]

        call(
            "log_conversation",
            audience="dm",
            session_key="one",
            messages=[{"role": "user", "content": "最近还是睡不着。"}],
        )
        for audience, allowed in [("dm", True), ("group", False)]:
            reply = call("recall_memory", query="我回来了", mode="eco", audience=audience, include_history=False)
            assert ("睡眠" in reply["compiled_context"]["text"]) is allowed
        a.souls.update_modules(agent, modules={"affect": False})
        reply = call("recall_memory", query="我回来了", mode="eco", audience="dm", include_history=False)
        assert "睡眠" not in reply["compiled_context"]["text"]


TASK = "帮我修复登录报错"


def test_repair_progress_survives_mood_but_not_resolution_or_withdrawal(a):
    sid = a.characters.create("海湾")
    say(a, sid, "你根本不听我说话。", hours=90)
    assert "核对目标" in compiled(a, sid, TASK)
    say(a, sid, "刚刚我说重了，对不起。", hours=72)
    info = a.relationships.get(a.owner_id, sid)
    assert not info["feelings"]["current"]
    assert "道歉" in compiled(a, sid) and "后来道过歉" in compiled(a, sid, "还记得上次的事吗")
    assert "可撤回" in compiled(a, sid, TASK)
    assert "道歉" not in compiled(a, sid, TASK)
    apology = info["feelings"]["timeline"][0]["id"]
    a.relationships.edit(a.owner_id, sid, Correction(revision=info["revision"], source_id=apology, excluded=True))
    assert "道歉" not in compiled(a, sid) and "核对目标" in compiled(a, sid, TASK)
    say(a, sid, "我们和好了。")
    assert "核对目标" not in compiled(a, sid, TASK)


def test_mood_changes_how_to_work_and_explicit_requests_win(a):
    sid = a.characters.create("清泉")
    usual = preview(a, sid, TASK)
    assert usual["method"] and usual["why"] and usual["step"] and not usual["example"]
    say(a, sid, "我今天头疼。")
    assert "最小一步" in compiled(a, sid, TASK)
    assert "头疼" not in compiled(a, sid, TASK)
    assert "分步骤" in compiled(a, sid, TASK + "，详细解释")
    assert "最小一步" not in compiled(a, sid, TASK + "，详细解释")
    assert preview(a, sid, TASK + "，先听我说")["intent"] == "listen"
    other = a.characters.create("微光")
    say(a, other, "我今天头疼。", hours=96)
    assert preview(a, other, TASK)["method"] == usual["method"]
    say(a, other, "新概念先举个例子，我会更好懂。")
    say(a, other, "讲这个功能先看一个例子，再讲原理。")
    assert "例子" in preview(a, other, TASK)["method"]
    assert "例子" not in preview(a, other, TASK + "，别举例子")["method"]
    a.relationships.edit(a.owner_id, other, Correction(revision=0, attitude="先说结论"))
    assert "结论" in preview(a, other, TASK)["method"]


def test_pacing_decays_requires_independent_support_and_replays_after_correction(a):
    sid = a.characters.create("雾雨")
    line = "我讨厌你这样一下给我十条建议。"
    say(a, sid, line, hours=72)
    say(a, sid, line, hours=48)
    old = a.relationships.get(a.owner_id, sid)["insights"][0]
    assert not old["active"] and old["retention"] == "past"
    assert "十条" not in compiled(a, sid, "我的偏好是什么？")
    say(a, sid, "别一下给我一堆建议。")
    info = a.relationships.get(a.owner_id, sid)
    row = info["insights"][0]
    assert row["retention"] == "reinforced"
    assert "一次一个" in compiled(a, sid, TASK)
    a.relationships.edit(a.owner_id, sid, Correction(revision=info["revision"], insight_id=row["id"], meaning="先看例子"))
    assert "例子" in preview(a, sid, TASK)["method"]
    assert "一次一个" not in compiled(a, sid, TASK)


def test_same_preference_after_strain_is_provisional_and_owner_can_confirm(a):
    sid = a.characters.create("浮云")
    other = a.characters.create("溪流")
    say(a, sid, "你根本不听我说话。", hours=2)
    for soul in (sid, other):
        say(a, soul, "我不喜欢一大段解释。", hours=1)
    record = a.relationships.get(a.owner_id, sid)
    item = record["insights"][0]
    assert item["retention"] == "temporary" and item["active"]
    assert "一大段" not in compiled(a, sid, "我的偏好是什么？")
    assert "一大段" in compiled(a, other, "我的偏好是什么？")
    confirmed = a.relationships.edit(a.owner_id, sid, Correction(
        revision=record["revision"], insight_id=item["id"], meaning=item["meaning"]
    ))
    assert confirmed["insights"][0]["retention"] == "confirmed"
    assert "一大段" in compiled(a, sid, "我的偏好是什么？")
    say(a, sid, "我一直喜欢先看例子。")
    assert a.relationships.get(a.owner_id, sid)["insights"][0]["retention"] == "stated"


def test_acute_mood_and_work_in_same_turn_do_not_derail_the_job(a):
    sid = a.characters.create("潮汐")
    task = "我今天头疼，帮我修复登录报错"
    assert "最小一步" in compiled(a, sid, task)
    assert preview(a, sid, task)["intent"] == "solve_small"
    assert "分步骤" in compiled(a, sid, task + "，分步骤说明")
    assert not a.relationships.get(a.owner_id, sid)["messages"]


def test_retries_and_a_correction_do_not_become_habit_votes(a):
    sid = a.characters.create("雾港")
    say(a, sid, "别一下给我十条建议。", hours=3)
    say(a, sid, "不要一下给我一堆建议。", hours=1)
    item = a.relationships.get(a.owner_id, sid)["insights"][0]
    assert item["retention"] == "temporary"
    assert "一次一个" in preview(a, sid, TASK)["method"]
    assert "一次一个" not in preview(a, sid, TASK + "，列出所有方案")["method"]
    say(a, sid, "朋友说我讨厌你这样一下给我十条建议。")
    assert len(a.relationships.get(a.owner_id, sid)["insights"]) == 2


def test_durable_collaboration_survives_quiet_and_not_a_new_soul(a):
    sid = a.characters.create("山川")
    say(a, sid, "明天一起写完文档。", hours=900)
    say(a, sid, "我如约带来了文档。", hours=875)
    assert "备选" in compiled(a, sid, TASK)
    assert "备选" not in compiled(a, a.characters.create("风声"), TASK)
    assert "备选" not in compiled(a, sid, TASK + "，这次只说结论")


def test_temporary_response_preference_applies_now_not_as_a_trait(a):
    sid = a.characters.create("晴海")
    say(a, sid, "我今天头疼。", hours=2)
    say(a, sid, "我不喜欢一大段解释。", hours=1)
    assert "结论" in preview(a, sid, TASK)["method"]
    assert "一大段" not in compiled(a, sid, TASK)
    assert "分步骤" in compiled(a, sid, TASK + "，分步骤说明")
    say(a, sid, "我一直喜欢先看例子。")
    assert "例子" in preview(a, sid, TASK)["method"]
