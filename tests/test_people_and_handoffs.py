"""Offline integration scenarios for the owner UI, adapters and project MCP tools."""

import json

import pytest

from access_helpers import owner_client
from anima import Anima

H = {"X-Anima-Client": "webui"}


@pytest.fixture()
def setup(tmp_path):
    with Anima.open(tmp_path / "db") as app:
        with owner_client(app, base_url="http://127.0.0.1:8730", headers=H) as client:
            yield app, client


def test_confirmed_ids_and_role_specific_address(setup):
    app, c = setup
    a, b = app.characters.create("甲"), app.characters.create("乙")
    p = c.post("/api/people", json={"name": "本地备注"}).json()
    path = "/api/people/" + p["id"]
    other = c.post("/api/people", json={"name": "同名备忘"}).json()["id"]
    ids = {"qq": "001230", "wechat": "wx_example"}
    for plat, external in ids.items():
        item = {"platform": plat, "external_id": external}
        assert c.post(path + "/accounts", json=item).status_code == 422
        item["confirmed"] = True
        assert c.post(path + "/accounts", json=item).status_code == 201
        assert c.post(f"/api/people/{other}/accounts", json=item).status_code == 409
    assert c.put(path + f"/addresses/{a}", json={"dm": "小竹", "group": "竹同学"}).is_success
    assert c.put(path + f"/addresses/{b}", json={"dm": "林老师"}).is_success
    app.memories.add(app.owner_id, app.characters.get(a)["character_namespace_id"], "屋主私密", visibility="private")

    def preview(sid, plat="qq", audience="dm", external=None):
        body = {
            "sender_platform": plat,
            "sender_external_id": external or ids[plat],
            "audience": audience,
            "message": "早上好",
            "use_llm": False,
        }
        r = c.post(f"/api/souls/{sid}/simulate", json=body)
        assert r.status_code == 200
        assert "屋主私密" not in r.text and "本地备注" not in r.text
        return r.json()["compiled_context"]["text"]

    assert "小竹" in preview(a) and "小竹" in preview(a, "wechat")
    assert "林老师" in preview(b) and "小竹" not in preview(b)
    assert "竹同学" in preview(a, audience="group") and "小竹" not in preview(a, audience="group")
    assert "小竹" not in preview(a, audience="public")
    assert "小竹" not in preview(a, external="1230")
    assert "小竹" not in preview(a, "wechat", external=ids["qq"])
    profiles = c.get("/api/people").json()
    card = next(x for x in profiles if x["id"] == p["id"])
    qq = next(x for x in card["accounts"] if x["platform"] == "qq")
    assert c.delete(f"{path}/accounts/{qq['id']}").is_success
    assert "小竹" not in preview(a) and "小竹" in preview(a, "wechat")


def test_real_time_sender_resolution_and_unknown_user(setup):
    app, c = setup
    agent = app.agents.create("聊天端", share_global=False, platform="qq")["id"]
    token = app.agents.issue_token(agent)["token"]
    headers = {"Authorization": f"Bearer {token}"}
    item = {"platform": "qq", "external_id": "001230", "confirmed": True}
    assert c.post(f"/api/people/{app.owner_id}/accounts", json=item).is_success
    assert c.put(f"/api/people/{app.owner_id}/addresses/{agent}", json={"group": "小周", "dm": "星河"}).is_success
    assert c.get("/api/people", headers=headers).status_code == 403
    body = {"sender_platform": "qq", "sender_external_id": "001230", "audience": "group", "query": "你好"}
    result = c.post("/api/v1/recall", json=body, headers=headers)
    assert result.is_success and "小周" in result.text and "星河" not in result.text and "001230" not in result.text
    assert c.post("/api/v1/recall", json={**body, "sender_external_id": ""}, headers=headers).status_code == 422
    events = {
        "platform": "qq",
        "external_session_id": "chat",
        "events": [
            {"content": "你好", "sender_external_id": "001230"},
            {"content": "再见", "sender_external_id": "unknown"},
        ],
    }
    logged = c.post("/api/v1/events", json=events, headers=headers)
    assert logged.is_success
    senders = {e["content"]: e["sender_principal_id"] for e in app.events.list_events(logged.json()["session_id"])}
    assert senders == {"你好": app.owner_id, "再见": None}


def test_task_dates_archive_reopen_and_local_history(tmp_path):
    path = tmp_path / "tasks"
    with Anima.open(path) as app:
        with owner_client(app, base_url="http://127.0.0.1:8730", headers=H) as c:
            pid = c.post("/api/namespaces/projects", json={"title": "学习计划"}).json()["id"]
            url = f"/api/projects/{pid}/tasks"
            body = {
                "title": "期末考试",
                "start_on": "2027-12-01",
                "due_on": "2027-12-06",
                "progress": 25,
                "stage": "复习",
                "requirements": "章节一至五",
            }
            for bad in ({"due_on": "2027-11-30"}, {"progress": 101}, {"due_on": "2027-02-29"}, {"title": "  "}):
                assert c.post(url, json={**body, **bad}).status_code == 422
            task = c.post(url, json=body).json()
            url += "/" + task["id"]
            updated = c.patch(url, json={"revision": 1, "requirements": "只考章节一至四", "progress": 100})
            assert updated.is_success and updated.json()["completed_at"]
            assert c.patch(url, json={"revision": 1, "progress": 50}).status_code == 409
            assert c.patch(url, json={"revision": 2, "progress": 80}).json()["completed_at"] is None
    with Anima.open(path) as app:
        with owner_client(app, base_url="http://127.0.0.1:8730", headers=H) as c:
            detail = c.get(f"/api/projects/{pid}").json()
            assert detail["tasks"][0]["progress"] == 80
            history = c.get(url + "/history").json()
            assert [h["revision"] for h in history] == [3, 2, 1]
            assert history[-1]["requirements"] == body["requirements"]


def test_codex_claude_handoff_over_mcp(setup):
    app, c = setup
    agents = [app.agents.create(name, share_global=False)["id"] for name in ("Codex", "Claude", "Other")]
    tokens = [app.agents.issue_token(a) for a in agents]
    pid = app.create_project_namespace("工程", agents[:2])["id"]
    task = c.post(f"/api/projects/{pid}/tasks", json={"title": "联调", "requirements": "保留兼容性"}).json()

    def mcp(i, name, **args):
        h = {"Authorization": "Bearer " + tokens[i]["token"]} if i is not None else {}
        response = c.post(
            "/mcp?agent=codex",
            headers=h,
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}},
        )
        return response.json()["result"] if i is not None else response

    assert mcp(None, "get_project", project_id=pid).status_code == 401
    assert mcp(2, "list_projects")["structuredContent"]["projects"] == []
    assert mcp(2, "get_project", project_id=pid)["isError"]
    edit = {
        "project_id": pid,
        "task_id": task["id"],
        "revision": 1,
        "progress": 70,
        "handoff": "已通过本地测试，分支 dev",
        "next_step": "检查移动端",
    }
    assert not mcp(0, "update_project_task", **edit)["isError"]
    read = mcp(1, "get_project", project_id=pid)["structuredContent"]
    assert read["tasks"][0]["next_step"] == "检查移动端"
    assert read["tasks"][0]["author"] == "Codex"
    assert read["tasks"][0]["requirements"] == "保留兼容性"
    assert mcp(1, "update_project_task", **edit)["isError"]
    app.permissions.grant(agents[1], pid, read=True, write=False)
    assert mcp(1, "update_project_task", **{**edit, "revision": 2})["isError"]
    assert not mcp(1, "get_project", project_id=pid)["isError"]
    app.permissions.revoke(agents[1], pid)
    assert mcp(1, "get_project", project_id=pid)["isError"]
    assert "保留兼容性" not in json.dumps(mcp(2, "get_project", project_id=pid), ensure_ascii=False)


def test_upgrade_from_0007_then_backup_and_restore(tmp_path, monkeypatch):
    from anima.core import db
    from anima.core.services.projects import NewTask

    path = tmp_path / "legacy"
    previous = [(n, sql) for n, sql in db._migrations() if n <= 7]
    with monkeypatch.context() as fixture:
        fixture.setattr(db, "_migrations", lambda: previous)
        with Anima.open(path) as old:
            sid = old.characters.create("旧角色")
            ns = old.characters.get(sid)["character_namespace_id"]
            mid = old.memories.add(old.owner_id, ns, "旧库中的记忆")
            old.agents.create("旧应用")
            pid = old.create_project_namespace("旧项目", [sid])["id"]
            assert old.db.query_one("SELECT MAX(version) FROM schema_migrations")[0] == 7

    with Anima.open(path) as upgraded:
        assert upgraded.memories.get(upgraded.owner_id, mid)["content"] == "旧库中的记忆"
        assert [p["id"] for p in upgraded.projects.dashboard()] == [pid]
        tid = upgraded.projects.save(upgraded.owner_id, pid, NewTask(title="整理资料"))["id"]
        p = upgraded.people.save("本地人物")["id"]
        upgraded.people.link(p, "qq", "00123")
        upgraded.people.set_address(p, sid, {"dm": "小雨", "group": "", "public": ""})
        backup = tmp_path / "sample.zip"
        upgraded.archive.export_full_backup(backup)
        upgraded.archive.restore_full_backup(backup, tmp_path / "restored")

    with Anima.open(tmp_path / "restored") as restored:
        assert restored.db.query("PRAGMA foreign_key_check") == []
        assert restored.people.resolve("qq", "00123") == p
        assert restored.people.address(p, sid, "dm") == "小雨"
        assert restored.projects.get(sid, pid)["tasks"][0]["id"] == tid
        assert restored.projects.history(restored.owner_id, pid, tid)[0]["title"] == "整理资料"


def test_concurrent_edits_keep_both_clients_from_overwriting(setup):
    from concurrent.futures import ThreadPoolExecutor

    from anima.core.errors import Conflict
    from anima.core.services.projects import NewTask, TaskPatch

    app, _ = setup
    agents = [app.agents.create(name)["id"] for name in ["Codex", "Claude"]]
    pid = app.create_project_namespace("测试", agents)["id"]
    tid = app.projects.save(app.owner_id, pid, NewTask(title="并发编辑"))["id"]

    def write(agent):
        try:
            return app.projects.save(agent, pid, TaskPatch(revision=1, handoff=agent), tid)["revision"]
        except Conflict:
            return -1

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(write, agents)) == [-1, 2]
    changes = app.projects.history(app.owner_id, pid, tid)
    assert len(changes) == 2
    assert changes[0]["handoff"] == changes[0]["author_id"]


def test_no_auto_person_merge_or_mixed_session_extraction(setup):
    app, c = setup
    sid = app.characters.create("云")
    p1 = app.people.save("同名人物")["id"]
    p2 = app.people.save("同名人物")["id"]
    assert p1 != p2
    link = app.people.link(p1, "wechat", "wx_demo")
    assert app.people.resolve("微信", "wx_demo") == p1
    app.people.unlink(p1, link["id"])
    assert app.people.resolve("wechat", "wx_demo") is None
    app.people.link(p2, "wechat", "wx_demo")
    assert app.people.resolve("wechat", "wx_demo") == p2
    events = {
        "platform": "wechat",
        "external_session_id": "demo",
        "character_id": sid,
        "events": [{"content": "个人演示样本", "sender_external_id": "wx_demo"}],
    }
    res = c.post("/api/v1/events", json=events).json()
    assert res["queued_jobs"] == []
    assert app.events.list_events(res["session_id"])[0]["sender_principal_id"] == p2
    assert app.dreaming.pending_event_stats()["unread_events"] == 0
    assert app.recall_grouped(sid, "个人演示样本", mode="deep")["history"] == []
    assert c.post(f"/api/agents/{p1}/tokens", json={}).status_code in (404, 422)
    assert c.post(f"/api/agents/{app.owner_id}/tokens", json={}).status_code in (404, 422)


def test_local_person_label_does_not_become_a_public_name(setup):
    app, c = setup
    sid = app.agents.create("协作端", share_global=True)["id"]
    local = "只在本地管理界面使用的备注"
    app.people.save(local, app.owner_id)
    pid = app.create_project_namespace("测试工程", [sid])["id"]
    c.post(f"/api/projects/{pid}/tasks", json={"title": "任务"})
    app.memories.add(app.owner_id, app.global_namespace_id, "共享试验记录", visibility="public")
    result = app.recall_grouped(sid, "共享试验记录", audience="public")
    assert len(result["memories"]) == 1
    assert local not in json.dumps(result, ensure_ascii=False)
    assert local not in json.dumps(app.projects.get(sid, pid), ensure_ascii=False)


def test_named_sender_requires_explicit_audience(setup):
    app, c = setup
    sid = app.characters.create("测试伙伴")
    params = {"principal_id": sid, "sender_platform": "wechat", "sender_external_id": "wx_test"}
    assert c.post("/api/v1/recall", json=params).status_code == 422
    assert c.post("/api/v1/recall", json={**params, "audience": "group"}).is_success


def test_one_companion_in_two_apps_hands_over_and_says_where(setup):
    app, c = setup
    sid = app.characters.create("潮汐")
    tokens = [app.agents.issue_token(sid, label=name + " · 本机自动连接")["token"] for name in ("Codex", "Claude Code")]
    pid = app.create_project_namespace("声音地图", [sid])["id"]
    hidden = app.create_project_namespace("只有我看")["id"]
    task = c.post(f"/api/projects/{pid}/tasks", json={"title": "收集雨声", "next_step": "剪前三段", "handoff": "整段交接"}).json()
    c.post(f"/api/projects/{hidden}/tasks", json={"title": "别人看不到"})
    assert task["via"] == ""

    def mcp(token, name, **args):
        return c.post("/mcp", headers={"Authorization": "Bearer " + token}, json={
            "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}).json()["result"]

    # A new conversation already knows what is under way. The handoff itself is read when it is taken over.
    opening = mcp(tokens[0], "get_profile_summary")["structuredContent"]["projects"]
    assert [(p["title"], p["tasks"][0]["next_step"]) for p in opening] == [("声音地图", "剪前三段")]
    assert "整段交接" not in json.dumps(opening, ensure_ascii=False)
    done = mcp(tokens[0], "update_project_task", project_id=pid, task_id=task["id"], revision=1, progress=60, next_step="配字幕")
    assert not done["isError"]
    seen = mcp(tokens[1], "get_profile_summary")["structuredContent"]["projects"][0]["tasks"][0]
    assert (seen["progress"], seen["next_step"], seen["updated_by"]) == (60, "配字幕", "潮汐 · Codex")
    mcp(tokens[1], "update_project_task", project_id=pid, task_id=task["id"], revision=2, progress=100)
    history = c.get(f"/api/projects/{pid}/tasks/{task['id']}/history").json()
    assert [(h["author"], h["via"]) for h in history][:2] == [("潮汐", "Claude Code"), ("潮汐", "Codex")]
    assert "projects" not in mcp(tokens[1], "get_profile_summary")["structuredContent"]
    # An app connected as itself is already the author. Its own name is not said twice.
    own = app.agents.create("Cherry", share_global=False)["id"]
    app.permissions.grant(own, hidden, read=True, write=True)
    token = app.agents.issue_token(own, label="Cherry 实时令牌")["token"]
    other = app.projects.get(app.owner_id, hidden)["tasks"][0]["id"]
    changed = mcp(token, "update_project_task", project_id=hidden, task_id=other, revision=1, progress=5)["structuredContent"]
    assert (changed["author"], changed["via"]) == ("Cherry", "")
