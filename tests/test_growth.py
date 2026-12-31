"""Growth uses attributed private moments and forgets them when their sources change."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.feelings import DAY, HOUR, _iso, _ms, feelings
from anima.core.services.growth import TRAITS, patterns
from anima.core.services.relationships import Correction

# Noon UTC on a completed day. Calendar boundaries and elapsed hours are tested separately.
NOW = _ms((datetime.now(timezone.utc) - timedelta(days=1)).replace(hour=12, minute=0, second=0, microsecond=0))


@pytest.fixture
def pair(tmp_path):
    def offline(_):
        pytest.fail("Growth must not send a model request")

    with Anima.open(tmp_path / "sample", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        soul = a.characters.create("岸", persona={"personality": "内敛"}, share_global=False)
        owner = a.owner_id

        def say(text, at, *, who=owner, sid=soul, audience="dm", estimated=False, external=None):
            result = a.log_realtime_events(
                platform="qa", character_id=sid, external_session_id=f"{sid}/{who}/{audience}", audience=audience,
                events=[EventIn("user", text, _iso(at), external_event_id=external,
                                sender_principal_id=who, time_estimated=estimated)],
            )
            if result["duplicates"]:
                return None
            return a.db.query_one("SELECT id FROM raw_events ORDER BY rowid DESC LIMIT 1")[0]

        def warm(*days, **kwargs):
            return [say(f"谢谢你陪我散步，沿途数了{n}盏灯。", NOW - day * DAY, **kwargs) for n, day in enumerate(days, 1)]

        def edit(**body):
            rev = a.relationships.get(owner, soul)["revision"]
            return a.relationships.edit(owner, soul, Correction(revision=rev, **body))

        yield SimpleNamespace(
            a=a, soul=soul, owner=owner, say=say, warm=warm, edit=edit,
            read=lambda: a.bond.read(soul), traits=lambda now=NOW: patterns(a.db, owner, soul, now),
            hint=lambda text: a.relationships.hint(owner, soul, text),
        )


def test_growth_is_a_reversible_response_hint_not_a_card_change_or_trust_reward(pair):
    p = pair
    card = p.a.characters.get(p.soul)["persona"]
    before = p.a.relationships.get(p.owner, p.soul)["feelings"]
    first, middle, last = p.warm(3, 2, 1)
    bond = p.read()
    assert bond["growth_rules"] == {"window_days": 90, "min_days": 3, "min_hours": 48, "fresh_days": 45}
    assert not bond["growth_locked"] and bond["relationship_revision"] == 0 and bond["muted"] == []
    [change] = bond["growth"]
    assert change["key"] == "warm" and change["days"] == 3 and not change["muted"]
    assert change["why"] and change["label"] and change["how"] == TRAITS["warm"][1]
    assert [s["id"] for s in change["sources"]] == [last, middle, first]
    assert "散步" not in str(change)
    assert p.a.relationships.get(p.owner, p.soul)["growth"] == [change]
    hint = p.hint("谢谢你！")
    assert change["how"] in hint
    assert all(value not in hint for value in (first, middle, last, change["latest"], "散步"))
    assert p.a.relationships.for_turn(p.owner, p.soul, "谢谢你！", blocked=lambda s: s == change["how"]).text.count(change["how"]) == 0
    for _ in range(3):
        assert p.read()["growth"] == [change]
        assert p.a.relationships.get(p.owner, p.soul)["feelings"]["trust"] == before["trust"]
    assert p.a.characters.get(p.soul)["persona"] == card
    assert not p.a.gateway.list_egress()


@pytest.mark.parametrize(("ago", "expected"), [
    ((90 * DAY, 46 * DAY, 45 * DAY), True),
    ((90 * DAY + 1, 46 * DAY, 45 * DAY), False),
    ((90 * DAY, 46 * DAY, 45 * DAY + 1), False),
    ((48 * HOUR, 24 * HOUR, 0), True),
    ((48 * HOUR - 1, 24 * HOUR, 0), False),
    ((3 * DAY, 2 * HOUR, 0), False),
    ((3 * DAY, 2 * DAY, -1), False),
])
def test_windows_are_inclusive_and_the_evidence_must_span_48_hours(pair, ago, expected):
    for i, offset in enumerate(ago):
        pair.say(f"谢谢你陪我散步，第{i}站。", NOW - offset)
    assert bool(pair.traits()) is expected


def test_an_extra_message_on_the_oldest_day_cannot_shorten_the_real_span(pair):
    oldest, _, _ = pair.warm(2, 1, 0)
    pair.say("有你真好。", NOW - 47 * HOUR)
    [change] = pair.traits()
    assert change["days"] == 3 and change["since"] == _iso(NOW - 48 * HOUR)
    assert oldest in {s["id"] for s in change["sources"]}


def test_every_counted_date_can_be_traced_even_beyond_the_first_page_of_moments(pair):
    ids = pair.warm(9, 8, 7, 5, 3, 1)
    for n in range(15):
        pair.say(f"我回来了，第{n}次。", NOW - n * 1000)
    [change] = pair.traits()
    assert len(change["sources"]) == change["days"] == 6
    assert [s["id"] for s in change["sources"]] == ids[::-1]
    for source in change["sources"]:
        assert source["session_id"] and source["at"] and source["correction"] is None
    pair.edit(reading={"id": ids[0], "kind": "ignore"})
    assert pair.traits()[0]["days"] == 5
    pair.edit(reading={"id": ids[0], "kind": "auto"})
    assert pair.traits() == [change]


def test_identical_redeliveries_do_not_create_a_personality_trait(pair):
    for day in range(5):
        pair.say("谢谢你一直陪着我。", NOW - day * DAY, external=f"echo-{day}")
    assert pair.say("谢谢你陪我散步。", NOW - 9 * DAY, external="echo-1") is None
    assert not pair.traits()


def test_no_import_unknown_timestamp_or_unconfirmed_model_interpretation_counts(pair):
    p = pair
    p.warm(6, 5)
    p.say("谢谢你陪我一起工作。", NOW - 4 * DAY, estimated=True)
    p.a.events.ingest("import:test", "archive", [
        EventIn("user", "谢谢你陪我完成了工作。", _iso(NOW - 3 * DAY), sender_principal_id=p.owner),
    ], character_id=p.soul, import_kind="test", direct_soul_id=p.soul)
    third = p.say("有你真好。", NOW - DAY)
    with p.a.db.tx() as c:
        c.execute("UPDATE relationship_moments SET origin='model' WHERE event_id=?", (third,))
    assert p.traits() == []
    p.edit(reading={"id": third, "kind": "warm"})
    [change] = p.traits()
    assert change["days"] == 3 and change["sources"][0]["correction"] == "warm"
    p.edit(reading={"id": third, "kind": "auto"})
    assert not p.traits()


def test_only_this_owners_private_conversation_with_this_companion_counts(pair):
    p = pair
    other = p.a.characters.create("桥")
    who = p.a.people.save("访客")["id"]
    p.warm(6, 3, 1, who=who)
    for audience in ("group", "public"):
        p.warm(6, 3, 1, audience=audience)
    assert not p.traits() and not patterns(p.a.db, who, p.soul, NOW)
    p.warm(6, 3, 1)
    direction = TRAITS["warm"][1]
    assert direction in p.hint("谢谢你！")
    assert direction not in p.a.relationships.hint(p.owner, other, "谢谢你！")
    assert direction not in p.a.relationships.hint(who, p.soul, "谢谢你！")
    assert not p.a.bond.read(other)["growth"]
    assert not p.a.relationships.get(who, p.soul)["growth"]
    for audience in ("group", "public"):
        preview = p.a.simulate_soul_turn(p.soul, "谢谢你！", audience=audience, use_llm=False)
        assert direction not in str(preview["compiled_context"])


def test_muting_correction_exclusion_and_withdrawal_recompute_the_actual_hint(pair):
    p = pair
    _, _, source = p.warm(6, 3, 1)
    direction = TRAITS["warm"][1]
    muted = p.edit(muted=["brief", "growth_warm"])
    assert muted["growth"][0]["muted"] and p.read()["muted"] == ["brief", "growth_warm"]
    assert direction not in p.hint("谢谢你！")
    p.edit(muted=["brief"])
    assert direction in p.hint("谢谢你！")
    for field, undo in [
        ({"reading": {"id": source, "kind": "joy"}}, {"reading": {"id": source, "kind": "auto"}}),
        ({"source_id": source, "excluded": True}, {"source_id": source, "excluded": False}),
    ]:
        assert not p.edit(**field)["growth"] and direction not in p.hint("谢谢你！")
        assert p.edit(**undo)["growth"] and direction in p.hint("谢谢你！")
    with p.a.db.tx() as c:
        assert p.a.events.drop(c, "id=?", (source,))["deleted_events"] == 1
    assert not p.read()["growth"] and direction not in p.hint("谢谢你！")


def test_pause_skips_new_messages_and_lock_or_calibration_prevents_reuse(pair):
    p = pair
    p.warm(8, 6, 4)
    direction = TRAITS["warm"][1]
    p.edit(paused=True)
    assert p.read()["paused"] and not p.read()["growth"] and direction not in p.hint("谢谢你！")
    p.say("谢谢你陪我看日出。", NOW - DAY)
    p.edit(paused=False)
    assert p.read()["growth"][0]["days"] == 3
    p.a.souls.update_affect(p.soul, locked=True, mood="安静")
    assert p.read()["growth_locked"] and not p.read()["growth"]
    p.a.souls.update_affect(p.soul, locked=False)
    assert not p.read()["growth"]
    p.a.souls.update_modules(p.soul, modules={"affect": False})
    assert p.read() == {"enabled": False} and direction not in p.hint("谢谢你！")


def test_owner_api_uses_relationship_revision_and_rejects_unknown_or_stale_changes(pair):
    p = pair
    p.warm(6, 3, 1)
    path = f"/api/people/{p.owner}/relationships/{p.soul}"
    bond = f"/api/souls/{p.soul}/bond"
    token = p.a.agents.issue_token(p.soul)["token"]
    with owner_client(p.a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        assert c.get(bond, headers={"Authorization": "Bearer " + token}).status_code in (401, 403)
        invalid = c.patch(path, json={"revision": 0, "muted": ["growth_arbitrary"]})
        assert invalid.status_code == 422
        muted = c.patch(path, json={"revision": 0, "muted": ["growth_warm"]}).raise_for_status().json()
        assert muted["revision"] == 1 and muted["growth"][0]["muted"]
        view = c.get(bond).raise_for_status().json()
        assert view["revision"] == 0 and view["relationship_revision"] == 1
        assert c.patch(path, json={"revision": 0, "muted": []}).status_code == 409
        assert c.get(bond).json()["growth"][0]["muted"]


def test_a_single_applicable_habit_never_overrules_a_request_for_space_or_a_question_about_memory(pair):
    p = pair
    p.warm(10, 8, 6)
    for n, day in enumerate((7, 5, 3)):
        p.say(f"我们一起检查第{n}段代码的接口测试。", NOW - day * DAY)
        p.say(f"我尊重了你的选择，第{n}件事。", NOW - day * DAY + HOUR)
        p.say(f"我终于通过了第{n}次考试！", NOW - day * DAY + 2 * HOUR)
    assert {"focus", "boundary", "warm", "joy"} <= {item["key"] for item in p.traits()}

    def which(query):
        hint = p.hint(query)
        return [k for k, (_, direction) in TRAITS.items() if direction in hint]

    assert which("帮我修复代码报错。") in (["focus"], ["boundary"])
    assert which("我终于通过考试了！") == ["joy"]
    assert which("谢谢你！") == ["warm"]
    for query in ("今天是晴天。", "先别给建议，听我说。", "给我一点空间。", "你还记得我们第一次见面在哪里吗？"):
        assert not which(query)
    p.say("我想静静，先别打扰我。", NOW)
    assert not which("谢谢你！") and not which("帮我修复代码报错。")


def test_repeated_greetings_do_not_refresh_a_recent_feeling_but_a_new_conversation_can(pair):
    p = pair
    p.say("我回来了。", NOW - HOUR)

    def snapshot():
        return feelings(p.a.db, p.owner, p.soul, now=datetime.fromtimestamp(NOW / 1000, timezone.utc))

    once = snapshot()
    p.say("我回来啦！", NOW - 5 * 60_000)
    twice = snapshot()
    assert once["current"] == twice["current"] == "return"
    assert twice["last_at"] == once["last_at"] and twice["strength"] == once["strength"]
    assert twice["warmth"] == once["warmth"] and twice["trust"] == once["trust"]
    p.say("我又回来了。", NOW + 13 * HOUR)
    later = feelings(p.a.db, p.owner, p.soul, now=datetime.fromtimestamp((NOW + 13 * HOUR) / 1000, timezone.utc))
    assert later["last_at"] == _iso(NOW + 13 * HOUR)
