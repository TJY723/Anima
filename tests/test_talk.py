"""The built-in chat: nothing twice, nothing kept against the owner's will, nothing private in a group."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.db import utcnow
from anima.core.errors import NotFound
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.talk import clock

OPTIONS = {"base_url": "http://127.0.0.1:8730", "headers": {"X-Anima-Client": "webui"}}


class Model:
    """Answers like a chat model and keeps everything it was sent."""

    def __init__(self):
        self.sent, self.down = [], False

    def __call__(self, request):
        self.sent.append(json.loads(request.content)["messages"])
        if self.down:
            return httpx.Response(503, json={})
        return httpx.Response(200, json={"choices": [{"message": {"content": f"回答{len(self.sent)}"}, "finish_reason": "stop"}],
                                         "usage": {"prompt_tokens": 40, "completion_tokens": 6}})

    @property
    def words(self):
        return json.dumps(self.sent, ensure_ascii=False)


@pytest.fixture
def chat(tmp_path):
    model = Model()
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(model)) as a:
        p = a.gateway.create_provider(name="示例接口", kind="openai_compatible", base_url="https://mock.invalid/v1", api_key="k")
        a.gateway.set_role("chat", p["id"], "示例模型")
        yield a, model, a.characters.create("潮汐", share_global=True)


def everything(a):
    """Every stored value of the library as one text."""
    tables = [r["name"] for r in a.db.query("SELECT name FROM sqlite_master WHERE type='table'")]
    return "\n".join(str(tuple(r)) for t in tables for r in a.db.query(f'SELECT * FROM "{t}"'))


def lines(a, sid, audience="dm"):
    return [(x["role"], x["content"]) for x in a.talk.page(sid, audience)["lines"]]


def test_a_failed_turn_can_be_sent_again_without_a_second_copy(chat):
    a, model, sid = chat
    model.down = True
    first = a.simulate_soul_turn(sid, "今天看到了彩虹", commit_turn=True, turn="turn-0001")
    assert first["generated_by"] == "dry_run" and first["saved"]["mine"] and not first["saved"]["answer"]
    model.down = False
    again = a.simulate_soul_turn(sid, "今天看到了彩虹", commit_turn=True, turn="turn-0001")
    assert again["generated_by"] == "llm" and again["saved"]["mine"] == first["saved"]["mine"] and again["saved"]["answer"]
    assert lines(a, sid) == [("user", "今天看到了彩虹"), ("assistant", again["reply"])]
    # The first answer arrived, but the window never saw it: no second call, no second answer.
    calls = len(model.sent)
    third = a.simulate_soul_turn(sid, "今天看到了彩虹", commit_turn=True, turn="turn-0001")
    assert third["reply"] == again["reply"] and len(model.sent) == calls and len(lines(a, sid)) == 2


def test_the_same_words_in_two_turns_are_two_lines(chat):
    a, _, sid = chat
    for turn in ("turn-000a", "turn-000b"):
        a.simulate_soul_turn(sid, "晚安", commit_turn=True, turn=turn)
    assert [w for r, w in lines(a, sid) if r == "user"] == ["晚安", "晚安"]


def test_an_unsaved_turn_leaves_no_trace_of_its_words(chat):
    a, model, sid = chat
    a.memories.add(a.owner_id, a.global_namespace_id, "喜欢薄荷糖")
    a.simulate_soul_turn(sid, "平常的一句", commit_turn=True)
    past = [{"role": "user", "content": "悄悄话甲"}, {"role": "assistant", "content": "悄悄话乙"}]
    r = a.simulate_soul_turn(sid, "悄悄话丙，还有薄荷糖", history=past)
    assert r["saved"] is None and "悄悄话丙" in model.words and "悄悄话甲" in model.words
    stored = everything(a)
    assert "悄悄话" not in stored and r["reply"] not in stored and "平常的一句" in stored
    # What left the computer is still on record, without the words themselves.
    call = a.gateway.list_egress()[0]
    assert call["purpose"] == "soul_playground" and len([x for x in call["item_refs"] if x.startswith("mem_")]) == 1


@pytest.mark.parametrize("audience", ["group", "public"])
def test_private_things_never_reach_the_model_in_company(chat, audience):
    a, model, sid = chat
    own = a.characters.get(sid)["character_namespace_id"]
    a.memories.add(a.owner_id, own, "海边的秘密是蓝色信封", pinned=True)
    a.memories.add(a.owner_id, own, "海边可以一起捡贝壳", visibility="public")
    a.simulate_soul_turn(sid, "海边那件事只告诉你", commit_turn=True)
    today = datetime.now().date()
    from anima.core.services.dates import DateIn
    a.dates.add(sid, DateIn(title="海边的纪念日", month=today.month, day=today.day))
    model.sent.clear()
    r = a.simulate_soul_turn(sid, "聊聊海边", audience=audience)
    assert r["generated_by"] == "llm" and "捡贝壳" in model.words
    for secret in ("蓝色信封", "只告诉你", "纪念日"):
        assert secret not in model.words and secret not in json.dumps(r, ensure_ascii=False)
    assert r["decision"]["blocked_private_count"] >= 1
    assert a.talk.page(sid, audience)["lines"] == []


def test_reanswer_without_one_source_is_scoped_to_one_answer(chat):
    a, model, sid = chat
    skip = a.memories.add(a.owner_id, a.global_namespace_id, "摄影展的票在橘子信封里", pinned=True)
    keep = a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "摄影展周六开幕")
    url = f"/api/souls/{sid}/simulate"
    data = dict(message="聊聊摄影展", mode="deep", commit_turn=True, use_llm=True, turn="fresh-one")
    previous = a.simulate_soul_turn(sid, "上次说了橘子信封", commit_turn=True)
    with owner_client(a, **OPTIONS) as c:
        first = c.post(url, json=data).raise_for_status().json()
        assert {m["id"] for m in first["receipt"]["memories"]} == {skip, keep}
        count = a.db.query_one("SELECT recall_count FROM memories WHERE id=?", (skip,))[0]
        params = dict(again=True, retry_without={"answer_id": first["saved"]["answer"], "memory_id": skip})
        history = [{"role": "user", "content": previous["said"]}, {"role": "assistant", "content": previous["reply"]}]
        before = len(model.sent)
        fresh = c.post(url, json={**data, **params, "history": history}).raise_for_status().json()
        assert len(model.sent) == before + 1
        text = json.dumps(model.sent[-1], ensure_ascii=False)
        assert "橘子信封" not in text and first["reply"] not in text and "周六开幕" in text
        assert "橘子信封" not in json.dumps(fresh, ensure_ascii=False)
        assert first["receipt"]["can_retry_without"]
        assert fresh["saved"]["mine"] == first["saved"]["mine"] and fresh["saved"]["answer"] != first["saved"]["answer"]
        assert [m["id"] for m in fresh["receipt"]["memories"]] == [keep]
        assert a.db.query_one("SELECT recall_count FROM memories WHERE id=?", (skip,))[0] == count
        assert a.talk.page(sid, "dm")["lines"][-1]["receipt"] == fresh["receipt"]
        assert c.post(url, json={**data, **params}).status_code == 409
        assert len(model.sent) == before + 1
        other = c.post(url, json={**data, "turn": "fresh-two"}).raise_for_status().json()
        assert skip in {m["id"] for m in other["receipt"]["memories"]} and len(lines(a, sid)) == 6


def test_reanswer_rejects_unrelated_sources_and_stale_answers_before_sending(chat):
    a, model, sid = chat
    mid = a.memories.add(a.owner_id, a.global_namespace_id, "摄影展的票在信封里")
    other = a.characters.create("晚风")
    url = f"/api/souls/{sid}/simulate"
    data = dict(message="聊聊摄影展", commit_turn=True, use_llm=True, turn="fresh-one")
    with owner_client(a, **OPTIONS) as c:
        first = c.post(url, json=data).raise_for_status().json()
        source = {"answer_id": first["saved"]["answer"], "memory_id": mid}
        redo = {**data, "again": True, "retry_without": source}
        for extra in ({"again": False}, {"commit_turn": False}, {"audience": "group"}, {"use_llm": False},
                      {"pictures": ["image"]}, {"retry_without": {**source, "unexpected": 1}}):
            assert c.post(url, json={**redo, **extra}).status_code == 422
        fake = {**source, "memory_id": "mem_" + "0" * 26}
        assert c.post(url, json={**redo, "retry_without": fake}).status_code == 409
        assert c.post(f"/api/souls/{other}/simulate", json=redo).status_code == 409
        assert len(model.sent) == 1
        model.down = True
        failed = c.post(url, json=redo).raise_for_status().json()
        assert failed["generated_by"] != "llm"
        assert a.talk.page(sid, "dm")["lines"][-1]["receipt"] == first["receipt"]
        model.down = False
        a.simulate_soul_turn(sid, "新的话题", commit_turn=True)
        before = len(model.sent)
        assert c.post(url, json=redo).status_code == 409 and len(model.sent) == before


def test_reanswer_after_receipt_edit_never_quotes_the_superseded_answer(chat):
    a, model, sid = chat
    mid = a.memories.add(a.owner_id, a.global_namespace_id, "摄影展周三开幕", pinned=True)
    args = dict(message="聊聊摄影展", mode="deep", commit_turn=True, turn="edit-again")
    first = a.simulate_soul_turn(sid, **args)
    assert "周三" in model.words
    a.memories.update(a.owner_id, mid, {"content": "摄影展周五开幕"}, revision=1)
    second = a.simulate_soul_turn(sid, again=True, **args)
    prompt = json.dumps(model.sent[-1], ensure_ascii=False)
    assert first["reply"] not in prompt and "周三" not in prompt and "周五" in prompt
    assert [(m["id"], m["corrected"]) for m in second["receipt"]["memories"]] == [(mid, False)]


def test_a_changed_memory_can_lose_all_search_words_and_still_answer_the_same_question(chat):
    a, model, sid = chat
    mid = a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "摄影展周三开幕")
    args = dict(message="聊聊摄影展", mode="eco", commit_turn=True, turn="edit-topic")
    first = a.simulate_soul_turn(sid, **args)
    assert [m["id"] for m in first["receipt"]["memories"]] == [mid]
    a.memories.update(a.owner_id, mid, {"content": "改到周五傍晚六点了"}, revision=1)
    fresh = a.simulate_soul_turn(sid, again=True, **args)
    assert "改到周五傍晚六点了" in json.dumps(model.sent[-1], ensure_ascii=False)
    assert [m["id"] for m in fresh["receipt"]["memories"]] == [mid]


def test_the_receipt_stays_with_a_saved_answer(chat):
    a, _, sid = chat
    own = a.characters.get(sid)["character_namespace_id"]
    keep = a.memories.add(a.owner_id, own, "周六去看海边的摄影展", kind="agreement")
    gone = a.memories.add(a.owner_id, own, "摄影展的票在抽屉里")
    a.simulate_soul_turn(sid, "摄影展几点开始", commit_turn=True, turn="turn-show")
    a.simulate_soul_turn(sid, "嗯嗯", commit_turn=True)
    a.memories.delete(a.owner_id, gone)
    page = a.talk.page(sid, "dm")["lines"]
    assert [x["receipt"] for x in page if x["role"] == "user"] == [None, None]
    seen = page[1]["receipt"]
    assert page[1]["turn"] == "turn-show" and [(m["id"], m["level"]) for m in seen["memories"]] == [(keep, "milestone")]
    assert seen["gone"] == 1 and "抽屉" not in json.dumps(page, ensure_ascii=False)
    assert (seen["provider"], seen["model"], seen["tokens_in"], seen["tokens_out"]) == ("示例接口", "示例模型", 40, 6)


def test_a_saved_answer_still_says_when_nothing_was_remembered(chat):
    a, _, sid = chat
    a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "周六去看海边的摄影展", pinned=True)
    a.simulate_soul_turn(sid, "还记得我们去年冬天去看雪山吗？", commit_turn=True)
    a.simulate_soul_turn(sid, "晚安", commit_turn=True)
    assert [x["receipt"]["asked"] for x in a.talk.page(sid, "dm")["lines"] if x["role"] == "assistant"] == ["none", None]


def test_only_what_was_sent_counts_as_remembered(chat):
    a, model, sid = chat
    own = a.characters.get(sid)["character_namespace_id"]
    for i in range(8):
        a.memories.add(a.owner_id, own, f"贝壳第{i}枚，" + "很长的说明" * 60)
    r = a.simulate_soul_turn(sid, "贝壳", mode="eco")
    [part] = [s for s in r["compiled_context"]["sections"] if s["id"] == "vivid_memories"]
    text = model.sent[-1][0]["content"]
    assert 0 < len(part["refs"]) < len(r["memories"])
    for m in r["memories"]:
        assert (m["id"] in part["refs"]) == (m["content"][:5] in text)
    assert [x for x in a.gateway.list_egress()[0]["item_refs"] if x.startswith("mem_")] == part["refs"]


def test_words_just_said_are_not_found_again_as_old_ones(chat):
    a, _, sid = chat
    a.simulate_soul_turn(sid, "灯塔的灯今晚亮了", commit_turn=True)
    past = [{"role": x, "content": w} for x, w in lines(a, sid)]
    assert a.simulate_soul_turn(sid, "灯塔真好看", history=past, mode="deep")["history"] == []
    assert a.simulate_soul_turn(sid, "灯塔真好看", mode="deep")["history"]


def test_taking_words_back_also_takes_back_what_came_of_them(chat):
    a, _, sid = chat
    a.simulate_soul_turn(sid, "谢谢你一直听我说完", commit_turn=True)
    r = a.simulate_soul_turn(sid, "刚才那句别记，我很难过", commit_turn=True)
    kept_line = a.talk.page(sid, "dm")["lines"][0]
    mine, answer = r["saved"]["mine"], r["saved"]["answer"]
    own = a.characters.get(sid)["character_namespace_id"]
    with a.db.tx() as c:
        c.execute("INSERT INTO change_sets(id,summary,created_at) VALUES ('chg_t','',?)", (utcnow(),))
        for cid, sources in (("cnd_a", [mine]), ("cnd_b", [mine, kept_line["id"]])):
            c.execute("INSERT INTO memory_candidates(id,namespace_id,kind,content,realm,epistemic,temporal,source_event_ids_json,"
                      "fingerprint,created_at) VALUES (?,?,'fact','很难过','reality','user_stated','timeless',?,?,?)",
                      (cid, own, json.dumps(sources), cid, utcnow()))
    auto = a.memories.add(a.owner_id, own, "难过的时候想被听见", sources=[("event", mine)])
    typed = a.memories.add(a.owner_id, own, "自己写下的一条", sources=[("event", mine)])
    with a.db.tx() as c:
        c.execute("UPDATE memory_versions SET change_set_id='chg_t' WHERE memory_id=?", (auto,))
    with owner_client(a, **OPTIONS) as c:
        url = f"/api/souls/{sid}/conversation/withdraw"
        assert c.post(url, json={"event_ids": [mine, answer]}).json() == {
            "deleted_events": 2, "trashed_memories": 1, "preserved_memories": 1}
        assert c.post(url, json={"event_ids": [mine]}).status_code == 404
    assert "刚才那句别记" not in str([tuple(r) for r in a.db.query("SELECT content FROM raw_events")])
    assert a.recall.search_history(sid, "刚才那句别记") == []
    assert not a.db.query("SELECT 1 FROM relationship_sources WHERE event_id=?", (mine,))
    assert a.memories.get(a.owner_id, typed)["content"] == "自己写下的一条"
    assert [r["status"] for r in a.db.query("SELECT status FROM memory_candidates ORDER BY id")] == ["reverted", "pending"]
    assert len(lines(a, sid)) == 2


def test_lines_from_elsewhere_cannot_be_taken_back_here(chat):
    a, _, sid = chat
    other = a.characters.create("薄雾")
    a.log_realtime_events(platform="qq", external_session_id="q", character_id=sid, audience="dm",
                          events=[EventIn("user", "从别处来的话", utcnow(), sender_principal_id=a.owner_id)])
    a.simulate_soul_turn(other, "说给薄雾听", commit_turn=True)
    for r in a.db.query("SELECT id FROM raw_events WHERE role='user'"):
        with pytest.raises(NotFound):
            a.talk.withdraw(sid, [r["id"]])
    assert a.db.query_one("SELECT COUNT(*) AS n FROM raw_events")["n"] == 3


def test_the_companion_knows_the_hour_and_the_silence_between(chat):
    a, model, sid = chat
    now = datetime(2026, 12, 23, 13, 5, tzinfo=timezone.utc)
    assert clock(480, None, now) == "现在是2026年12月23日，星期三，21:05。"
    ago = lambda **d: (now - timedelta(**d)).isoformat()  # noqa: E731
    assert "上一次" not in clock(480, ago(hours=2), now)
    assert "5 小时" in clock(480, ago(hours=5), now) and "3 天" in clock(480, ago(days=3, hours=5), now)
    a.simulate_soul_turn(sid, "早", tz=480, commit_turn=True)
    assert "现在是" in model.sent[-1][0]["content"] and "上一次" not in model.sent[-1][0]["content"]
    with a.db.tx() as c:
        c.execute("UPDATE raw_events SET occurred_at=?", ((datetime.now(timezone.utc) - timedelta(days=9)).isoformat(),))
    a.simulate_soul_turn(sid, "我回来了", tz=480)
    assert "9 天" in model.sent[-1][0]["content"]


def test_a_chat_begun_in_an_older_version_gets_a_plain_name(chat):
    a, _, sid = chat
    a.log_realtime_events(platform="playground", external_session_id=f"pg:{sid}:dm", character_id=sid, audience="dm",
                          title="交互体验台（dm）", events=[EventIn("user", "以前的话", utcnow(), sender_principal_id=a.owner_id)])
    a.simulate_soul_turn(sid, "现在的话", commit_turn=True)
    assert [r["title"] for r in a.db.query("SELECT title FROM sessions")] == ["和潮汐的对话"]
    assert a.talk.page(sid, "dm")["lines"][0]["turn"] is None


def test_a_malformed_turn_key_is_refused(chat):
    a, _, sid = chat
    with owner_client(a, **OPTIONS) as c:
        for turn in ("short", "a:b:c:d:e", "x" * 65):
            assert c.post(f"/api/souls/{sid}/simulate", json={"message": "在吗", "turn": turn}).status_code == 422


def test_a_turn_cannot_be_replayed_in_another_audience_or_with_different_words(chat):
    from anima.core.errors import Conflict

    a, model, sid = chat
    a.simulate_soul_turn(sid, "继续摄影展", commit_turn=True, turn="private-1")
    for audience, text in [("group", "继续摄影展"), ("public", "继续摄影展"), ("dm", "完全不同的内容")]:
        with pytest.raises(Conflict):
            a.simulate_soul_turn(sid, text, audience=audience, commit_turn=True, turn="private-1")
    assert len(model.sent) == 1


def test_same_turn_name_cannot_mix_receipts_and_an_edit_is_marked(chat):
    a, _, sid = chat
    other = a.characters.create("薄雾")
    one = a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "周三去摄影展")
    two = a.memories.add(a.owner_id, a.characters.get(other)["character_namespace_id"], "周日去摄影展")
    for soul in (sid, other):
        a.simulate_soul_turn(soul, "摄影展哪天去", commit_turn=True, turn="same-turn")
    a.memories.update(a.owner_id, one, {"content": "改到周五去摄影展"}, revision=1)
    first = a.talk.page(sid, "dm")["lines"][-1]["receipt"]["memories"]
    second = a.talk.page(other, "dm")["lines"][-1]["receipt"]["memories"]
    assert [m["id"] for m in first] == [one] and [m["id"] for m in second] == [two]
    assert first[0]["corrected"] and first[0]["revision"] == 2 and not second[0]["corrected"]


@pytest.mark.parametrize("scenario", ["preview", "rollback"])
def test_only_the_successfully_saved_call_owns_a_turn_receipt(chat, monkeypatch, scenario):
    a, model, sid = chat
    ns = a.characters.get(sid)["character_namespace_id"]
    topic = "摄影展的票在哪儿"
    first = a.simulate_soul_turn(sid, topic, commit_turn=True, turn="same-request")
    assert first["receipt"]["memories"] == []
    mid = a.memories.add(a.owner_id, ns, "摄影展的票放在蓝色小盒子里。", pinned=True)
    if scenario == "preview":
        preview = a.simulate_soul_turn(sid, topic, commit_turn=False, turn="same-request")
        assert [m["id"] for m in preview["receipt"]["memories"]] == [mid]
    else:
        def fail(*args, **kwargs):
            raise RuntimeError("synthetic failed commit")

        with monkeypatch.context() as patch:
            patch.setattr(a, "log_realtime_events", fail)
            with pytest.raises(RuntimeError, match="synthetic failed commit"):
                a.simulate_soul_turn(sid, topic, commit_turn=True, turn="same-request", again=True)
    saved = a.talk.page(sid, "dm")["lines"][-1]
    assert len(model.sent) == 2 and saved["content"] == first["reply"]
    assert saved["receipt"] == first["receipt"]
    retry = a.simulate_soul_turn(sid, topic, commit_turn=True, turn="same-request")
    assert len(model.sent) == 2 and retry["receipt"] == first["receipt"]
    updated = a.simulate_soul_turn(sid, topic, commit_turn=True, turn="same-request", again=True)
    assert updated["saved"]["answer"] != first["saved"]["answer"]
    assert [m["id"] for m in updated["receipt"]["memories"]] == [mid]
    assert a.talk.page(sid, "dm")["lines"][-1]["receipt"] == updated["receipt"]


def test_legacy_receipt_without_answer_id_is_readable_only_when_unambiguous(chat):
    a, _, sid = chat
    ns = a.characters.get(sid)["character_namespace_id"]
    mid = a.memories.add(a.owner_id, ns, "摄影展在周三", pinned=True)
    first = a.simulate_soul_turn(sid, "摄影展是哪天", commit_turn=True, turn="legacy-turn")
    with a.db.tx() as c:
        c.execute("UPDATE egress_log SET item_refs_json=?", (json.dumps([mid, "turn:legacy-turn"]),))
    old = a.talk.page(sid, "dm")["lines"][-1]["receipt"]
    assert old["memories"] == first["receipt"]["memories"]
    other = a.characters.create("浮云")
    a.simulate_soul_turn(other, "你好", commit_turn=True, turn="legacy-turn")
    assert a.talk.page(sid, "dm")["lines"][-1]["receipt"] is None


def test_withdrawal_rechecks_what_remaining_sources_actually_say(chat):
    a, _, sid = chat
    anchor = a.simulate_soul_turn(sid, "我周三去摄影展，还要去看画。", commit_turn=True)["saved"]["mine"]
    other = a.simulate_soul_turn(sid, "我还要去看画。", commit_turn=True)["saved"]["mine"]
    ns = a.characters.get(sid)["character_namespace_id"]
    with a.db.tx() as c:
        c.execute("INSERT INTO change_sets(id,summary,created_at) VALUES ('chg_split','',?)", (utcnow(),))

    def learned(text):
        return a.memories.add(a.owner_id, ns, text, sources=[("event", anchor), ("event", other)], change_set_id="chg_split")

    unsupported = learned("用户周三去摄影展。")
    supported = learned("用户要去看画。")
    edited = learned("用户周三去摄影展。")
    a.memories.update(a.owner_id, edited, {"content": "用户周五去摄影展。"})
    locked = learned("用户周三去摄影展。")
    a.memories.set_locked(a.owner_id, locked, True)
    result = a.talk.withdraw(sid, [anchor])
    assert result == {"deleted_events": 1, "trashed_memories": 1, "preserved_memories": 3}
    with pytest.raises(NotFound):
        a.memories.get(a.owner_id, unsupported)
    for mid in (supported, edited, locked):
        assert a.memories.get(a.owner_id, mid)["sources"] == [{"source_kind": "event", "source_id": other}]
