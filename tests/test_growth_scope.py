"""A project grant is never a grant to another companion's private evidence."""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from anima import Anima
from anima.core.errors import Conflict, PermissionDenied, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.bond import BondEdit
from anima.core.services.events import EventIn
from anima.core.services.growth import TRAITS
from anima.core.services.relationships import Correction


@pytest.fixture
def core(tmp_path):
    def offline(request):
        raise AssertionError("No provider is required")

    with Anima.open(tmp_path / "scope", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        yield a


def test_a_shared_project_continues_with_another_grantee_but_private_words_and_habits_do_not(core):
    a = core
    first = a.characters.create("松", share_global=False)
    second = a.characters.create("枫", share_global=False)
    stranger = a.characters.create("柳", share_global=False)
    project = a.create_project_namespace("林间录音", [first, second])["id"]
    space = a.characters.get(first)["character_namespace_id"]
    shared = a.memories.add(a.owner_id, project, "林间录音项目使用四轨收音。", cues="林间录音")
    private = a.memories.add(a.owner_id, space, "林间录音结束后独自去了青鸟站。", cues="林间录音")
    a.people.link(a.owner_id, "qq", "sample-owner")
    a.people.set_address(a.owner_id, first, {"dm": "小松鼠", "group": "", "public": ""})
    now = datetime.now(timezone.utc)
    for i in (2, 4, 6):
        a.log_realtime_events(
            platform="qa", external_session_id="one", audience="dm", character_id=first,
            events=[EventIn("user", f"谢谢你陪我去了林间录音的第{i}站。", (now - timedelta(days=i)).isoformat(),
                            sender_principal_id=a.owner_id)],
        )

    def recall(soul):
        return a.recall.recall(
            soul, "谢谢你，继续林间录音", mode="eco", local_only=True, log_access=False,
            sender_platform="qq", sender_external_id="sample-owner",
        )

    source = recall(first)
    assert shared in str(source["project_memories"]) and private in str(source["own_memories"])
    assert "小松鼠" in str(source["compiled_context"])
    assert TRAITS["warm"][1] in str(source["compiled_context"])
    target = recall(second)
    assert shared in str(target["project_memories"]) and "四轨收音" in str(target["compiled_context"])
    for forbidden in ("小松鼠", private, "青鸟站", "谢谢你陪我去了", TRAITS["warm"][1]):
        assert forbidden not in str(target)
    with pytest.raises(PermissionDenied):
        a.permissions.grant(second, space, read=True)
    assert shared not in str(recall(stranger))
    a.permissions.revoke(second, project)
    assert shared not in str(recall(second))
    a.permissions.revoke(first, space)
    assert not a.bond.read(first)["growth"]
    assert TRAITS["warm"][1] not in a.relationships.hint(a.owner_id, first, "谢谢你！")


@pytest.fixture
def writer(tmp_path):
    sent = []
    replace = []

    def reply(request):
        sent.append(json.loads(request.content)["messages"])
        if replace:
            replace.pop(0)()
        answer = {"pick": 1, "first": "总在画灯塔的背面", "second": "你选的角度真特别"}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer)}}]})

    with Anima.open(tmp_path / "writing", secret_store=MemorySecretStore(), transport=httpx.MockTransport(reply)) as a:
        sid = a.characters.create("岸", share_global=False)
        space = a.characters.get(sid)["character_namespace_id"]
        provider = a.gateway.create_provider("测试", "openai_compatible", "http://127.0.0.1:9999/v1")
        a.gateway.set_role("chat", provider["id"], "mock")
        yield a, sid, space, sent, replace


@pytest.mark.parametrize("extra", [
    {"realm": "fiction:story"}, {"realm": "character_self"}, {"epistemic": "ai_inferred"},
    {"epistemic": "speculative"}, {"temporal": "expired"}, {"temporal": "planned"},
])
def test_a_story_or_a_guess_never_becomes_a_character_judgment_about_the_owner(writer, extra):
    a, sid, space, sent, _ = writer
    a.memories.add(a.owner_id, space, "用户总在画灯塔的背面。", **extra)
    with pytest.raises(PolicyViolation):
        a.bond.write(sid)
    assert not sent and not a.bond.read(sid)["view"]


@pytest.mark.parametrize("action", ["correct", "revoke", "pause", "disable"])
def test_a_draft_is_discarded_if_the_owner_changes_the_basis_while_writing(writer, action):
    a, sid, space, sent, replace = writer
    mid = a.memories.add(a.owner_id, space, "用户总在画灯塔的背面。")
    change = {
        "correct": lambda: a.memories.update(a.owner_id, mid, {"content": "用户画的是山峰。"}, revision=1),
        "revoke": lambda: a.permissions.revoke(sid, space),
        "pause": lambda: a.relationships.edit(a.owner_id, sid, Correction(revision=0, paused=True)),
        "disable": lambda: a.souls.update_modules(sid, modules={"affect": False}),
    }
    replace.append(change[action])
    with pytest.raises(Conflict):
        a.bond.write(sid)
    assert len(sent) == 1
    assert not a.bond.read(sid).get("view")


def test_after_picking_a_line_the_writer_rechecks_before_sending_any_followup_request(writer):
    a, sid, space, sent, replace = writer
    for suffix in ("日出", "夜晚"):
        a.memories.add(a.owner_id, space, f"用户总在画灯塔的背面，尤其在{suffix}。")
    replace.append(lambda: a.permissions.revoke(sid, space))
    with pytest.raises(Conflict):
        a.bond.write(sid)
    assert len(sent) == 1 and not a.bond.read(sid)["view"]


@pytest.mark.parametrize("action", ["correct", "revoke", "speculative", "delete"])
def test_a_sentence_cannot_survive_the_loss_of_its_basis_in_a_later_turn(writer, action):
    a, sid, space, _, _ = writer
    mid = a.memories.add(a.owner_id, space, "用户总在画灯塔的背面。")
    a.bond.edit(sid, BondEdit(revision=0, stage=3))
    assert a.bond.write(sid)["view"]["from"]["memory_id"] == mid
    assert "灯塔" in a.relationships.hint(a.owner_id, sid, "你好。")
    if action == "revoke":
        a.permissions.revoke(sid, space)
    elif action == "delete":
        a.memories.delete(a.owner_id, mid)
    else:
        patch = {"content": "用户画的是山峰。"} if action == "correct" else {"epistemic": "speculative"}
        a.memories.update(a.owner_id, mid, patch, revision=1)
    assert not a.bond.read(sid)["view"]
    assert "灯塔" not in a.relationships.hint(a.owner_id, sid, "你好。")
