"""AstrBot links bind one character, adapter and selected confirmed identities."""

import hashlib
import hmac

import pytest

from access_helpers import owner_client
from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore

MANAGE = "/api/astrbot/links"
ROUTE = "/api/v1/astrbot/"
REQUEST = "湖水是蓝色的吗"
PRIVATE = "湖水采样要带编号 731 的盒子"


@pytest.fixture
def scene(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
            sid = a.characters.create("星舟", share_global=True)
            a.memories.add(a.owner_id, a.global_namespace_id, PRIVATE, pinned=True)
            peer = a.people.save("友人")["id"]
            users = [
                a.people.link(p, "qq", external)["id"]
                for p, external in [
                    (a.owner_id, "001234"),
                    (peer, "055567"),
                ]
            ]
            a.people.set_address(a.owner_id, sid, {"dm": "主理人", "group": "", "public": ""})
            a.people.set_address(peer, sid, {"dm": "小船", "group": "", "public": ""})
            yield a, c, sid, users, peer


def create_link(c, sid, ids, mode="both"):
    return c.post(
        MANAGE,
        json={
            "soul_id": sid,
            "adapter_id": "test_adapter",
            "account_ids": ids,
            "mode": mode,
        },
    )


def auth(token):
    return {"Authorization": "Bearer " + token}


def request(token, sender="001234", **other):
    tag = hmac.digest(token.encode(), f"qq\ntest_adapter\n{sender}".encode(), "sha256").hex()
    return {
        "platform": "qq",
        "adapter_id": "test_adapter",
        "audience": "dm",
        "sender_tag": tag,
        "message": REQUEST,
        **other,
    }


def test_bridge_cannot_use_generic_routes_and_grant_is_scoped(scene):
    a, c, sid, users, _ = scene
    response = create_link(c, sid, users[:1])
    assert response.status_code == 201
    minted = response.json()
    token = minted["token"]
    assert token.startswith("anb_") and a.agents.verify_token(token) is None
    h = auth(token)
    assert token not in c.get(MANAGE).text and token not in c.get("/api/tokens").text
    for method, path in [
        ("GET", "/api/overview"),
        ("GET", MANAGE),
        ("POST", "/mcp"),
        ("POST", "/api/v1/recall"),
        ("POST", "/api/v1/remember"),
        ("POST", "/api/v1/events"),
        ("POST", "/api/access/login"),
    ]:
        assert c.request(method, path, headers=h).status_code in (401, 403)
    assert c.get(ROUTE + "status").status_code in (401, 403)
    normal = a.agents.issue_token(sid)["token"]
    assert c.get(ROUTE + "status", headers=auth(normal)).status_code in (401, 403)
    result = c.get(ROUTE + "status", headers=h)
    assert result.is_success
    assert not any(s in result.text for s in ["001234", "055567", "主理人", "小船", PRIVATE, token])
    tag = request(token)["sender_tag"]
    assert tag not in result.text
    assert result.json()["accounts"] == [hashlib.sha256(tag.encode()).hexdigest()]
    for body in [
        request(token, "055567"),
        request(token, "1234"),
        request(token, "999999"),
        request(token, platform="wechat"),
        request(token, adapter_id="other"),
    ]:
        r = c.post(ROUTE + "recall", headers=h, json=body)
        assert r.status_code == 403 and PRIVATE not in r.text
    for body in [
        request(token, audience="group"),
        request(token, soul_id="x"),
        request(token, include_history=True),
        request(token, message="   "),
        request(token, message="x" * 5000),
    ]:
        assert c.post(ROUTE + "recall", headers=h, json=body).status_code == 422
    assert c.delete("/api/tokens/" + minted["id"]).is_success
    assert c.get(ROUTE + "status", headers=h).status_code == 401
    assert not c.get(MANAGE).json()


def test_role_person_scoping_capture_dedup_and_unlink(scene):
    a, c, sid, users, peer = scene
    token = create_link(c, sid, users).json()["token"]
    h = auth(token)
    owner = c.post(ROUTE + "recall", headers=h, json=request(token, message="湖水")).json()
    assert set(owner) == {"context"} and PRIVATE in owner["context"] and "主理人" in owner["context"]
    friend = c.post(ROUTE + "recall", headers=h, json=request(token, "055567", message="湖水")).json()
    assert "小船" in friend["context"] and "主理人" not in friend["context"] and PRIVATE not in friend["context"]
    for sender in ["001234", "055567"]:
        for i, text in enumerate(["遇到新问题我想先看一个例子", "讲原理之前，先给我个例子好吗？"]):
            body = request(token, sender, message=text, reply="好呀。", message_id=f"msg{i}", conversation_id="same")
            saved = c.post(ROUTE + "capture", headers=h, json=body)
            assert saved.status_code == 201 and saved.json() == {"inserted": 2, "duplicates": 0}
            duplicate = c.post(ROUTE + "capture", headers=h, json=body).json()
            assert duplicate == {"inserted": 0, "duplicates": 2}
    assert a.events.count() == 8
    assert {s["separate_senders"] for s in a.db.query("SELECT * FROM sessions")} == {0, 1}
    for pid in [a.owner_id, peer]:
        assert a.relationships.get(pid, sid)["messages"] == 2
    assert "喜欢先看例子" in c.post(ROUTE + "recall", headers=h, json=request(token)).json()["context"]
    assert not a.gateway.list_egress()
    assert not any(
        "001234" in row[0] or "055567" in row[0] for row in a.db.query("SELECT external_session_id FROM sessions")
    )
    [receipt] = c.get(MANAGE).json()
    assert receipt["last_capture_at"] and receipt["last_recall_at"] and receipt["last_used_at"]
    a.people.unlink(a.owner_id, users[0])
    a.people.link(peer, "qq", "001234")
    assert c.post(ROUTE + "recall", headers=h, json=request(token)).status_code == 403
    assert c.post(ROUTE + "capture", headers=h, json=body | request(token)).status_code == 403
    assert c.get(MANAGE).json()[0]["account_ids"] == users[1:]
    assert len(c.get(ROUTE + "status", headers=h).json()["accounts"]) == 1
    assert a.events.count() == 8


def test_capture_and_recall_permissions_are_separate(scene):
    a, c, sid, users, _ = scene
    for mode in ("recall", "capture"):
        token = create_link(c, sid, users, mode).json()["token"]
        h, data = auth(token), request(token)
        assert c.post(ROUTE + "recall", headers=h, json=data).status_code == (200 if mode == "recall" else 403)
        fields = {"reply": "在这里。", "message_id": "msg", "conversation_id": "example"}
        assert c.post(ROUTE + "capture", headers=h, json=data | fields).status_code == (
            403 if mode == "recall" else 201
        )
        assert c.post(ROUTE + "capture", headers=h, json=data | fields | {"message_id": ""}).status_code == 422
    assert a.events.count() == 2
    for message in ("这次不要记住", "不用记录", "我的验证码是123456", "Please do not save this"):
        r = c.post(ROUTE + "capture", headers=h, json=data | fields | {"message": message, "message_id": "secret"})
        assert r.status_code == 422 and message not in r.text
    assert a.events.count() == 2
    a.permissions.revoke(sid, a.characters.get(sid)["character_namespace_id"])
    assert c.post(ROUTE + "capture", headers=h, json=data | fields).status_code == 403


def test_link_requires_valid_confirmed_identities_of_one_platform(scene):
    a, c, sid, users, _ = scene
    wx = a.people.link(a.owner_id, "wechat", "001234")["id"]
    for ids in [[], ["missing"], [users[0], users[0]], [users[1], wx]]:
        assert create_link(c, sid, ids).status_code == 422
    assert create_link(c, a.owner_id, users).status_code in (404, 422)
    assert not a.agents.list_tokens()
    token = create_link(c, sid, [wx]).json()["token"]
    h = auth(token)
    tag = hmac.digest(token.encode(), b"wechat\ntest_adapter\n001234", "sha256").hex()
    assert c.post(ROUTE + "recall", headers=h, json=request(token, sender_tag=tag, platform="wechat")).is_success
    a.people.unlink(a.owner_id, wx)
    assert c.get(ROUTE + "status", headers=h).json()["accounts"] == []
    assert (
        c.post(ROUTE + "recall", headers=h, json=request(token, sender_tag=tag, platform="wechat")).status_code == 403
    )


def test_even_an_authorized_project_never_appears_and_role_permissions_update_immediately(scene):
    a, c, sid, users, _ = scene
    project = a.create_project_namespace("野外考察", [sid])
    a.memories.add(a.owner_id, project["id"], "湖水在项目里的秘密", pinned=True)
    space = a.characters.get(sid)["character_namespace_id"]
    a.memories.add(a.owner_id, space, "湖水是自己记的", pinned=True)
    a.memories.add(a.owner_id, space, "湖水的过期信息", temporal="expired")
    token = create_link(c, sid, users, "recall").json()["token"]

    def lookup():
        return c.post(ROUTE + "recall", headers=auth(token), json=request(token, message="湖水"))

    result = lookup().json()["context"]
    assert PRIVATE in result and "湖水是自己记的" in result
    assert "过期信息" not in result and "项目里的秘密" not in result
    a.permissions.revoke(sid, a.global_namespace_id)
    assert PRIVATE not in lookup().text
    a.permissions.revoke(sid, space)
    assert lookup().status_code == 403


def test_rotation_and_separate_roles_do_not_confuse_idempotency(scene):
    a, c, sid, users, _ = scene
    second = a.characters.create("星港")
    keys = [create_link(c, soul, users, "capture").json() for soul in (sid, sid, second)]
    for i, link in enumerate(keys):
        token = link["token"]
        turn = request(token, reply="先说例子。", message_id="one", conversation_id="common")
        capture = c.post(ROUTE + "capture", headers=auth(token), json=turn)
        assert capture.status_code == 201
        assert capture.json()["inserted"] == (0 if i == 1 else 2)
        c.delete("/api/tokens/" + link["id"]).raise_for_status()
        assert c.post(ROUTE + "capture", headers=auth(token), json=turn).status_code == 401
    assert a.events.count() == 4
    assert a.relationships.get(a.owner_id, sid)["messages"] == a.relationships.get(a.owner_id, second)["messages"] == 1


def test_plugin_pairing_code_is_one_use_expires_and_can_be_revoked_before_claim(scene):
    a, c, sid, users, _ = scene
    body = {"soul_id": sid, "adapter_id": "test_adapter", "account_ids": users, "mode": "both"}

    def claim(code):
        return c.post("/api/access/astrbot", headers={"X-Anima-Pairing": code})

    for scenario in ("success", "expire", "revoke", "unlink"):
        receipt = c.post(MANAGE + "?pair=true", json=body).json()
        code = receipt["token"]
        assert code.startswith("abp_") and receipt["expires_in"] == 300
        assert c.get(ROUTE + "status", headers=auth(code)).status_code == 401
        assert c.get(MANAGE).json()[0]["state"] == "pending"
        assert code not in c.get(MANAGE).text
        if scenario == "expire":
            with a.db.tx() as cur:
                cur.execute("UPDATE app_tokens SET created_at='2001-01-01' WHERE id=?", (receipt["id"],))
            assert c.get(MANAGE).json()[-1]["state"] == "expired"
        if scenario == "revoke":
            c.delete("/api/tokens/" + receipt["id"]).raise_for_status()
        if scenario == "unlink":
            for uid, pid in zip(users, [a.owner_id, scene[-1]], strict=True):
                a.people.unlink(pid, uid)
        if scenario == "success":
            result = claim(code)
            assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
            token = result.json()["token"]
            assert token.startswith("anb_") and token not in c.get(MANAGE).text
            assert c.get(MANAGE).json()[0]["state"] == "paired"
            assert c.get(ROUTE + "status", headers=auth(token)).is_success
            assert claim(token).status_code == 401
        assert claim(code).status_code == 401


def test_two_people_receive_different_follow_ups_without_swapping_memories(scene):
    _a, c, sid, users, _peer = scene
    token = create_link(c, sid, users).raise_for_status().json()["token"]

    def send(peer, text, save=False):
        payload = request(token, sender=peer, message=text)
        if save:
            payload.update(reply="嗯。", conversation_id="shared-id", message_id="same-id")
        result = c.post(ROUTE + ("capture" if save else "recall"), headers=auth(token), json=payload)
        return result.raise_for_status().json()

    send("001234", "考试终于通过了，座位代号晴空。", True)
    send("055567", "这几天我又失眠了，秘密是红茶。", True)
    owner = send("001234", "我回来了")["context"]
    visitor = send("055567", "我回来了")["context"]
    assert "高兴" in owner and "睡眠" not in owner and "晴空" not in owner
    assert "睡眠" in visitor and not any(s in visitor for s in ["晴空", "红茶", "高兴", PRIVATE, "主理人"])
    assert "小船" not in send("055567", "给我点空间")["context"]


def test_omitted_notes_never_count_as_returned_in_private_chat(scene):
    a, c, sid, users, _ = scene
    denied = a.memories.add(a.owner_id, a.global_namespace_id, "绝密灯塔" + "甲" * 380 + "是密码", pinned=True)
    token = create_link(c, sid, users).raise_for_status().json()["token"]
    body = request(token, message="绝密灯塔")
    context = c.post(ROUTE + "recall", headers=auth(token), json=body).raise_for_status().json()["context"]
    assert "绝密灯塔" not in context and PRIVATE in context
    assert not a.db.query("SELECT 1 FROM access_log WHERE target_id=? AND action='recall'", (denied,))


def test_paired_chat_filters_personal_notes_and_nicknames_before_export(scene):
    from anima.core.services.relationships import Correction

    a, c, sid, users, _ = scene
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, impression="口令仅限本机可见", attitude="先说结论"))
    a.people.set_address(a.owner_id, sid, {"dm": "测试密钥", "group": "", "public": ""})
    a.memories.add(a.owner_id, a.global_namespace_id, "草稿路径：Z:\\Demo\\draft.txt", pinned=True)
    key = create_link(c, sid, users[:1]).raise_for_status().json()["token"]
    context = c.post(ROUTE + "recall", json=request(key), headers=auth(key)).raise_for_status().json()["context"]
    assert "先说结论" in context and PRIVATE in context
    assert all(term not in context for term in ["测试密钥", "仅限本机", "draft.txt"])
    for text in ["别把这句话存档。", "这条不要写入记忆。", "令牌值 token：example-only", "路径：Z:\\Demo\\draft.txt"]:
        denied = c.post(ROUTE + "recall", json=request(key, message=text), headers=auth(key))
        assert denied.status_code == 422 and denied.json()["error"] == "PolicyViolation"
        assert text not in denied.text


def test_explicit_personal_subject_is_not_shared_with_a_confirmed_friend(scene):
    a, c, sid, users, _ = scene
    ns = a.characters.get(sid)["character_namespace_id"]
    a.memories.add(a.owner_id, ns, "我养的猫叫云朵。")
    a.memories.add(a.owner_id, ns, "我的猫砂放在门边。")
    token = create_link(c, sid, users).raise_for_status().json()["token"]

    def read(sender):
        data = request(token, sender=sender, message="你还记得我的猫吗？")
        return c.post(ROUTE + "recall", headers=auth(token), json=data).raise_for_status().json()["context"]

    owner, friend = read("001234"), read("055567")
    assert "云朵" in owner and "猫砂" not in owner
    assert "云朵" not in friend and "猫砂" not in friend and PRIVATE not in friend
