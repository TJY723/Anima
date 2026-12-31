"""Synthetic owner chats, a mock model and an isolated library for everyday life and proactive messages."""

import sqlite3
from contextlib import closing
from datetime import timedelta

import pytest
from pydantic import ValidationError

from access_helpers import owner_client
from anima.core.errors import NotFound
from anima.core.services.astrbot import Arrival, AstrBotLinks, Grant, Outbox
from anima.core.services.dates import DateIn
from anima.core.services.life import LifeIn
from test_astrbot_room import door, pair, tag
from test_life import NOON, TZ
from test_life import s as s

REQUEST = {"id": "practice", "hour": 10, "days": [], "text": "问问练琴的事"}
INTEREST = "今天修怀表时发现还差一颗螺丝。"


def special(s):
    return s.a.dates.add(s.soul, DateIn(title="摄影展", month=6, day=17, lead_days=0))


def ready(s, **change):
    s.says["care"] = INTEREST
    s.on(**({"day": True, "care": True, "share": True, "topics": ["worries"], "weekly": 7} | change))
    s.tick()


def home(s):
    return s.a.life.home(s.soul, TZ)["note"]


def test_web_and_astrbot_use_one_revision_but_legacy_forms_do_not_reset_new_fields(s):
    a, sid = s.a, s.soul
    me = a.people.link(a.owner_id, "qq", "001234")["id"]
    path = f"/api/souls/{sid}/life"
    with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        step = door(c, pair(c, sid, [me], room=True))
        before = c.get(path).json()
        assert before["share"] is before["care_paused"] is False
        # The 1.5 form always posts the original weekly, quiet and topic controls.
        old = {"day": True, "journal": False, "care": True, "model": before["model"]["key"],
               "topics": ["dates"], "weekly": 6, "quiet_from": 23, "quiet_to": 8}
        changed = step("save_life", **old, share=True, care_paused=True, revision=before["revision"], asks=[REQUEST])
        assert changed["standing"]["state"] == "paused"
        assert changed["life"] == c.get(path).json()
        assert c.put(path, json=old | {"revision": before["revision"]}).status_code == 409
        saved = c.put(path + "?tz=480", json=old).json()
        assert saved["share"] and saved["care_paused"] and saved["asks"] == [REQUEST]
        assert saved["quiet_from"] == 23 and saved["weekly"] == 6 and saved["topics"] == ["dates"]
        assert step("life")["life"] == saved and not step("life")["deliver"]["on"]
        assert not a.life.read(a.characters.create("远山"))["share"]


def test_duplicate_reminder_ids_rejected(s):
    with pytest.raises(ValidationError):
        LifeIn(day=False, journal=False, care=True, asks=[REQUEST, REQUEST | {"text": "另一件事"}])


def test_day_carries_yesterdays_interest_energy_and_plan_without_sharing_by_default(s):
    s.says["day"]["hours"][-1].update(energy="有点累", doing="把没修完的零件包好")
    s.on(day=True, care=True, topics=["worries"])
    s.tick().at(days=1).tick()
    assert len(s.calls) == 2 and not s.notes()
    assert all(word in s.calls[-1][1] for word in ("昨天", "没修完", "有点累", "还差一颗螺丝"))
    assert "修一只旧怀表" in s.a.life.for_turn(s.soul, "你现在修表，进展怎么样？")


def test_interest_has_a_reason_and_deduplicates_across_days_even_with_punctuation(s):
    ready(s)
    note = home(s)
    assert note["topic"] == "interest" and "想象" in note["reason"] and "怀表" in note["reason"]
    assert note["origin"] is None and "想象" in s.calls[-1][0]
    s.a.life.dismiss(s.soul, note["id"])
    s.says["day"]["topic"] = "那只怀表，还差一颗螺丝！"
    s.at(days=1).tick()
    assert home(s) is None and len(s.notes()) == 1 and len(s.calls) == 3


def test_interest_never_invents_a_shared_experience(s):
    s.says["care"] = "还记得我们一起修的怀表吗？"
    s.on(day=True, care=True, share=True, topics=[])
    s.tick()
    assert not s.notes() and "不合适" in s.a.life.read(s.soul)["notice"]


def test_earlier_actual_event_and_requested_check_in_come_first(s):
    special(s)
    ready(s, topics=["dates"])
    assert home(s)["topic"] == "dates"
    s.on(day=True, care=True, share=True, asks=[REQUEST])
    s.tick()
    assert home(s)["topic"] == "asks" and "练琴" in home(s)["reason"]


def test_never_for_interests_preserves_real_topics_and_asks(s):
    ready(s, asks=[REQUEST | {"hour": 18}])
    s.a.life.dismiss(s.soul, home(s)["id"], never=True)
    saved = s.a.life.read(s.soul)
    assert not saved["share"] and saved["care"] and saved["topics"] == ["worries"]
    assert saved["asks"][0]["id"] == REQUEST["id"]


def test_unanswered_messages_slow_down_without_delaying_a_request(s):
    for i in range(5):
        day = NOON.date() + timedelta(days=i)
        s.a.dates.add(s.soul, DateIn(title=f"第{i}个日子", month=day.month, day=day.day, lead_days=0))
    s.on(care=True, weekly=7, topics=["dates"])
    for i in range(2):
        s.at(days=i).tick()
        s.a.life.dismiss(s.soul, home(s)["id"])
    s.at(days=2).tick()
    assert len(s.notes()) == 2
    rules = s.a.life.read(s.soul)
    assert s.a.life.care.standing(s.soul, rules, s.a.life.here(s.soul))["state"] == "slower"
    s.on(care=True, topics=["dates"], weekly=1, asks=[REQUEST])
    s.tick()
    assert home(s)["topic"] == "asks"
    s.a.life.dismiss(s.soul, home(s)["id"])
    s.tell("我回来了，今天聊点别的吧")
    s.on(care=True, topics=["dates"], weekly=7)
    s.tick()
    assert home(s) is None
    s.at(days=2, hours=3).tick()
    assert home(s)["topic"] == "dates"


@pytest.mark.parametrize("during", ["cancel", "quiet", "off", "switch", "archive", "decline", "pause"])
def test_care_rechecks_context_after_model_returns_before_committing(s, during):
    did = special(s)
    s.on(care=True)

    def change():
        if during == "cancel":
            s.a.dates.remove(s.soul, did)
        elif during == "quiet":
            s.at(hours=11)
        elif during == "off":
            s.on(care=False)
        elif during == "switch":
            s.a.gateway.set_role("chat", s.a.gateway.list_providers()[0]["id"], "new-model")
        elif during == "archive":
            with s.a.db.tx() as c:
                c.execute("UPDATE principals SET archived_at=? WHERE id=?", (NOON.isoformat(), s.soul))
        elif during == "decline":
            s.tell("让我一个人静静，先别找我")
        else:
            s.a.gateway.update_policy({"paused": True})

    s.says["during"] = change
    s.tick()
    assert len(s.calls) == 1 and not s.notes()


def test_shared_plan_cancelled_after_generation_is_absent_even_after_cooldown(s):
    s.tell("我们约好今天一起去看电影", hours=-4)
    s.on(care=True, topics=["plans"])
    s.tick()
    note = home(s)
    assert "电影" in note["reason"]
    s.tell("取消今天的计划，不去看电影了")
    s.at(hours=3)
    assert home(s) is None
    assert not s.a.life.care.everyone_waiting()
    with pytest.raises(NotFound):
        s.a.answer_note(s.soul, note["id"])


@pytest.mark.parametrize("after", ["night", "swapped", "paused", "refused", "removed", "changed"])
def test_web_and_room_recheck_waiting_notes_and_stale_answer_buttons(s, after):
    did = special(s)
    s.on(care=True)
    s.tick()
    note = home(s)
    if after == "night":
        s.at(hours=11)
    elif after == "swapped":
        s.a.gateway.set_role("chat", s.a.gateway.list_providers()[0]["id"], "new-model")
    elif after == "paused":
        s.a.gateway.update_policy({"paused": True})
    elif after == "refused":
        s.tell("让我一个人静静，先别找我")
    elif after == "removed":
        s.on(care=True, topics=["worries"])
    else:
        s.a.dates.change(s.soul, did, DateIn(title="不是摄影展", month=6, day=17))
    assert home(s) is None and not s.a.life.care.everyone_waiting()
    rules = s.a.life.read(s.soul)
    standing = s.a.life.care.standing(s.soul, rules, s.a.life.here(s.soul))
    assert not any(n["id"] == note["id"] for n in standing["notes"])
    with pytest.raises(NotFound):
        s.a.answer_note(s.soul, note["id"])


def test_pause_is_reversible_without_reviving_the_cancelled_draft(s):
    special(s)
    s.on(care=True, asks=[REQUEST])
    s.tick()
    note = home(s)
    assert note["topic"] == "asks"
    s.on(care=True, care_paused=True)
    assert home(s) is None and not s.a.life.care.everyone_waiting()
    s.on(care=True, care_paused=False)
    assert home(s) is None
    s.at(days=1).tick()
    assert home(s)["topic"] == "asks" and home(s)["id"] != note["id"]


def test_interest_answer_marks_only_that_line(s):
    ready(s)
    note = home(s)
    other = s.a.characters.create("远山")
    with pytest.raises(NotFound):
        s.a.answer_note(other, note["id"])
    s.a.answer_note(s.soul, note["id"])
    with pytest.raises(NotFound):
        s.a.answer_note(s.soul, note["id"])
    later = s.tell("新的话题。", role="assistant", minutes=1)
    rows = s.a.db.query("SELECT id,content FROM raw_events JOIN soul_day_lines ON id=event_id")
    assert len(rows) == 1 and rows[0]["content"] == INTEREST and rows[0]["id"] != later


@pytest.fixture
def qq(s):
    links = AstrBotLinks(s.a)
    account = s.a.people.link(s.a.owner_id, "qq", "001234")["id"]
    auth = links.create(Grant(adapter_id="bot", soul_id=s.soul, account_ids=[account], mode="both"))
    links.set_deliver(auth["id"], True)
    token = auth["token"]

    def get():
        return links.outbox(auth["id"], token, Outbox(adapter_id="bot", homes=[tag(token, "001234")]))["note"]

    def confirm(nid, ok=True):
        return links.arrived(auth["id"], token, Arrival(adapter_id="bot", note_id=nid, arrived=ok))

    return get, confirm, lambda: links.set_deliver(auth["id"], False)


def test_qq_interest_is_once_and_never_real(s, qq):
    get, confirm, _ = qq
    ready(s)
    note = get()
    assert note["text"] == INTEREST and get() is None
    confirm(note["id"])
    assert get() is None and home(s) is None
    rows = s.a.db.query("SELECT content FROM raw_events JOIN soul_day_lines ON id=event_id")
    assert [r["content"] for r in rows] == [INTEREST]


@pytest.mark.parametrize("after", ["answered", "revoked", "dismissed"])
def test_qq_late_receipt_cannot_resurrect_or_duplicate(s, qq, after):
    get, confirm, revoke = qq
    special(s)
    s.on(care=True)
    s.tick()
    note = get()
    if after == "answered":
        s.a.answer_note(s.soul, note["id"])
    elif after == "dismissed":
        s.a.life.dismiss(s.soul, note["id"])
    else:
        revoke()
    try:
        confirm(note["id"])
    except NotFound:
        pass
    assert len(s.a.db.query("SELECT id FROM raw_events WHERE role='assistant'")) == int(after == "answered")
    assert get() is None


def test_qq_stale_draft_cannot_leave_anima(s, qq):
    get, _, _ = qq
    special(s)
    s.on(care=True)
    s.tick()
    s.a.gateway.update_policy({"paused": True})
    assert get() is None and not s.a.db.query("SELECT * FROM care_deliveries")


def test_failed_qq_write_is_not_automatically_retried(s, qq):
    get, confirm, _ = qq
    special(s)
    s.on(care=True)
    s.tick()
    note = get()
    confirm(note["id"], False)
    s.tick()
    assert get() is None and home(s)["id"] == note["id"]
    assert len(s.a.db.query("SELECT * FROM care_deliveries")) == 1
    # The delivery id, with no content left to acknowledge, must survive a fresh reader.
    with closing(sqlite3.connect(s.a.db.path.as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("SELECT note_id,text,arrived_at FROM care_deliveries").fetchall() == [(note["id"], "", None)]
    assert confirm(note["id"], True) == {"ok": True}
    assert get() is None and home(s)["id"] == note["id"]
    assert not s.a.db.query("SELECT * FROM raw_events WHERE role='assistant'")
    assert s.a.db.query_one("SELECT arrived_at FROM care_deliveries WHERE note_id=?", (note["id"],))[0] is None


@pytest.mark.parametrize("task", ["day", "journal"])
def test_turning_off_during_background_writing_drops_late_results(s, task):
    s.on(**{task: True})
    if task == "journal":
        s.tell("今天终于把拖了很久的画交出去了，松了一口气")
        s.at(hours=11, minutes=45)
    s.says["during"] = lambda: s.on()
    s.tick()
    assert len(s.calls) == 1 and not s.entries() and not s.a.db.query("SELECT * FROM soul_days")


def test_old_model_is_not_reapproved_by_pausing_or_editing_options(s):
    s.on(care=True, day=True)
    saved = s.a.life._saved(s.soul)["target"]
    s.a.gateway.set_role("chat", s.a.gateway.list_providers()[0]["id"], "another")
    after = s.on(care=True, day=True, model="", care_paused=True)
    assert after["stale"] and after["care_paused"]
    assert s.a.life._saved(s.soul)["target"] == saved
    s.tick()
    assert not s.calls


def test_hidden_night_and_removed_ask_cannot_return_after_silence(s):
    s.on(care=True, asks=[REQUEST], topics=[])
    s.tick()
    assert home(s)["visible_seconds"] == 10 * 3600
    s.on(care=True, asks=[], topics=["worries"], quiet_from=11, quiet_to=14)
    s.at(hours=3)
    assert home(s) is None and not s.a.life.care.everyone_waiting()


def test_explicit_request_for_space_retires_a_draft_after_the_chat_cooldown(s, qq):
    get, _, _ = qq
    special(s)
    s.on(care=True)
    s.tick()
    note = home(s)
    s.tell("请别再主动给我发消息了")
    s.at(hours=3)
    assert home(s) is None and get() is None
    assert s.notes()[0]["id"] == note["id"] and s.notes()[0]["state"] == "dismissed"


def test_a_higher_priority_real_event_can_replace_an_unanswered_interest(s):
    ready(s, topics=["dates"])
    assert home(s)["topic"] == "interest"
    special(s)
    s.says["care"] = "摄影展就在今天。"
    s.tick()
    assert home(s)["topic"] == "dates" and "摄影展" in home(s)["reason"]


def test_pending_reason_time_is_also_available_to_the_room(s):
    special(s)
    s.on(care=True)
    s.tick()
    status = s.a.life.care.standing(s.soul, s.a.life.read(s.soul), s.a.life.here(s.soul))
    assert status["notes"][0]["visible_seconds"] == home(s)["visible_seconds"]


def test_pausing_a_handed_message_scrubs_the_pending_receipt_without_rearming_it(s, qq):
    get, confirm, _ = qq
    special(s)
    s.on(care=True)
    s.tick()
    note = get()
    s.on(care=True, care_paused=True)
    assert s.a.db.query_one("SELECT text FROM care_deliveries WHERE note_id=?", (note["id"],))[0] == ""
    s.on(care=True, care_paused=False)
    confirm(note["id"])
    s.tick()
    assert get() is None and home(s) is None and not s.a.db.query("SELECT * FROM raw_events")


def test_an_invalidated_note_cannot_silently_disable_the_new_ask_with_the_same_id(s):
    s.on(care=True, asks=[REQUEST], topics=[])
    s.tick()
    note = home(s)
    s.on(care=True, asks=[REQUEST | {"text": "去河边拍照"}], topics=[])
    with pytest.raises(NotFound):
        s.a.life.dismiss(s.soul, note["id"], never=True)
    assert s.a.life.read(s.soul)["asks"][0]["text"] == "去河边拍照"


def test_a_late_interest_does_not_use_newly_changed_consent(s):
    s.on(day=True)
    s.tick()
    s.says["care"] = INTEREST
    s.on(day=True, care=True, share=True)
    s.says["during"] = lambda: s.on(day=True, care=True, share=False)
    s.tick()
    assert len(s.calls) == 2 and not s.notes()


def test_pause_does_not_reset_the_weekly_limit_of_expired_unanswered_notes(s):
    special(s)
    tomorrow = NOON.date() + timedelta(days=1)
    s.a.dates.add(s.soul, DateIn(title="下一个日子", month=tomorrow.month, day=tomorrow.day, lead_days=0))
    rules = {"care": True, "weekly": 1, "topics": ["dates"]}
    s.on(**rules)
    s.tick()
    assert home(s)["topic"] == "dates"
    s.at(days=1)
    s.on(**rules, care_paused=True)
    s.on(**rules, care_paused=False)
    s.tick()
    assert home(s) is None
    assert len(s.notes()) == 1
