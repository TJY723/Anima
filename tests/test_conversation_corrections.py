"""Corrections affect the next answer without rescheduling independent reminders."""

from datetime import datetime, timedelta, timezone

import pytest

from access_helpers import owner_client
from anima.core.db import utcnow
from anima.core.services.live import Live
from anima.core.services.reminders import NewReminder
from test_remembering import s  # noqa: F401


@pytest.fixture
def trip(s):  # noqa: F811
    s.mid = s.keep("用户周三去摄影展", cues="摄影展", temporal="planned")
    s.url = "/api/memories/" + s.mid
    s.before = s.reminders.add(s.soul, NewReminder(text="明天下午三点提醒我去摄影展"))[0]
    with owner_client(s, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        s.c = c
        yield s


def ask(a, words, answer, **opts):
    a.answers.append(answer)
    return a.simulate_soul_turn(a.soul, words, commit_turn=True, review_memory=False, **opts)


def test_edit_undo_and_historical_time_show_the_right_edition(trip):
    a = trip
    assert ask(a, "你记得我周几去摄影展吗？", "是周三。")["reply"] == "是周三。"
    update = {"revision": 1, "changes": {"content": "用户周五去摄影展"}}
    changed = a.c.patch(a.url, json=update).raise_for_status().json()
    assert changed["revision"] == 2 and changed["affected_reminders"] == [a.before]
    assert a.c.patch(a.url, json=update).status_code == 409
    history = [{"role": "user", "content": "我周三去摄影展"}, {"role": "assistant", "content": "记得，周三。"}]
    wrong = ask(a, "我现在周几去摄影展？", "是周三。", history=history)
    assert "周三" not in wrong["reply"] and "周五" in wrong["reply"]
    past = ask(a, "我原定周几去摄影展？", "原定周三。")
    assert "周三" in past["reply"] and "周三" in a.calls[-1][0]["content"]
    assert "周三" not in str(a.recall.recall(a.soul, "摄影展", mode="eco")["memories"])
    reversed_ = a.c.post(
        "/api/memories/edits",
        json={"items": [{"id": a.mid, "revision": 2, "changes": {"content": "用户周三去摄影展"}}], "reason": "撤销"},
    ).json()
    assert reversed_["items"][0]["revision"] == 3
    assert ask(a, "我现在周几去摄影展？", "是周三。")["reply"] == "是周三。"
    assert a.reminders.shown([a.before["id"]]) == [a.before]


def test_no_old_time_leaks_from_unrelated_or_removed_versions(trip):
    a = trip
    a.memories.update(a.owner_id, a.mid, {"content": "用户周五去咖啡馆", "cues": "咖啡馆"}, revision=1)
    result = ask(a, "原定周几去咖啡馆？", "是周三。")
    assert "周三" not in a.calls[-1][0]["content"] and "周三" not in result["reply"]
    a.memories.delete(a.owner_id, a.mid)
    assert "周五" not in ask(a, "原定周几去咖啡馆？", "是周五。")["reply"]


def test_unambiguous_personal_correction_is_scoped_reviewable_and_withdrawable(trip):
    a = trip
    ask(a, "你还记得我周几去摄影展吗？", "周三去摄影展。")
    result = ask(a, "改到周五", "好，先按周五。")
    review = result["correction"]
    assert review["memory_id"] == a.mid and review["affected_reminders"] == [a.before]
    assert a.reminders.shown([a.before["id"]]) == [a.before]
    assert a.memories.get(a.owner_id, a.mid)["content"] == "用户周三去摄影展"
    assert "周五" in ask(a, "我现在周几去摄影展？", "是周五。")["reply"]
    assert "周三" in ask(a, "原定周几去摄影展？", "原定周三。")["reply"]
    assert a.db.query_one("SELECT status FROM memory_candidates WHERE id=?", (review["candidate_id"],))[0] == "pending"
    a.talk.withdraw(a.soul, [result["saved"]["mine"]])
    assert a.db.query_one("SELECT status FROM memory_candidates WHERE id=?", (review["candidate_id"],))[0] == "reverted"
    assert "周三" in ask(a, "我现在周几去摄影展？", "是周三。")["reply"]


def test_an_explicit_dispute_blocks_a_waiting_followup_and_does_not_edit_the_reminder(trip):
    a = trip
    line = ask(a, "我周三去摄影展", "好。")["saved"]["mine"]
    later = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    with a.db.tx() as c:
        c.execute("INSERT INTO memory_sources VALUES(?,?,?)", (a.mid, "event", line))
        c.execute(
            "INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,source_id,model,written_at,until)"
            " VALUES ('demo-note',?,'plans','plans:demo','摄影展','看展了吗？',?,'demo',?,?)",
            (a.soul, line, utcnow(), later),
        )
    ask(a, "你还记得我周几去摄影展吗？", "周三去摄影展。")
    result = ask(a, "我没说过要去", "先不这样记了。")
    assert result["correction"]["disputed"]
    assert not a.life.care.waiting(a.soul, a.life.here(a.soul))
    assert a.reminders.shown([a.before["id"]]) == [a.before]
    result = ask(a, "你还记得我周几去摄影展吗？", "周三去摄影展。")
    assert "周三" not in result["reply"]


def test_correction_is_never_applied_on_a_draft_stop_or_two_competing_plans(trip):
    from anima.core.services.gateway import Stopped

    a = trip
    a.keep("用户周四去摄影展", cues="摄影展", temporal="planned")
    ask(a, "你还记得我周几去摄影展吗？", "你是说哪一天？")
    assert "correction" not in ask(a, "改到周五", "哪件事呀？")
    assert "correction" not in a.simulate_soul_turn(a.soul, "我没说过要去", commit_turn=False)
    stop = Live()
    stop.stop()
    with pytest.raises(Stopped):
        ask(a, "改到周五", "好的", live=stop)
    assert not a.db.query("SELECT * FROM memory_candidates")


def propose(a, text="改到周五"):
    ask(a, "你还记得我周几去摄影展吗？", "周三去摄影展。")
    return ask(a, text, "我先记下这处更正。")["correction"]["candidate_id"]


def test_pending_change_filters_old_messages_without_erasing_any_of_them(trip):
    a = trip
    ask(a, "我周三去摄影展", "记住啦。")
    cid = propose(a, "我没说过要去")
    history = [{"role": "user", "content": "我周三去摄影展"}, {"role": "assistant", "content": "周三去摄影展。"}]
    disputed = ask(a, "你还记得我周几去摄影展吗？", "是周三。", history=history)
    assert "周三" not in disputed["reply"] and "周三去摄影展" not in str(a.calls[-1])
    page = a.talk.page(a.soul, "dm")["lines"]
    assert page[0]["content"] == "我周三去摄影展"
    assert page[3]["receipt"]["memories"][0]["corrected"]
    a.c.post(f"/api/dreaming/candidates/{cid}/reject").raise_for_status()
    assert "周三" in ask(a, "我现在周几去摄影展？", "周三。")["reply"]
    assert propose(a, "我没说过要去") != cid


def test_review_retains_history_and_cannot_commit_a_stale_edit(trip):
    a = trip
    cid = propose(a)
    url = f"/api/dreaming/candidates/{cid}/accept"
    assert a.c.post(url, json={"supersede_conflict": False}).status_code >= 400
    approval = {"supersede_conflict": True}
    new = a.c.post(url, json=approval).raise_for_status().json()
    assert new["supersedes_id"] == a.mid and new["content"] == "用户周五去摄影展"
    assert new["cues"] == "摄影展"
    assert a.memories.get(a.owner_id, a.mid)["temporal"] == "expired"
    assert a.c.post(url, json=approval).status_code >= 400
    assert "周五" in ask(a, "我现在周几去摄影展？", "周三。")["reply"]
    assert "周三" in ask(a, "我原定周几去摄影展？", "原定周三。")["reply"]
    assert a.reminders.shown([a.before["id"]]) == [a.before]


def test_user_edit_supersedes_pending_correction_without_losing_the_edit(trip):
    a = trip
    cid = propose(a)
    a.memories.update(a.owner_id, a.mid, {"content": "用户周四去摄影展"}, revision=1)
    result = a.c.post(f"/api/dreaming/candidates/{cid}/accept", json={"supersede_conflict": True})
    assert result.status_code == 409
    assert cid not in {item["id"] for item in a.dreaming.list_candidates()}
    assert "周四" in ask(a, "我现在周几去摄影展？", "周五。")["reply"]


def test_denial_does_not_apply_to_a_guess_unrelated_or_a_quoted_message(trip):
    a = trip
    for phrase in ("他说“改到周五”。", "比如改到周五", "要不要改到周五？", "改到周五能行吗？"):
        ask(a, "你还记得我周几去摄影展吗？", "周三去摄影展。")
        assert "correction" not in ask(a, phrase, "你想改哪一件？")
    assert not a.dreaming.list_candidates()


def test_new_plan_can_be_corrected_before_any_background_extraction(s):  # noqa: F811
    a = s
    first = ask(a, "我周三去摄影展。", "想好带哪台相机了吗？")
    changed = ask(a, "改到周五", "行，那就周五。")
    reviewed = changed["correction"]
    assert reviewed["memory_id"] is None and not reviewed["disputed"]
    assert not a.db.query("SELECT id FROM memories")
    (item,) = a.dreaming.list_candidates()
    assert set(item["source_event_ids"]) == {first["saved"]["mine"], changed["saved"]["mine"]}
    assert "周五" in ask(a, "我现在周几去摄影展？", "周三。")["reply"]
    assert "周三" in ask(a, "原定周几去摄影展？", "原定周三。")["reply"]
    assert "周五" not in ask(a, "我现在周几去图书馆？", "周五。")["reply"]
    assert "周五" not in a.recall.recall(a.soul, "摄影展", mode="eco")["compiled_context"]["text"]
    current = a.dreaming.accept_candidate(item["id"])
    assert current["content"] == "用户周五去摄影展。" and current["temporal"] == "planned"
    assert "周五" in ask(a, "我现在周几去摄影展？", "周三。")["reply"]
    assert "周三" in ask(a, "我原定周几去摄影展？", "周三。")["reply"]


@pytest.mark.parametrize("withdraw", ["original", "correction"])
def test_withdrawing_either_side_of_an_instant_change_invalidates_the_proposal(s, withdraw):  # noqa: F811
    a = s
    first = ask(a, "我周三去", "好。")
    second = ask(a, "改到周五", "那就周五。")
    assert second["correction"]["candidate_id"]
    assert "周五" in ask(a, "那我现在周几去？", "周三。")["reply"]
    line = first if withdraw == "original" else second
    a.talk.withdraw(a.soul, [line["saved"]["mine"]])
    assert not a.dreaming.list_candidates()
    assert "周五" not in ask(a, "那我现在周几去？", "周五。")["reply"]


@pytest.mark.parametrize(
    "words",
    [
        "同事周三去摄影展",
        "我周三去摄影展吗？",
        "假如我周三去摄影展",
        "我周三去摄影展，周四去医院",
        "我周三去摄影展，别记录",
        "我每周三去摄影展",
        "我周三去摄影展和看电影",
        "我周三去摄影展，别转发",
    ],
)
def test_an_uncertain_private_or_ambiguous_plan_never_becomes_a_pending_change(s, words):  # noqa: F811
    ask(s, words, "我听见了。")
    assert "correction" not in ask(s, "改到周五", "你说哪件事？")
    assert not s.dreaming.list_candidates()


def test_own_recent_correction_can_be_rejected_while_an_answer_is_in_flight(s, monkeypatch):  # noqa: F811
    a = s
    ask(a, "我周三去看展", "好。")
    changed = ask(a, "改到周五", "行。")
    send = a.gateway.chat

    def reject(*args, **kwargs):
        response = send(*args, **kwargs)
        a.dreaming.reject_candidate(changed["correction"]["candidate_id"])
        return response

    monkeypatch.setattr(a.gateway, "chat", reject)
    result = ask(a, "我现在周几去看展？", "周五。")
    assert "周五" not in result["reply"] and result["evidence_check"]["result"] == "fallback"


def test_a_change_cannot_claim_to_have_rescheduled_a_reminder_and_the_old_note_stays_quiet(trip):
    a = trip
    line = ask(a, "我周三去摄影展。", "好。")["saved"]["mine"]
    later = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    with a.db.tx() as c:
        c.execute("INSERT INTO memory_sources VALUES(?,?,?)", (a.mid, "event", line))
        c.execute(
            "INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,source_id,model,written_at,until)"
            " VALUES ('demo-1',?,'plans','plans:1','摄影展','看展了吗？',?,'demo',?,?)",
            (a.soul, line, utcnow(), later),
        )
    pieces = []
    result = ask(a, "改到周五", "没问题，已经把提醒也改到了周五。", live=Live(pieces.append))
    assert "已经" not in result["reply"] and "周五" in result["reply"] and not pieces
    assert a.reminders.shown([a.before["id"]]) == [a.before]
    assert a.talk.page(a.soul, "dm")["lines"][-1]["content"] == result["reply"]
    a.dreaming.reject_candidate(result["correction"]["candidate_id"])
    with a.db.tx() as c:
        c.execute(
            "INSERT INTO care_notes(id,soul_id,topic,cause,reason,text,source_id,model,written_at,until)"
            " VALUES ('demo-2',?,'plans','plans:2','摄影展','看展了吗？',?,'demo',?,?)",
            (a.soul, line, utcnow(), later),
        )
    a.c.patch(a.url, json={"revision": 1, "changes": {"content": "用户周五去摄影展"}}).raise_for_status()
    assert not a.life.care.waiting(a.soul, a.life.here(a.soul))


def test_cancelled_or_replaced_plan_is_never_silently_confirmed(trip, monkeypatch):
    a = trip
    ask(a, "你记得我周几去摄影展吗？", "周三。")
    original = a.gateway.chat

    def modified(*args, **kwargs):
        reply = original(*args, **kwargs)
        a.memories.update(a.owner_id, a.mid, {"content": "已取消摄影展"}, revision=1)
        return reply

    monkeypatch.setattr(a.gateway, "chat", modified)
    shown = []
    result = ask(a, "改到周五", "那现在就按周五吧。", live=Live(shown.append))
    assert not shown and "周五" not in result["reply"] and "correction" not in result
    assert not a.dreaming.list_candidates()


@pytest.mark.parametrize("phrase", ["把周三改到周五吧。", "不是星期三，是周五。", "周三改成周五", "从周三换到周五"])
def test_named_old_weekday_must_agree_with_the_current_plan(trip, phrase):
    a = trip
    ask(a, "我周几去摄影展？", "你周三去摄影展。")
    assert "correction" in ask(a, phrase, "好，按周五。")
    next_day = ask(a, "我周几去摄影展？", "周三。")
    assert next_day["evidence_check"]["checked_final"] and "周五" in next_day["reply"]


def test_wrong_old_weekday_and_suggested_days_do_not_overwrite_an_arrangement(trip):
    a = trip
    ask(a, "我周几去摄影展？", "周三去。")
    assert "correction" not in ask(a, "把周四改到周五吧。", "你说的是哪天？")
    proposal = ask(a, "我周几去摄影展比较好？", "如果想避开人群，可以选周二。")
    assert proposal["asked"] is None and "周二" in proposal["reply"]
