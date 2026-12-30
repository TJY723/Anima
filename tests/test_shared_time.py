"""Levels of memory, days to remember and one line of time, each leading back to the original words."""

import itertools
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from pydantic import ValidationError

from access_helpers import owner_client
from anima import Anima
from anima.core import db as database
from anima.core.errors import NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.dates import DateIn, next_on
from anima.core.services.events import EventIn
from anima.core.services.tiers import KEPT, kept, tier_of


def offline(request):
    raise AssertionError("This path must not require a model")


@pytest.fixture
def a(tmp_path):
    with Anima.open(tmp_path / "home", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as core:
        yield core


def space(a, sid):
    return a.characters.get(sid)["character_namespace_id"]


def keep(a, sid, content, **more):
    return a.memories.add(a.owner_id, space(a, sid), content, **more)


def say(a, sid, text, *, days=0.0, at=None, room="room", platform="qq", who=None, audience="dm", role="user"):
    stamp = at or datetime.now(timezone.utc) - timedelta(days=days)
    event = EventIn(role, text, stamp.isoformat(timespec="microseconds"),
                    sender_principal_id=(who or a.owner_id) if role == "user" else sid)
    return a.log_realtime_events(platform=platform, external_session_id=f"{sid}/{room}", audience=audience,
                                 character_id=sid, events=[event], separate_senders=bool(who))["session_id"]


def line(a, sid, view="all", **more):
    return a.chronicle.page(sid, view=view, limit=60, **more)["items"]


# ---------------------------------------------------------------------- four levels


def test_an_older_library_keeps_every_memory_and_the_same_rules_apply_in_both_places(tmp_path, monkeypatch):
    root, store = tmp_path / "old", MemorySecretStore()
    old = [m for m in database._migrations() if m[0] <= 27]
    kinds = ("fact", "note", "preference", "habit", "address", "profile", "event", "agreement", "plan", "relationship")
    trust = ("user_confirmed", "user_stated", "ai_inferred", "speculative")
    with monkeypatch.context() as patch:
        patch.setattr(database, "_migrations", lambda: old)
        with Anima.open(root, secret_store=store) as a:
            for n, (kind, epistemic, strong) in enumerate(itertools.product(kinds, trust, (0.0, 0.6))):
                a.memories.add(a.owner_id, a.global_namespace_id, f"第 {n} 条", kind=kind, epistemic=epistemic,
                               emotion_intensity=strong)
            a.memories.add(a.owner_id, a.global_namespace_id, "一直记着", pinned=True)
            with a.db.tx() as c:
                c.execute("UPDATE memories SET activation=0.2")
            before = {r["id"]: dict(r) for r in a.db.query("SELECT * FROM memories")}
    with Anima.open(root, secret_store=store) as a:
        after = {r["id"]: dict(r) for r in a.db.query("SELECT * FROM memories")}
        assert len(before) == 81 and before.keys() == after.keys()
        for mid, row in after.items():
            assert row.pop("tier") is None and row.pop("cues") == ""
            assert row["activation"] == (1.0 if kept({**row, "tier": None}) else 0.2), row
            assert {**row, "activation": 0.2} == before[mid]


def test_a_level_follows_from_the_memory_until_the_owner_decides(a):
    sid = a.characters.create("潮汐")
    name = keep(a, sid, "叫我阿禾", kind="address")
    guess = keep(a, sid, "可能不爱喝茶", kind="preference", epistemic="ai_inferred")
    note = keep(a, sid, "今天下雨")
    levels = {m: a.memories.get(a.owner_id, m)["level"] for m in (name, guess, note)}
    assert levels == {name: "core", guess: "daily", note: "daily"}

    def move(mid, tier, **more):
        a.memories.update(a.owner_id, mid, {"tier": tier, **more})
        return a.memories.get(a.owner_id, mid)

    top = move(note, "core")
    assert (top["level"], top["pinned"], top["tier"]) == ("core", 1, None)
    down = move(note, "habit")
    assert (down["level"], down["pinned"], down["tier"]) == ("habit", 0, "habit")
    assert move(note, None)["level"] == "daily"
    # The older switch and the newer level can never disagree.
    a.memories.update(a.owner_id, note, {"tier": "milestone"})
    a.memories.update(a.owner_id, note, {"pinned": True})
    assert a.memories.get(a.owner_id, note)["tier"] is None
    assert move(name, "daily")["level"] == "daily"
    with pytest.raises(PolicyViolation, match="确认"):
        move(guess, "core")
    assert move(guess, "core", epistemic="user_confirmed")["level"] == "core"
    with pytest.raises(PolicyViolation, match="级别"):
        move(note, "legendary")
    assert keep(a, sid, "一起看过海", tier="core") and a.db.query_one(
        "SELECT pinned FROM memories WHERE content='一起看过海'")["pinned"] == 1


def test_upper_levels_never_fade_and_habits_outlast_everyday_notes(a):
    sid = a.characters.create("潮汐")
    made = {tier: keep(a, sid, f"{tier} 的内容", tier=tier, activation=0.9) for tier in ("core", "milestone", "habit", "daily")}
    promise = keep(a, sid, "说好一起去看海", kind="agreement")
    old = (datetime.now(timezone.utc) - timedelta(days=60)).isoformat()
    with a.db.tx() as c:
        c.execute("UPDATE memories SET created_at=?, updated_at=?", (old, old))
    a.souls.apply_decay()
    left = {r["id"]: r["activation"] for r in a.db.query("SELECT id, activation FROM memories")}
    assert left[made["core"]] == left[made["milestone"]] == left[promise] == 1.0
    assert 0.9 > left[made["habit"]] > left[made["daily"]]
    a.memories.update(a.owner_id, made["daily"], {"tier": "milestone"})
    assert a.memories.get(a.owner_id, made["daily"])["activation"] == 1.0


# ---------------------------------------------------------------------- days to remember


def test_the_next_occurrence_handles_leap_days_past_days_and_first_years():
    leap = {"month": 2, "day": 29, "year": 2024, "yearly": 1}
    assert next_on(leap, date(2026, 3, 1)) == date(2027, 2, 28)
    assert next_on(leap, date(2027, 12, 1)) == date(2028, 2, 29)
    assert next_on({"month": 6, "day": 1, "year": 2030, "yearly": 1}, date(2026, 1, 1)) == date(2030, 6, 1)
    assert next_on({"month": 6, "day": 1, "year": 2020, "yearly": 0}, date(2026, 1, 1)) == date(2020, 6, 1)
    for bad in ({"month": 2, "day": 30}, {"month": 4, "day": 31}, {"month": 2, "day": 29, "year": 2023},
                {"month": 5, "day": 1, "yearly": False}, {"month": 5, "day": 1, "title": "  "}):
        with pytest.raises(ValidationError):
            DateIn(**{"title": "看展", **bad})


def test_dates_belong_to_one_companion_and_cannot_borrow_anothers_memory(a):
    sid, other = a.characters.create("潮汐"), a.characters.create("薄雾")
    source = keep(a, other, "10 月 3 日去看海")
    today = date(2026, 12, 23)
    with pytest.raises(PolicyViolation):
        a.dates.add(sid, DateIn(title="看海", month=10, day=3, memory_id=source))
    did = a.dates.add(sid, DateIn(title="生日", month=1, day=20, year=2000))
    a.dates.add(sid, DateIn(title="看展", month=12, day=26, year=2026, yearly=False))
    a.dates.add(sid, DateIn(title="搬家", month=12, day=1, year=2026, yearly=False))
    assert [(d["title"], d["days"], d["turns"]) for d in a.dates.all(sid, today)] == [
        ("看展", 3, None), ("生日", 28, 27), ("搬家", -22, None)]
    assert a.dates.all(other, today) == []
    with pytest.raises(NotFound):
        a.dates.remove(other, did)
    a.dates.change(sid, did, DateIn(title="我的生日", month=1, day=21))
    assert a.dates.all(sid, today)[1]["next_on"] == "2027-01-21"
    a.dates.remove(sid, did)
    assert len(a.dates.all(sid, today)) == 2


def test_suggested_dates_come_from_confirmed_memories_and_wait_for_the_owner(a):
    sid = a.characters.create("潮汐")
    birthday = keep(a, sid, "我的生日是１月２０日。")
    keep(a, sid, "说好 12月26日 一起看摄影展", kind="agreement")
    keep(a, sid, "农历八月十五，也就是农历 8 月 15 日团圆")
    keep(a, sid, "2020年5月1日去过一次海边", kind="event")
    keep(a, sid, "也许 3 月 3 日有空", epistemic="ai_inferred")
    keep(a, sid, "13 月 40 日不存在")
    found = a.dates.suggestions(sid, date(2026, 12, 23), date(2026, 8, 17))
    assert [(d["title"], d["month"], d["day"], d["year"], d["yearly"]) for d in found] == [
        ("说好 12月26日 一起看摄影展", 12, 26, 2026, False), ("我的生日", 1, 20, None, True),
        ("相识纪念日", 8, 17, 2026, True)]
    assert a.dates.all(sid, date(2026, 12, 23)) == []
    a.dates.add(sid, DateIn(title="我的生日", month=1, day=20, memory_id=birthday))
    assert all(d["memory_id"] != birthday for d in a.dates.suggestions(sid, date(2026, 12, 23)))


def test_a_near_day_is_in_mind_only_in_the_owners_private_chat(a):
    sid = a.characters.create("潮汐")
    soon = date.today() + timedelta(days=3)
    far = date.today() + timedelta(days=90)
    a.dates.add(sid, DateIn(title="海边摄影展", month=soon.month, day=soon.day, year=soon.year, yearly=False))
    a.dates.add(sid, DateIn(title="一起去爬山", month=far.month, day=far.day, year=far.year, yearly=False))

    def context(query="早上好", **more):
        return a.recall.recall(sid, query, mode="eco", **more)["compiled_context"]["text"]

    assert "海边摄影展" in context() and "3 天后" in context() and "爬山" not in context()
    assert "爬山" in context("我们什么时候去爬山")
    assert "海边摄影展" not in context(audience="group")
    assert "海边摄影展" not in context(audience="public")
    assert "海边摄影展" not in context(sender_platform="qq", sender_external_id="20001")
    assert "海边摄影展" not in a.recall.recall(a.characters.create("薄雾"), "早上好", mode="eco")["compiled_context"]["text"]


# ---------------------------------------------------------------------- one line of time


def test_every_entry_leads_back_to_its_words_and_nothing_is_told_twice(a):
    sid = a.characters.create("潮汐")
    room = say(a, sid, "海边的旧书馆几点关门？", days=120)
    say(a, sid, "谢谢你一直记得这台相机。", days=2)
    say(a, sid, "我把行李收拾好放在门口了。", days=1)
    thanked = a.db.query_one("SELECT id FROM raw_events WHERE content LIKE '谢谢%'")["id"]
    items = line(a, sid)
    assert [i["type"] for i in items] == ["talk", "moment", "met"]
    for item in items:
        assert item["origin"]["session_id"] == room
        assert a.db.query_one("SELECT content FROM raw_events WHERE id=?", (item["origin"]["event_id"],))["content"] == item["text"]
    # Saved as a memory, the same words are told by that memory, together with the feeling.
    mid = keep(a, sid, "TA 一直记得那台相机", sources=[("event", thanked)],
               occurred_at=(datetime.now(timezone.utc) - timedelta(days=2)).isoformat())
    items = line(a, sid)
    assert [i["type"] for i in items] == ["talk", "memory", "met"]
    assert items[1]["id"] == mid and items[1]["origin"]["event_id"] == thanked and items[1]["mood"]
    a.memories.delete(a.owner_id, mid)
    assert [i["type"] for i in line(a, sid)] == ["talk", "moment", "met"]


def test_paging_never_repeats_or_loses_an_entry_even_at_the_same_moment(a):
    sid = a.characters.create("潮汐")
    for n in range(7):
        keep(a, sid, f"同一刻的第 {n} 件", occurred_at="2026-03-05T08:00:00+00:00")
    for n in range(4):
        keep(a, sid, f"那天的第 {n} 件", occurred_at="2026-03-05")
    seen, before = [], ""
    while True:
        page = a.chronicle.page(sid, limit=3, before=before)
        seen += [i["key"] for i in page["items"]]
        before = page["next"]
        if not before:
            break
    assert len(seen) == len(set(seen)) == 12 and seen == [i["key"] for i in line(a, sid)]
    # A bare calendar day keeps its own form, so no time zone can move it.
    assert {i["at"] for i in line(a, sid) if "那天" in i.get("title", "")} == {"2026-03-05"}
    for bad in ("x", "1|", "|a", "9" * 40 + "|a"):
        with pytest.raises(PolicyViolation):
            a.chronicle.page(sid, before=bad)


def test_a_plan_ahead_stands_on_the_day_it_was_made_and_expired_ones_are_gone(a):
    sid = a.characters.create("潮汐")
    keep(a, sid, "说好明年一起看海", kind="agreement", occurred_at="2099-06-01")
    gone = keep(a, sid, "旧的约定", kind="agreement")
    a.memories.update(a.owner_id, gone, {"temporal": "expired"})
    [plan, met] = line(a, sid)
    assert plan["title"] == "说好明年一起看海" and plan["at"][:4] != "2099" and met["type"] == "met"


def test_views_show_turning_points_and_the_path_of_moods(a):
    sid = a.characters.create("潮汐")
    keep(a, sid, "今天下雨", occurred_at="2026-01-02")
    keep(a, sid, "说好一起看海", kind="agreement", occurred_at="2026-01-03")
    say(a, sid, "今天我有些失眠，天亮才睡着。", days=3)
    say(a, sid, "谢谢你一直记得这台相机。", days=2)
    assert [(i["type"], i["title"]) for i in line(a, sid, "key")] == [("met", ""), ("memory", "说好一起看海")]
    moods = line(a, sid, "mood")
    assert [i["type"] for i in moods] == ["moment", "moment"]
    assert moods[0]["from"] == moods[1]["mood"] == "挂念" and not moods[1]["from"]


def test_a_hidden_line_and_other_companions_never_show(a):
    sid, other = a.characters.create("潮汐"), a.characters.create("薄雾")
    friend = a.people.save("同行者")["id"]
    say(a, sid, "谢谢你一直记得这台相机。", days=2)
    say(a, other, "只和薄雾说的话", days=1, room="b")
    keep(a, other, "只给薄雾的记忆")
    a.memories.add(a.owner_id, a.global_namespace_id, "关于我的公共记忆")
    say(a, sid, "朋友说的话", days=1, room="c", who=friend)
    shown = str(line(a, sid)) + str(line(a, sid, "mood")) + str(line(a, sid, "key"))
    assert "相机" in shown
    for private in ("薄雾", "公共记忆", "朋友说"):
        assert private not in shown
    with a.db.tx() as c:
        c.execute("UPDATE relationship_sources SET excluded=1")
    assert "相机" not in str(line(a, sid)) + str(line(a, sid, "mood"))


def test_scenes_of_the_small_world_are_named_with_who_was_there(a):
    sid, other = a.characters.create("潮汐"), a.characters.create("薄雾")
    at = (datetime.now(timezone.utc) - timedelta(hours=5)).isoformat()
    with a.db.tx() as c:
        for scene, state in (("wsc_done", "done"), ("wsc_live", "live")):
            c.execute("INSERT INTO world_scenes(id,topic,title,state,started_at,origin,model) VALUES (?,?,?,?,?,'manual','m')",
                      (scene, "雨声", "怎么收藏雨声", state, at))
            for seat, who in enumerate((sid, other)):
                c.execute("INSERT INTO world_cast(scene_id,soul_id,seat) VALUES (?,?,?)", (scene, who, seat))
    scenes = [i for i in line(a, sid) if i["type"] == "scene"]
    assert [(s["id"], s["title"], s["with"]) for s in scenes] == [("wsc_done", "怎么收藏雨声", ["薄雾"])]
    assert not [i for i in line(a, sid, "key") if i["type"] == "scene"]


def test_the_day_you_met_is_the_first_private_line_not_a_broken_clock(a):
    sid = a.characters.create("潮汐")
    made = a.db.query_one("SELECT created_at FROM principals WHERE id=?", (sid,))[0]
    assert a.chronicle.met_at(sid)[:19] == made[:19]
    first = datetime(2024, 8, 17, 3, tzinfo=timezone.utc)
    say(a, sid, "坏掉的时钟", at=datetime(1980, 1, 1, tzinfo=timezone.utc))
    say(a, sid, "海边的旧书馆几点关门？", at=first)
    assert datetime.fromisoformat(a.chronicle.met_at(sid)) == first


# ---------------------------------------------------------------------- places and the wire


def test_a_place_counts_only_after_something_really_happened(a):
    sid = a.characters.create("潮汐")
    assert a.chronicle.places(sid) == []
    a.log_realtime_events(platform="qq", external_session_id="x", audience="dm", character_id=sid, channel_key="p1",
                          events=[EventIn("user", "在吗", datetime.now(timezone.utc).isoformat(), sender_principal_id=a.owner_id)])
    token = a.agents.issue_token(sid, label="Gemini · 本机自动连接")
    [mcp, qq] = sorted(a.chronicle.places(sid), key=lambda p: p["platform"])
    assert qq["platform"] == "qq" and qq["heard_at"] and qq["read_at"] is None
    assert mcp == {"platform": "mcp", "label": "Gemini", "heard_at": None, "read_at": None}
    a.agents.revoke_token(token["id"])
    assert [p["platform"] for p in a.chronicle.places(sid)] == ["qq"]


def test_rest_routes_serve_the_home_page(a):
    sid = a.characters.create("潮汐")
    keep(a, sid, "叫我阿禾", kind="address")
    with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "webui"}) as c:
        base = f"/api/souls/{sid}"
        made = c.post(f"{base}/dates?tz=480", json={"title": "看展", "month": 12, "day": 26, "year": 2099, "yearly": False})
        assert made.status_code == 201 and made.json()["next_on"] == "2099-12-26"
        did = made.json()["id"]
        home = c.get(f"{base}/home?tz=480").json()
        assert home["met_at"] and [d["id"] for d in home["dates"]] == [did] and home["places"] == []
        changed = c.put(f"{base}/dates/{did}", json={"title": "看海", "month": 12, "day": 27, "year": 2099, "yearly": False})
        assert changed.json()["title"] == "看海"
        bad = c.post(f"{base}/dates", json={"title": "不存在的一天", "month": 2, "day": 30})
        assert bad.status_code == 422
        items = c.get(f"{base}/timeline?tz=480").json()["items"]
        assert [i["type"] for i in items] == ["memory", "met"] and items[0]["level"] == "core"
        assert c.get(f"{base}/timeline?view=everything").status_code == 422
        assert c.get(f"{base}/dates/suggestions?tz=480").status_code == 200
        assert c.delete(f"{base}/dates/{did}").json() == {"deleted": did}
        assert c.get("/api/souls/missing/timeline").status_code == 404
        listed = c.get("/api/memories").json()
        fed = c.get("/api/memories/feed").json()["items"]
        assert listed[0]["level"] == fed[0]["level"] == "core"


def test_the_first_day_stays_first_when_a_memory_has_the_same_instant(a):
    sid = a.characters.create("潮汐")
    keep(a, sid, "叫我阿禾", kind="address")
    with a.db.tx() as c:
        c.execute("UPDATE memories SET occurred_at=NULL, created_at=(SELECT created_at FROM principals WHERE id=?)", (sid,))
    first = a.chronicle.page(sid, limit=1)
    assert [i["type"] for i in first["items"]] == ["memory"]
    assert [i["type"] for i in a.chronicle.page(sid, limit=1, before=first["next"])["items"]] == ["met"]


def test_a_private_package_carries_levels_and_dates_and_a_shared_one_does_not(a):
    sid = a.characters.create("潮汐")
    keep(a, sid, "说好的事", tier="milestone", visibility="public")
    keep(a, sid, "叫我阿禾", tier="core")
    a.dates.add(sid, DateIn(title="我的生日", month=1, day=20, lead_days=3))
    copy = a.archive.import_soul_bundle(a.archive.export_soul_bundle(sid), rename_to="副本")["soul_id"]
    rows = {r["content"]: tier_of(r) for r in a.db.query("SELECT * FROM memories WHERE namespace_id=?", (space(a, copy),))}
    assert rows == {"说好的事": "milestone", "叫我阿禾": "core"} and set(rows.values()) <= set(KEPT)
    [day] = a.dates.all(copy, date(2026, 12, 23))
    assert (day["title"], day["lead_days"], day["yearly"]) == ("我的生日", 3, True)
    shared = a.archive.export_soul_bundle(sid, mode="share_sanitized")
    assert "生日".encode() not in shared
    guest = a.archive.import_soul_bundle(shared, rename_to="访客")["soul_id"]
    assert a.dates.all(guest, date(2026, 12, 23)) == []
