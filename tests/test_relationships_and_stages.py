"""Acceptance scenarios for private observations, editing and project stages."""

import pytest

from access_helpers import owner_client
from anima import Anima


@pytest.fixture
def local(tmp_path):
    with Anima.open(tmp_path / "sample") as a:
        with owner_client(a, base_url="http://127.0.0.1:8730", headers={"X-Anima-Client": "webui"}) as c:
            yield a, c


def relation(person, soul):
    return f"/api/people/{person}/relationships/{soul}"


def log(c, sid, text, sender="001", platform="qq", audience="dm", **extra):
    event = {"content": text, "sender_external_id": sender, **extra}
    body = {
        "platform": platform,
        "external_session_id": "dialogue-" + sid + sender,
        "character_id": sid,
        "events": [event],
    }
    if audience:
        body["audience"] = audience
    res = c.post("/api/v1/events", json=body)
    assert res.status_code == 201
    return res.json()


def test_gradual_learning_across_accounts_and_no_private_bleed(local):
    a, c = local
    x, y = a.characters.create("甲"), a.characters.create("乙")
    p = a.people.save("私有备注")["id"]
    q = a.people.save("同名")["id"]
    a.people.link(p, "qq", "001")
    wx = a.people.link(p, "wechat", "wx")
    a.people.link(q, "qq", "002")
    path = relation(p, x)
    assert c.get(path).status_code == 200
    assert log(c, x, "请先说结论", external_event_id="abc")["inserted"] == 1
    assert log(c, x, "请先说结论", external_event_id="abc")["duplicates"] == 1
    log(c, x, "直接给答案", role="assistant")
    log(c, x, "请直接给答案", audience="group")
    log(c, x, "麻烦你先说结论", audience="public")
    log(c, x, "这次直接给答案", audience=None)
    log(c, x, "请先说结论", sender="unbound")
    assert c.get(path).json()["messages"] == 1
    assert not c.get(path).json()["automatic"]["impression"]
    log(c, x, "样本私语，直接给答案", "wx", "wechat")
    row = c.get(path).json()
    assert row["messages"] == 2 and len(row["evidence"]) == 2
    assert "结论" in row["automatic"]["impression"]
    for soul, user in [(y, "001"), (x, "002")]:
        log(c, soul, "先听我说完", user)
        log(c, soul, "我想先说完", user)
    assert "听" in c.get(relation(p, y)).json()["automatic"]["attitude"]
    assert "听" in c.get(relation(q, x)).json()["automatic"]["attitude"]

    def context(soul=x, sender="001", scene="dm", platform="qq"):
        response = a.recall_grouped(soul, "你好", sender_platform=platform, sender_external_id=sender, audience=scene)
        text = response["compiled_context"]["text"]
        assert "私有备注" not in text and "样本私语" not in text and "001" not in text
        return text

    assert "结论" in context() and "结论" in context(sender="wx", platform="wechat")
    assert "结论" not in context(y) and "结论" not in context(sender="002")
    for audience in ("group", "public"):
        assert "结论" not in context(scene=audience)
    assert "结论" not in context(sender="unknown")
    a.people.unlink(p, wx["id"])
    assert "结论" not in context(sender="wx", platform="wechat")
    assert "结论" in context()


def test_override_pause_revert_ignore_and_access(local):
    a, c = local
    x = a.characters.create("甲")
    p = a.people.save("A")["id"]
    a.people.link(p, "qq", "001")
    path = relation(p, x)
    assert c.get(relation(x, p)).status_code == 404
    for text in ("请先说结论", "请直接给答案"):
        log(c, x, text)
    res = c.get(path).json()
    agent = a.agents.create("外部")["id"]
    token = {"Authorization": "Bearer " + a.agents.issue_token(agent)["token"]}
    assert c.get(path, headers=token).status_code == 403
    assert c.patch(path, headers=token, json={"revision": 0, "paused": True}).status_code == 403

    def change(previous, **fields):
        r = c.patch(path, json={"revision": previous["revision"], **fields})
        assert r.status_code == 200, r.text
        return r.json()

    source = res["evidence"][0]["id"]
    ignored = change(res, source_id=source, excluded=True)
    assert not ignored["automatic"]["impression"] and ignored["evidence"][0]["excluded"]
    assert (
        c.patch(relation(a.owner_id, x), json={"revision": 0, "source_id": source, "excluded": True}).status_code == 404
    )
    restored = change(ignored, source_id=source, excluded=False)
    assert restored["automatic"] == res["automatic"]
    edited = change(restored, attitude="先认真看看，再一起改。", paused=True)
    assert edited["manual"]["impression"] is None
    assert c.patch(path, json={"revision": restored["revision"], "attitude": "过期"}).status_code == 409
    log(c, x, "一步一步讲")
    assert c.get(path).json()["messages"] == 2
    change(edited, paused=False)
    log(c, x, "这次请一步一步说")
    log(c, x, "请详细解释")
    current = c.get(path).json()
    assert "过程" in current["automatic"]["impression"]
    assert "再一起改" in current["manual"]["attitude"]

    def recall():
        return a.recall_grouped(x, "", sender_platform="qq", sender_external_id="001")["compiled_context"]["text"]

    assert "再一起改" in recall()
    change(current, attitude=None)
    assert "再一起改" not in recall() and "过程" in recall()


def test_owner_playground_excludes_previews_and_groups(local):
    a, c = local
    sid = a.characters.create("测试")
    url = relation(a.owner_id, sid)
    for audience, commit in [("group", True), ("dm", False), ("dm", True)]:
        for text in ("我想先说完", "请听我说完"):
            a.simulate_soul_turn(sid, text, audience=audience, mode="eco", commit_turn=commit, use_llm=False)
        expected = 2 if audience == "dm" and commit else 0
        assert c.get(url).json()["messages"] == expected
    rec = a.recall_grouped(sid, "", audience="dm")
    assert any(s["id"] == "relationship" for s in rec["compiled_context"]["sections"])
    assert all(
        s["id"] != "relationship" for s in a.recall_grouped(sid, "", audience="group")["compiled_context"]["sections"]
    )


STEPS = [{"name": "开始", "on": "2028-02-29"}, {"name": "复习"}, {"name": "考试", "on": "2028-03-08"}]


def test_project_path_validation_and_conflicts(local):
    a, c = local
    pid = a.create_project_namespace("学习", [])["id"]
    path = f"/api/projects/{pid}"
    task = c.post(path + "/tasks", json={"title": "测验", "progress": 20, "stage": "打基础"}).json()
    assert c.get(path).json()["plan"] is None
    body = {"revision": 0, "steps": STEPS, "current": 1}
    for invalid in [
        {"current": 3},
        {"current": True},
        {"steps": STEPS[:1]},
        {"steps": [*STEPS, STEPS[0]]},
        {"steps": [STEPS[0], {"name": "  "}]},
        {"steps": [STEPS[0], {"name": "测验", "on": "2028-02-28"}]},
        {"steps": [STEPS[0], {"name": "测验", "on": "2029-02-29"}]},
    ]:
        assert c.put(path + "/plan", json={**body, **invalid}).status_code == 422
    assert c.put(path + "/plan", json=body).json()["revision"] == 1
    assert c.put(path + "/plan", json=body).status_code == 409
    assert c.put(path + "/plan", json={**body, "revision": 1, "current": 2}).json()["current"] == 2
    detail = c.get(path).json()
    assert detail["tasks"][0] == task
    assert c.get("/api/projects?include_tasks=true").json()[0]["plan"] == detail["plan"]
    assert [r["current"] for r in c.get(path + "/plan/history").json()] == [2, 1]


def test_credentialed_mcp_observation_and_project_read(local):
    a, c = local
    codex = a.agents.create("Codex", slug="codex", share_global=False)["id"]
    pid = a.create_project_namespace("协作", [codex])["id"]
    assert c.put(f"/api/projects/{pid}/plan", json={"steps": STEPS, "current": 1, "revision": 0}).is_success
    token = a.agents.issue_token(codex)["token"]

    def tool(name, trusted=True, **args):
        headers = {"Authorization": "Bearer " + token} if trusted else {}
        response = c.post(
            "/mcp?agent=codex",
            headers=headers,
            json={"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {"name": name, "arguments": args}},
        )
        return response.json()["result"] if trusted else response

    read = tool("get_project", project_id=pid)["structuredContent"]
    assert read["plan"]["steps"][read["plan"]["current"]]["name"] == "复习"
    assert tool("get_project", False, project_id=pid).status_code == 401
    for i, (trusted, placement) in enumerate([(False, "dm"), (True, "group"), (True, "dm")]):
        result = tool(
            "log_conversation",
            trusted,
            audience=placement,
            session_key=f"demo-{i}",
            messages=[
                {"role": "user", "content": "先听我说完"},
                {"role": "user", "content": "我想先说完"},
                {"role": "assistant", "content": "你可以先说重点"},
            ],
        )
        if trusted:
            assert not result["isError"]
        else:
            assert result.status_code == 401
        data = c.get(relation(a.owner_id, codex)).json()
        assert data["messages"] == (2 if i == 2 else 0)
    assert "耐心听" in tool("recall_memory", query="", mode="eco")["structuredContent"]["compiled_context"]["text"]
    denied = tool("recall_memory", False, query="", mode="eco")
    assert denied.status_code == 401 and "耐心听" not in denied.text
    assert (
        "耐心听"
        not in tool("recall_memory", query="", mode="eco", audience="group")["structuredContent"]["compiled_context"][
            "text"
        ]
    )
    a.permissions.revoke(codex, pid)
    assert tool("get_project", project_id=pid)["isError"]


def test_upgrade_0008_reopen_and_restore(tmp_path, monkeypatch):
    from anima.core import db
    from anima.core.services.projects import PlanEdit
    from anima.core.services.relationships import Correction

    path = tmp_path / "v8"
    previous = [v for v in db._migrations() if v[0] <= 8]
    with monkeypatch.context() as fixture:
        fixture.setattr(db, "_migrations", lambda: previous)
        with Anima.open(path) as a:
            sid = a.characters.create("演示角色")
            pid = a.create_project_namespace("开发", [])["id"]
            with a.db.tx() as c:  # As that version wrote it.
                c.execute("INSERT INTO project_task_versions(project_id,task_id,revision,title,stage,requirements,handoff,next_step,"
                          "progress,author_id,updated_at) VALUES (?,'tsk_old',1,'联调','接入','','','',30,?,'2026-01-01T00:00:00+00:00')",
                          (pid, a.owner_id))
            a.people.link(a.owner_id, "qq", "0123")
    with Anima.open(path) as a:
        [task] = a.projects.get(a.owner_id, pid)["tasks"]
        assert task["progress"] == 30 and task["via"] == ""
        assert a.people.resolve("qq", "0123") == a.owner_id
        for text in ("先说结论", "先给结论"):
            a.simulate_soul_turn(sid, text, mode="eco", commit_turn=True, use_llm=False)
        a.relationships.edit(a.owner_id, sid, Correction(revision=0, attitude="按进度复盘"))
        a.projects.save_plan(a.owner_id, pid, PlanEdit(revision=0, current=1, steps=STEPS))
        archive = tmp_path / "test.zip"
        a.archive.export_full_backup(archive)
        a.archive.restore_full_backup(archive, tmp_path / "backup")
    with Anima.open(tmp_path / "backup") as a:
        assert not a.db.query("PRAGMA foreign_key_check")
        assert a.projects.get(a.owner_id, pid)["plan"]["current"] == 1
        data = a.relationships.get(a.owner_id, sid)
        assert data["manual"]["attitude"] == "按进度复盘" and "结论" in data["automatic"]["impression"]
        assert len(data["evidence"]) == 2


def test_bound_group_cannot_become_private_by_omission_or_conflict(local):
    a, c = local
    sid = a.characters.create("时间线")
    a.souls.bind_channel(sid, "qq", "shared", "已确认为群聊", audience="group")
    p = a.people.save("小雨")["id"]
    a.people.link(p, "qq", "111")
    for i in range(2):
        body = {
            "character_id": sid,
            "platform": "qq",
            "external_session_id": "mixed",
            "channel_key": "shared",
            "events": [{"sender_external_id": "111", "content": "请说重点" + str(i)}],
        }
        if i:
            body["audience"] = "dm"
        assert c.post("/api/v1/events", json=body).is_success
    assert a.souls.list_channels(sid)[0]["audience"] == "group"
    assert a.relationships.get(p, sid)["messages"] == 0
    body.pop("channel_key")
    body["events"][0]["content"] = "我想先听重点"
    body["events"].append({"sender_external_id": "unknown", "content": "给我说重点"})
    assert c.post("/api/v1/events", json=body).is_success
    assert a.relationships.get(p, sid)["messages"] == 0
