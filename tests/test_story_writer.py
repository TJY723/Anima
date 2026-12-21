"""Owner-only writing using synthetic chats and isolated model transports."""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.relationships import Correction
from anima.core.worker import DreamWorker


def say(a, sid, text, day=1, audience="dm"):
    at = datetime(2025, 4, 1, tzinfo=timezone.utc) + timedelta(days=day)
    a.log_realtime_events(
        platform="chat",
        external_session_id=sid + audience,
        character_id=sid,
        audience=audience,
        events=[EventIn("user", text, at.isoformat(), sender_principal_id=a.owner_id)],
    )


def path(a, sid):
    return f"/api/people/{a.owner_id}/relationships/{sid}/stories"


def preview(c, url, topic=None):
    topic = topic or c.get(url).json()["topic"]
    return c.get(url + "/writer", params={"topic": topic}).raise_for_status().json()


def action(c, url, plan, op="once"):
    return c.post(url + "/writer", json={"action": op, **{k: plan[k] for k in ("token", "topic", "offset", "role")}})


@pytest.fixture()
def scene(tmp_path):
    calls = []
    result = {
        "paragraphs": [{"text": "你说收帆，我把没讲完的话先留到下一次。", "sources": [1, 2]}],
        "metaphors": [{"phrase": "累了", "meaning": "想为自己留一点安静的时间", "source": 2}],
    }

    def request(req):
        data = json.loads(req.content)
        calls.append((str(req.url), data))
        raw = json.dumps(result, ensure_ascii=False)
        if req.url.path.endswith("/api/chat"):
            return httpx.Response(200, json={"message": {"content": raw}})
        return httpx.Response(200, json={"choices": [{"message": {"content": raw}}]})

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        sid = a.characters.create(
            "晨雾",
            persona={"personality": "温柔", "speaking_style": "偶尔用短句", "system_prompt": "不该发送的系统内容"},
        )
        a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice={"tone": "calm", "avoid": ["无所谓"]}))
        say(a, sid, "我说收帆，意思是先停下来整理思路。")
        say(a, sid, "有些累了，收帆吧。", 2)
        target = a.gateway.create_provider("测试模型", "openai_compatible", "https://mock.invalid/v1")
        a.gateway.set_role("chat", target["id"], "model-a")
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:
            yield a, c, sid, path(a, sid), calls, result


def test_exact_preview_distinct_voices_traceable_evidence_and_no_recall(scene):
    a, c, sid, url, calls, result = scene
    other = a.characters.create("星光", persona={"speaking_style": "俏皮，爱用反问"})
    say(a, other, "我说收帆，意思是去花园看星星。")
    say(a, other, "今晚又该收帆了。", 2)
    say(a, sid, "群聊里说收帆。", 3, "group")
    project = a.create_project_namespace("共用计划", [sid, other])["id"]
    a.memories.add(a.owner_id, project, "项目中收帆的含义。")
    a.memories.add(a.owner_id, a.global_namespace_id, "公用收帆")
    plan = preview(c, url)
    assert plan["draft"] is None and not plan["automatic"] and not calls
    assert action(c, path(a, other), plan).status_code in {404, 409}
    assert not calls
    reply = action(c, url, plan).raise_for_status().json()
    assert reply["draft"]["paragraphs"] == result["paragraphs"]
    assert reply["draft"]["metaphors"] == result["metaphors"]
    assert action(c, url, plan).status_code == 409
    assert len(calls) == 1
    actual = json.loads(calls[0][1]["messages"][1]["content"])
    assert actual == plan["material"]
    assert all(val in str(actual) for val in ("短句", "温柔", "无所谓", "先停下来整理思路", "收帆"))
    assert not any(val in str(actual) for val in ("系统内容", "群聊", "看星星", "公用", "项目中", sid, a.owner_id))
    assert a.gateway.list_egress()[0]["purpose"] == "story_write"
    assert "留到下一次" not in str(a.gateway.list_egress())
    assert "留到下一次" not in a.relationships.hint(a.owner_id, sid, "收帆")
    second = preview(c, path(a, other))
    assert second["draft"] is None and "俏皮" in str(second["material"])
    assert "先停下来" not in str(second["material"])
    assert not c.get(
        url + "/writer", params={"topic": plan["topic"]}, headers={"Authorization": "Bearer invalid"}
    ).is_success


def test_withdraw_correction_and_model_replacement_invalidate_confirmation(scene):
    a, c, sid, url, calls, _ = scene
    plan = preview(c, url)
    a.gateway.set_role("chat", None)
    assert not action(c, url, plan).is_success and not calls
    assert preview(c, url)["target"] is None
    local = a.gateway.create_provider("本地", "ollama", "http://127.0.0.1:11434")
    a.gateway.set_role("extraction", local["id"], "local")
    reply = action(c, url, preview(c, url)).raise_for_status().json()
    assert calls[0][0].endswith("/api/chat") and reply["draft"]
    first = c.get(url).json()["paragraphs"][0][0]
    change = {
        "action": "correct",
        "id": first["id"],
        "version": first["version"],
        "text": "我说收帆，意思是换个话题。",
        "topic": "「收帆」",
    }
    c.patch(url, json=change).raise_for_status()
    revised = preview(c, url)
    assert revised["draft"] is None
    assert "换个话题" in str(revised["material"]) and "整理思路" not in str(revised["material"])
    assert not action(c, url, reply).is_success
    action(c, url, revised).raise_for_status()
    a.relationships.edit(a.owner_id, sid, Correction(revision=1, source_id=first["id"], excluded=True))
    assert not a.db.query("SELECT * FROM story_drafts")
    assert len(calls) == 2


def test_opt_in_auto_updates_only_same_topic_and_voice_then_stops(scene):
    a, c, sid, url, calls, _ = scene
    worker = DreamWorker(a)

    def tick():
        with a.db.tx() as conn:
            conn.execute("UPDATE story_grants SET check_after=0")
        worker._tick()

    tick()
    assert not calls
    reply = action(c, url, preview(c, url), "auto").raise_for_status().json()
    assert reply["automatic"] and len(calls) == 1
    tick()
    say(a, sid, "我的相机到了。", 3)
    tick()
    assert len(calls) == 1
    a.gateway.update_policy({"paused": True})
    say(a, sid, "收帆，先别问了。", 4)
    tick()
    assert len(calls) == 1
    a.gateway.update_policy({"paused": False})
    tick()
    assert len(calls) == 2 and "先别问了" in str(json.loads(calls[-1][1]["messages"][1]["content"]))
    tick()
    assert len(calls) == 2
    a.gateway.set_role("chat", a.gateway.get_role("chat")["provider_id"], "redirect")
    say(a, sid, "先收帆，我去想想。", 5)
    tick()
    assert len(calls) == 2
    state = preview(c, url)
    assert not state["automatic"] and state["notice"]
    again = action(c, url, state, "auto").raise_for_status().json()
    stopped = action(c, url, again, "stop").raise_for_status().json()
    assert not stopped["automatic"]
    say(a, sid, "又要收帆了。", 6)
    tick()
    assert len(calls) == 3


@pytest.mark.parametrize(
    "bad",
    [
        {"paragraphs": [{"text": "我的回忆中没有这样的依据。", "sources": [99]}]},
        {"paragraphs": [{"text": "我说收帆，意思是先停下来整理思路。", "sources": [1]}]},
        {"metaphors": [{"phrase": "根本没出现过", "meaning": "猜测", "source": 1}]},
    ],
)
def test_reject_invalid_model_evidence_or_copied_transcript(scene, bad):
    a, c, sid, url, calls, result = scene
    result.update(bad)
    assert action(c, url, preview(c, url), "auto").status_code == 502
    assert not preview(c, url)["draft"] and len(calls) == 1
    assert not a.db.query("SELECT * FROM story_grants")


def test_confirmed_phrase_invalidates_draft_and_overrides_speculation(scene):
    a, c, sid, url, calls, result = scene
    result["metaphors"].append({"phrase": "收帆", "meaning": "拒绝再见面", "source": 2})
    reply = action(c, url, preview(c, url)).raise_for_status().json()
    assert [m["phrase"] for m in reply["draft"]["metaphors"]] == ["累了"]
    row = reply["sources"][1]
    correction = {
        **row,
        "action": "correct",
        "text": "有些累了，收帆吧。",
        "phrase": "累了",
        "interpretation": "我想有一点独处的时间",
    }
    assert c.patch(url, json={**correction, "phrase": "夏天"}).status_code == 422
    c.patch(url, json=correction).raise_for_status()
    plan = preview(c, url)
    assert not plan["draft"] and not a.db.query("SELECT * FROM story_drafts")
    assert "独处" in str(plan["material"]["confirmed"])
    assert "独处" not in c.get(url + "/" + row["id"]).json()["original"]
    new = action(c, url, plan).raise_for_status().json()
    assert not new["draft"]["metaphors"]
    assert len(calls) == 2


def test_pause_revoke_and_no_old_grants_after_restore(scene, tmp_path):
    a, c, sid, url, calls, result = scene
    action(c, url, preview(c, url), "auto").raise_for_status()
    z = tmp_path / "synthetic.zip"
    a.archive.export_full_backup(z)
    dest = tmp_path / "copy"
    a.archive.restore_full_backup(z, dest)
    with Anima.open(dest, secret_store=MemorySecretStore()) as copy:
        assert not copy.db.query("SELECT * FROM story_grants")
        assert copy.db.query("SELECT * FROM story_drafts")
    a.relationships.edit(a.owner_id, sid, Correction(revision=1, paused=True))
    assert action(c, url, preview(c, url)).status_code == 422
    assert c.post(url + "/stop-writing").json() == {"stopped": 1}
    assert not preview(c, url)["automatic"]
    assert len(calls) == 1


def test_new_metaphor_without_a_keyword_requires_individual_approval(scene):
    a, c, sid, url, calls, result = scene
    say(a, sid, "我今天好像一间没开灯的屋子。", 7)
    chapter = next(ch for ch in c.get(url).json()["chapters"] if ch["title"] == "未归类的心事")
    plan = preview(c, url, chapter["id"])
    assert plan["mixed"] and "没开灯" in str(plan["material"])
    assert action(c, url, plan, "auto").status_code == 422 and not calls
    result.update(
        paragraphs=[{"text": "你提到一间暗着的屋子，我还不确定你想让我怎么陪你。", "sources": [1]}],
        metaphors=[{"phrase": "没开灯", "meaning": "也许是提不起劲", "source": 1}],
    )
    assert action(c, url, plan).is_success and len(calls) == 1


def test_withdrawal_in_flight_discards_response_and_does_not_retry(scene, monkeypatch):
    a, c, sid, url, calls, result = scene
    plan = preview(c, url)
    original = a.gateway.chat

    def change(*args, **kwargs):
        response = original(*args, **kwargs)
        a.relationships.edit(a.owner_id, sid, Correction(revision=1, source_id=plan["sources"][1]["id"], excluded=True))
        return response

    monkeypatch.setattr(a.gateway, "chat", change)
    assert action(c, url, plan, "auto").status_code == 409
    assert not a.db.query("SELECT * FROM story_drafts") and not a.db.query("SELECT * FROM story_grants")
    assert len(calls) == 1
