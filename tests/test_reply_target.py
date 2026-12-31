"""A spoken or typed turn must not follow an unseen change of chat destination."""

import pytest

from access_helpers import owner_client
from anima.core.services.manner import HabitsIn
from test_model_habits import OWN
from test_model_habits import s as s


def replace_binding(a):
    other = a.gateway.create_provider("备用", "openai_compatible", "https://new.invalid/v1")["id"]
    a.gateway.set_role("chat", other, "deepseek-chat")


def test_a_change_during_recall_must_not_redirect_the_message(s, monkeypatch):
    before = s.recall.recall

    def switch(*args, **kwargs):
        result = before(*args, **kwargs)
        replace_binding(s)
        return result

    monkeypatch.setattr(s.recall, "recall", switch)
    result = s.simulate_soul_turn(s.one, "语音识别的内容", commit_turn=True)
    assert s.calls == [], "A new provider received the turn before it was confirmed"
    assert result["saved"] is None
    assert not s.talk.page(s.one, "dm")["lines"]
    assert any("模型回复" in note and "核对" in note for note in result["meta"]["notes"])


def test_recheck_immediately_before_sending_never_orphans_a_local_reminder(s, monkeypatch):
    chat = s.gateway.chat

    def switch(*args, **kwargs):
        replace_binding(s)
        return chat(*args, **kwargs)

    monkeypatch.setattr(s.gateway, "chat", switch)
    result = s.simulate_soul_turn(s.one, "明天下午三点提醒我交房租", commit_turn=True, turn="lease-001", tz=480)
    assert not s.calls
    assert result["generated_by"] == "dry_run"
    made = s.db.query("SELECT id FROM reminders WHERE source_key=?", (f"talk:{s.one}:lease-001",))
    assert len(made) == 1 and result["saved"]["mine"] and result["reminders"]
    monkeypatch.setattr(s.gateway, "chat", chat)
    retry = s.simulate_soul_turn(s.one, "明天下午三点提醒我交房租", commit_turn=True, turn="lease-001", tz=480)
    assert result["saved"]["mine"] == retry["saved"]["mine"]
    assert [row["id"] for row in retry["reminders"]] == [made[0]["id"]]
    assert len(s.calls) == 1


@pytest.mark.parametrize("review", [True, False])
def test_late_change_never_redirects_a_fact_check_or_style_rewrite(s, monkeypatch, review):
    s.manner.set_habits(HabitsIn(model="deepseek-chat", plain=["purple"], mend="model"))
    if review:
        message = "还记得我们第一次见面在哪里吗？"
        s.say[:] = ["记不清了，但我们在青岛的咖啡馆。", "记不清了。"]
    else:
        message = "今天有点累"
        s.say[:] = ["空气仿佛凝固了，今天早点睡吧。", "屋里很静，今天早点睡吧。"]
    chat = s.gateway.chat
    attempts = []

    def after(*args, **kwargs):
        attempts.append(kwargs.get("purpose"))
        result = chat(*args, **kwargs)
        if len(attempts) == 1:
            replace_binding(s)
        return result

    monkeypatch.setattr(s.gateway, "chat", after)
    result = s.simulate_soul_turn(s.one, message, commit_turn=True)
    assert len(s.calls) == 1, "A second request must not go to the replacement model"
    assert "青岛" not in result["reply"] and "屋里很静" not in result["reply"]


@pytest.mark.parametrize("role", ["chat", "extraction"])
def test_page_binding_expires_before_submission_and_older_clients_can_still_chat(s, role):
    if role == "extraction":
        s.gateway.set_role("chat", None)
        s.gateway.set_role(role, s.provider, "deepseek-chat")
    with owner_client(s, **OWN) as client:
        url = f"/api/souls/{s.one}/simulate"
        old = client.get("/api/models/config").raise_for_status().json()["reply_target"]
        assert old == s.life.pen.key(s.life.pen.target())
        body = {"message": "只给刚刚核对的模型", "use_llm": True, "commit_turn": True}
        replace_binding(s)
        refused = client.post(url, json={**body, "reply_target": old})
        assert refused.status_code == 409 and s.calls == []
        assert not s.talk.page(s.one, "dm")["lines"]
        fresh = client.get("/api/models/config").json()["reply_target"]
        assert fresh != old
        assert client.post(url, json={**body, "reply_target": fresh}).raise_for_status().json()["saved"]
        assert client.post(url, json=body).raise_for_status().json()["saved"]
        assert len(s.calls) == 2
