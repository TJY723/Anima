"""Exercise owner approvals and the real DeepSeek Harness HTTP boundaries."""

import hashlib
from concurrent.futures import ThreadPoolExecutor

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.relationships import Correction
from anima.core.services.voice import Voice

MANAGE = "/api/dsh/links"
EXCHANGE = "/api/access/dsh"
API = "/api/v1/dsh/"
WORKSPACE = hashlib.sha256(b"local-test-only").hexdigest()
QUERY = {"workspace": WORKSPACE, "message": "还记得我的茶吗？"}
TURN = {**QUERY, "session": "a" * 64, "message_id": "b" * 64}


@pytest.fixture()
def scene(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:
            sid = a.characters.create(
                "潮汐",
                share_global=True,
                persona={
                    "personality": "直率",
                    "speaking_style": "简明",
                    "system_prompt": "PRIVATE-INSTRUCTION",
                },
            )
            a.people.set_address(a.owner_id, sid, {"dm": "探险家", "group": "", "public": ""})
            a.relationships.edit(a.owner_id, sid, Correction(revision=0, voice=Voice(tone="frank")))
            a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "茉莉花茶", pinned=True)
            a.memories.add(a.owner_id, a.global_namespace_id, "全局茶叶", pinned=True)
            other = a.characters.create("天光")
            a.memories.add(a.owner_id, a.characters.get(other)["character_namespace_id"], "其他角色的茶", pinned=True)
            yield a, c, sid


def auth(token):
    return {"Authorization": "Bearer " + token}


def grant(c, sid, **opts):
    res = c.post(MANAGE, json={"soul_id": sid, **opts})
    assert res.status_code == 201, res.status_code
    data = res.json()
    assert data["token"].startswith("adp_") and data["expires_in"] == 300
    return data


def exchange(c, code, workspace=WORKSPACE):
    return c.post(EXCHANGE, json={"workspace": workspace}, headers={"X-Anima-Pairing": code})


def connect(c, sid, **opts):
    data = grant(c, sid, **opts)
    result = exchange(c, data["token"]).raise_for_status().json()
    return data["id"], result["token"]


def test_default_pair_is_single_use_read_only_and_cannot_change_personality(scene):
    a, c, sid = scene
    minted = grant(c, sid)
    code = minted["token"]
    assert c.get(MANAGE).json()[0]["state"] == "pending"
    assert c.get("/api/overview", headers=auth(code)).status_code in (401, 403)
    assert exchange(c, code, "private/workspace").status_code == 422
    assert not a.agents.verify_token(code)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: exchange(c, code), range(2)))
    assert sorted(r.status_code for r in results) == [200, 401]
    key = next(r.json()["token"] for r in results if r.is_success)
    assert key.startswith("adh_") and not a.agents.verify_token(key)
    assert exchange(c, code).status_code == 401
    h = auth(key)
    for method, path in (
        ("GET", MANAGE),
        ("GET", "/api/overview"),
        ("POST", "/mcp"),
        ("POST", "/api/v1/events"),
        ("GET", "/api/v1/astrbot/status"),
        ("POST", "/api/v1/remember"),
        ("POST", "/api/v1/recall"),
        ("POST", "/api/access/login"),
    ):
        assert c.request(method, path, headers=h).status_code in (401, 403)
    for header in (
        {},
        auth(code),
        auth(a.agents.issue_token(sid)["token"]),
        auth(a.agents.issue_token(sid, purpose="astrbot")["token"]),
    ):
        assert c.post(API + "recall", json=QUERY, headers=header).status_code in (401, 403)
    forbidden = ["其他角色", "全局茶叶", "PRIVATE-", sid, WORKSPACE, key, code]
    status = c.post(API + "status", json={"workspace": WORKSPACE}, headers=h).raise_for_status().json()
    assert status == {"role": "潮汐", "mode": "memory", "write": False, "include_global": False}
    text = c.post(API + "recall", json=QUERY, headers=h).raise_for_status().json()["context"]
    assert "茉莉花茶" in text
    assert not any(s in text for s in [*forbidden, "探险家", "潮汐", "直率", "说话方式", "坦率"])
    assert c.post(API + "capture", json=TURN, headers=h).status_code == 403
    assert not a.db.query("SELECT * FROM raw_events")
    links = c.get(MANAGE).json()
    assert links[0]["state"] == "paired" and links[0]["last_recall_at"]
    assert not any(s in str(links) for s in [code, key, WORKSPACE, "茉莉花茶"])
    assert c.delete("/api/tokens/" + minted["id"]).is_success
    assert c.post(API + "recall", json=QUERY, headers=h).status_code == 401
    assert not c.get(MANAGE).json()


def test_routing_and_private_content_are_rechecked_on_every_request(scene):
    a, c, sid = scene
    _, token = connect(c, sid, mode="soul", write=True, include_global=True)
    h = auth(token)
    for path, data in [("status", {}), ("recall", QUERY), ("capture", TURN), ("disconnect", {})]:
        assert c.post(API + path, json={**data, "workspace": "1" * 64}, headers=h).status_code == 403
    for key in ("reply", "messages", "audience", "soul_id", "file", "person_id", "cwd"):
        assert c.post(API + "capture", json={**TURN, key: "NO"}, headers=h).status_code == 422
    for prompt in [
        "请不要记住这件事",
        "do not save this",
        "token=abcdefgh123456789",
        "adp_" + "z" * 32,
        chr(96) * 3 + "js\nmain()\n",
        "C:\\Users\\Example\\secrets.env",
        "我的验证码有六位",
    ]:
        for endpoint, base in (("capture", TURN), ("recall", QUERY)):
            assert c.post(API + endpoint, json={**base, "message": prompt}, headers=h).status_code in (403, 422)
    assert not a.db.query("SELECT * FROM raw_events")
    text = c.post(API + "recall", json=QUERY, headers=h).raise_for_status().json()["context"]
    assert all(s in text for s in ["潮汐", "直率", "茉莉花茶", "全局茶叶", "探险家"])
    assert not any(s in text for s in ["其他角色", "PRIVATE-INSTRUCTION", sid, token])
    a.permissions.revoke(sid, a.global_namespace_id)
    assert "全局茶叶" not in c.post(API + "recall", json=QUERY, headers=h).raise_for_status().json()["context"]
    a.permissions.revoke(sid, a.characters.get(sid)["character_namespace_id"])
    for path, data in (("recall", QUERY), ("capture", TURN)):
        assert c.post(API + path, json=data, headers=h).status_code == 403
    assert c.post(API + "disconnect", json={"workspace": WORKSPACE}, headers=h).is_success
    assert not c.get(MANAGE).json()


def test_capture_is_attributed_idempotent_and_never_queues_a_second_model(scene):
    a, c, sid = scene
    _, token = connect(c, sid, mode="soul", write=True)
    h = auth(token)
    for duplicate in [False, True]:
        r = c.post(API + "capture", json={**TURN, "message": "昨天我又失眠了。"}, headers=h)
        assert r.status_code == 201
        assert r.json() == {"inserted": int(not duplicate), "duplicates": int(duplicate), "remembered": False}
    state = a.relationships.get(a.owner_id, sid)
    assert state["feelings"]["mood"] == "挂念" and state["messages"] == 1
    assert state["feelings"]["timeline"][0]["excerpt"] == "昨天我又失眠了。"
    row = a.db.query_one("SELECT * FROM raw_events")
    assert row["sender_principal_id"] == a.owner_id and row["role"] == "user" and row["platform"] == "dsh"
    assert TURN["message_id"] not in row["external_event_id"]
    assert not a.db.query("SELECT * FROM jobs")
    assert a.dreaming.pending_event_stats()["unread_events"] == 0
    assert not a.dreaming.enqueue_sessions([row["session_id"]])
    assert not a.db.query("SELECT * FROM jobs")
    assert not a.gateway.list_egress()
    assert c.post(API + "disconnect", json={"workspace": WORKSPACE}, headers=h).is_success
    assert c.post(API + "capture", json=TURN, headers=h).status_code == 401


def test_explicit_memory_is_immediate_local_editable_and_scoped(scene):
    a, c, sid = scene
    _, token = connect(c, sid, write=True)
    h = auth(token)
    ordinary = c.post(API + "capture", json=TURN, headers=h).raise_for_status().json()
    assert ordinary["inserted"] == 0 and not ordinary["remembered"]
    assert not a.db.query("SELECT * FROM raw_events")
    data = {**TURN, "message": "请记住：我喝茶只选乌龙茶。"}
    for duplicate in [False, True]:
        res = c.post(API + "capture", json=data, headers=h).raise_for_status().json()
        assert res["remembered"] is not duplicate and res["duplicates"] == int(duplicate)
    assert not a.relationships.get(a.owner_id, sid)["messages"]
    mems = a.db.query("SELECT * FROM memories WHERE content LIKE '%乌龙茶%'")
    assert len(mems) == 1 and mems[0]["namespace_id"] == a.characters.get(sid)["character_namespace_id"]
    assert mems[0]["visibility"] == "private" and mems[0]["source_platform"] == "dsh"
    assert not mems[0]["pinned"] and mems[0]["content"] == "我喝茶只选乌龙茶。"
    res = c.post(API + "recall", json={**QUERY, "message": "我喝茶只选乌龙茶"}, headers=h)
    assert "乌龙茶" in res.raise_for_status().json()["context"]
    assert not a.gateway.list_egress()


def test_invalid_expired_or_disabled_grants_fail_closed(scene):
    a, c, sid = scene
    for opt in ({"mode": "app"}, {"write": "true"}, {"account_id": a.owner_id}, {"label": "x\ny"}):
        assert c.post(MANAGE, json={"soul_id": sid, **opt}).status_code == 422
    assert c.post(MANAGE, json={"soul_id": a.owner_id}).status_code == 404
    old = grant(c, sid)
    with a.db.tx() as tx:
        tx.execute("UPDATE app_tokens SET created_at='2000-01-01T00:00:00Z' WHERE id=?", (old["id"],))
    assert exchange(c, old["token"]).status_code == 401
    assert c.get(MANAGE).json()[0]["state"] == "expired"
    pending = grant(c, sid)
    with a.db.tx() as tx:
        tx.execute("UPDATE principals SET archived_at='2000-01-01T00:00:00Z' WHERE id=?", (sid,))
    assert exchange(c, pending["token"]).status_code == 401
    assert not c.get(MANAGE).json()


def test_emotional_carryover_is_private_opt_in_and_the_current_request_wins(scene):
    a, c, sid = scene
    a.characters.update_persona(sid, {"speaking_style": "每句都用调皮的玩笑开头"})
    _, full = connect(c, sid, mode="soul", write=True)
    _, facts = connect(c, sid, mode="memory")
    line = "最近我又失眠了，数到了第三千只羊。"
    assert c.post(API + "capture", json={**TURN, "message": line}, headers=auth(full)).is_success

    def context(token, message):
        return (
            c.post(API + "recall", json={**QUERY, "message": message}, headers=auth(token))
            .raise_for_status()
            .json()["context"]
        )

    check = context(full, "我回来啦")
    assert "睡眠" in check and "三千" not in check and "玩笑开头" not in check
    assert all(x not in context(facts, "我回来啦") for x in ["睡眠", "三千", "直率", "探险家", "挂念"])
    assert "睡眠" not in context(full, "请翻译这句话")
    quiet = context(full, "给我点空间，让我自己来吧")
    assert "空间" in quiet and "探险家" not in quiet and "玩笑开头" not in quiet
    assert "睡眠" in context(full, "我又回来啦")


def test_receipts_distinguish_no_query_no_match_and_an_actual_return_per_workspace(scene):
    a, c, sid = scene
    blank = a.characters.create("空白")
    primary, key = connect(c, sid)
    secondary, other = connect(c, blank, mode="soul")

    def receipts():
        return {r["token_id"]: r["last_recall_count"] for r in c.get(MANAGE).json()}

    assert receipts() == {primary: None, secondary: None}
    role_only = c.post(API + "recall", json=QUERY, headers=auth(other)).raise_for_status().json()["context"]
    assert role_only and "茉莉花茶" not in role_only
    assert receipts() == {primary: None, secondary: 0}
    notes = c.post(API + "recall", json=QUERY, headers=auth(key)).raise_for_status().json()["context"]
    assert "茉莉花茶" in notes
    assert receipts() == {primary: 1, secondary: 0}
    assert c.post(API + "recall", json={**QUERY, "workspace": "a" * 64}, headers=auth(key)).status_code == 403
    assert receipts() == {primary: 1, secondary: 0}
    assert not a.db.query("SELECT * FROM raw_events")


def test_a_filtered_memory_is_neither_logged_as_read_nor_truncated_before_filtering(scene):
    a, c, _ = scene
    sid = a.characters.create("一页")
    scope = a.characters.get(sid)["character_namespace_id"]
    for text in ["不要记录这句偏好", "幽蓝灯塔" + "例" * 365 + "不要同步"]:
        a.memories.add(a.owner_id, scope, text, pinned=True)
    _, key = connect(c, sid)
    result = c.post(API + "recall", json=QUERY, headers=auth(key)).raise_for_status().json()
    assert result == {"context": ""}
    assert not a.db.query("SELECT * FROM access_log WHERE principal_id=? AND action='recall'", (sid,))
    assert c.get(MANAGE).json()[0]["last_recall_count"] == 0


def test_dsh_context_stays_well_formed_and_logs_only_the_memories_it_returns(scene):
    import json

    a, c, _ = scene
    sid = a.characters.create("远岸")
    scope = a.characters.get(sid)["character_namespace_id"]
    by_id = {}
    for i in range(5):
        text = f"灯塔 label {i} " + "\x01" * 340
        by_id[a.memories.add(a.owner_id, scope, text, pinned=True)] = text
    _, key = connect(c, sid)
    result = c.post(API + "recall", json={**QUERY, "message": "灯塔"}, headers=auth(key)).raise_for_status().json()
    assert 0 < len(result["context"]) <= 3200
    notes = json.loads(result["context"].split("：", 1)[1])
    log = a.db.query("SELECT * FROM access_log WHERE principal_id=? AND action='recall'", (sid,))
    assert 0 < len(notes) == len(log) == c.get(MANAGE).json()[0]["last_recall_count"]
    assert {by_id[row["target_id"]] for row in log} == set(notes)


def test_consent_and_sensitive_fields_are_checked_before_rendering_relationship_notes(scene):
    a, c, sid = scene
    a.relationships.edit(a.owner_id, sid, Correction(revision=1, impression="口令仅限本机可见", attitude="先说结论"))
    _, token = connect(c, sid, mode="soul", write=True)
    h = auth(token)
    context = c.post(API + "recall", json=QUERY, headers=h).raise_for_status().json()["context"]
    assert "仅限本机" not in context and "先说结论" in context and "茉莉花茶" in context
    assert "仅限本机" in a.relationships.get(a.owner_id, sid)["manual"]["impression"]
    for text in ["这条不要写入记忆。", "别把这句话存档。", "路径：Z:\\Demo\\draft.txt", "令牌值 token：example-only"]:
        for endpoint, base in (("capture", TURN), ("recall", QUERY)):
            denied = c.post(API + endpoint, json={**base, "message": text}, headers=h)
            assert denied.status_code == 422 and denied.json()["error"] == "PolicyViolation"
            assert text not in denied.text
    assert not a.db.query("SELECT * FROM raw_events")


def test_credentials_in_a_display_name_do_not_become_a_paired_workspace_label(scene):
    a, c, _ = scene
    sid = a.characters.create("口令不外发")
    _, token = connect(c, sid, mode="soul")
    h = auth(token)
    status = c.post(API + "status", json={"workspace": WORKSPACE}, headers=h).raise_for_status().json()
    assert status["role"] and "口令" not in status["role"]
    context = c.post(API + "recall", json=QUERY, headers=h).raise_for_status().json()["context"]
    assert "口令" not in context


def test_short_personal_questions_find_the_subject_and_skip_unrelated_possessives(scene):
    a, c, _ = scene
    sid = a.characters.create("流萤", share_global=True)
    ns = a.characters.get(sid)["character_namespace_id"]
    cid, token = connect(c, sid, write=True)
    headers = auth(token)
    save = c.post(API + "capture", json={**TURN, "message": "请记住：我喝茶只选乌龙茶。"}, headers=headers)
    assert save.raise_for_status().json()["remembered"]
    a.memories.add(a.owner_id, ns, "我的机械键盘是茶轴。")
    a.memories.add(a.owner_id, ns, "我的外套是茶色的。")
    a.memories.add(a.owner_id, ns, "我家养的猫叫青梅。")
    a.memories.add(a.owner_id, ns, "我的猫粮装在蓝色的桶里。")
    a.memories.add(a.owner_id, ns, "我的书签是淡绿色的。")
    a.memories.add(a.owner_id, ns, "我的茶是已经过期的。", temporal="expired")
    a.memories.add(a.owner_id, ns, "我的茶是已经遗忘的。", activation=0.1)
    a.memories.add(a.owner_id, ns, "我的茶是敏感内容。不要记住")
    a.memories.add(a.owner_id, a.global_namespace_id, "我喝茶时不应读到这一条。")
    a.memories.add(a.owner_id, a.characters.get(a.characters.create("夜雨"))["character_namespace_id"], "我的茶是另一个角色的。")

    def query(message):
        data = c.post(API + "recall", json={**QUERY, "message": message}, headers=headers)
        return data.raise_for_status().json()["context"]

    for question in ("还记得我的茶吗？", "你还记得我的茶吗", "我偏爱哪种茶？"):
        text = query(question)
        assert "乌龙茶" in text
        assert all(s not in text for s in ("茶轴", "茶色", "猫", "书签", "过期", "遗忘", "敏感", "读到", "另一个"))
    assert "青梅" in query("你记得我的猫吗？") and "猫粮" not in query("你记得我的猫吗？")
    assert "淡绿色" in query("还记得我的书签吗")
    assert "茶轴" not in query("还记得我的书签吗")
    assert not query("你还记得我的狗吗？")
    assert not query("好")
    assert "乌龙茶" in query("我喝茶时通常选什么？")
    assert c.get(MANAGE).json()[0]["last_recall_count"] == 1
    assert not a.gateway.list_egress()
    assert c.delete("/api/tokens/" + cid).is_success
    assert c.post(API + "recall", json=QUERY, headers=headers).status_code == 401
