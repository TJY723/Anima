"""Check the actual context and response, not only ranked memories."""

import json

import pytest

from anima import Anima
from anima.core.db import utcnow
from anima.core.services.events import EventIn


@pytest.fixture
def app(tmp_path):
    with Anima.open(tmp_path / "data") as core:
        yield core


@pytest.mark.parametrize("mode", ["eco", "deep"])
@pytest.mark.parametrize("audience", ["group", "public"])
def test_no_private_derived_context(app, mode, audience):
    sid = app.characters.create("测试角色", share_global=True)
    ns = app.characters.get(sid)["character_namespace_id"]
    for namespace in (ns, app.global_namespace_id):
        app.memories.add(app.owner_id, namespace, "私密代称蓝莓星云", visibility="private")
    app.memories.add(app.owner_id, ns, "公开信号风铃", visibility="public")
    app.log_realtime_events(
        platform="qq",
        external_session_id="private",
        character_id=sid,
        events=[EventIn("user", "风铃和蓝莓星云", utcnow())],
    )
    # A warm private digest must not bypass audience filtering.
    assert "蓝莓星云" in app.recall_grouped(sid, "风铃", mode="deep")["compiled_context"]["text"]
    for query in ("早上好", "风铃"):
        result = app.recall_grouped(sid, query, audience=audience, mode=mode)
        assert "蓝莓星云" not in json.dumps(result, ensure_ascii=False)
        assert result["meta"]["blocked_private_count"] == 2
    assert "风铃" in result["compiled_context"]["text"]
    app.souls.update_affect(sid, impression="蓝莓星云", mood_note="蓝莓星云", author="user")
    app.souls.create_goal(sid, kind="goal", title="蓝莓星云")
    public = app.simulate_soul_turn(sid, "早上好", audience=audience, mode=mode, use_llm=False)
    assert "蓝莓星云" not in json.dumps(public, ensure_ascii=False)


def test_current_style_reaches_playground_and_respects_modules(app):
    sid = app.characters.create("测试角色", persona={"speaking_style": "偶尔打趣"})

    def preview():
        return app.simulate_soul_turn(sid, "你好", use_llm=False)["compiled_context"]["text"]

    assert "偶尔打趣" in preview()
    app.characters.update_persona(sid, {"speaking_style": "先给结论"})
    assert "先给结论" in preview() and "偶尔打趣" not in preview()
    app.souls.update_modules(sid, preset="memory_only")
    assert "先给结论" not in preview()


@pytest.mark.parametrize("line", ["我讨厌今天这道数学题。", "我不讨厌你啊。", "他说我讨厌你", "别生气"])
def test_negative_word_is_not_relationship_evidence(app, line):
    sid = app.characters.create("测试角色")
    initial = app.souls.get_soul(sid)["affect"]
    app.souls.evolve_affect_from_events(
        sid, [{"role": "user", "content": line}, {"role": "assistant", "content": "我讨厌你"}], use_llm=False
    )
    assert app.souls.get_soul(sid)["affect"] == initial


def test_direct_feedback_affects_mood_but_does_not_penalize_trust(app):
    sid = app.characters.create("测试角色")
    initial = app.souls.get_soul(sid)["affect"]
    app.souls.evolve_affect_from_events(sid, [{"role": "user", "content": "我讨厌你。"}], use_llm=False)
    current = app.souls.get_soul(sid)["affect"]
    assert current["mood"] == "低落"
    assert current["trust"] == initial["trust"]
