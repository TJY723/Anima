"""1.5 manager and unmodified AstrBot wire formats, with invented identities only."""

import hmac
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from access_helpers import owner_client
from anima.core.services.continuity import CLARIFY, TTL
from anima.core.services.gateway import Stopped
from anima.core.services.handoff_text import follow, proposal
from anima.core.services.live import Live
from anima.core.services.manner import Manner, MannerIn
from anima.mcp_server import McpDispatcher
from test_astrbot_links import MANAGE, ROUTE, auth, create_link, request
from test_remembering import s  # noqa: F401

SPEC = json.loads((Path(__file__).parent / "fixtures/anima15/continuity.json").read_text("utf-8"))


@pytest.fixture
def pair(s):  # noqa: F811
    with owner_client(s, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as c:
        s.c = c
        s.me = s.people.link(s.owner_id, "qq", "001234")["id"]
        s.friend = s.people.link(s.people.save("朋友")["id"], "qq", "055567")["id"]
        s.items = f"/api/souls/{s.soul}/continuity"
        yield s


def granted(a, mode="both", *, accounts=None):
    link = create_link(a.c, a.soul, accounts or [a.me], mode).raise_for_status().json()
    a.token = link["token"]
    a.path = MANAGE + "/" + link["id"]
    return link


def enable(a, revision=0):
    body = {**SPEC["enable"], "expected_handoff_revision": revision}
    return a.c.patch(a.path, json=body).raise_for_status().json()


def qq(a, message="就第二个，继续", *, token=None, sender="001234", reply=None, msg_id="one", **more):
    token = token or a.token
    payload = request(token, sender, message=message, **more)
    if reply is not None:
        payload.update(reply=reply, message_id=msg_id, conversation_id="dm1")
    return a.c.post(ROUTE + ("capture" if reply is not None else "recall"), headers=auth(token), json=payload)


def web(a, message="给摄影展想三个选题", reply=SPEC["proposal"], **options):
    a.answers.append(reply)
    return a.simulate_soul_turn(a.soul, message, **{"commit_turn": True, **options})


@pytest.mark.parametrize("mode", ["both", "recall", "capture"])
def test_manager_contract_and_stale_atomic_change(pair, mode):
    a = pair
    granted(a, mode)
    assert "handoff" not in SPEC["legacy_link"]
    first = a.c.get(MANAGE).json()[0]
    assert {key: first.get(key) for key in SPEC["disabled"]} == SPEC["disabled"]
    assert first["handoff_directions"] == SPEC["directions"][mode]
    assert a.c.patch(a.path, json={"handoff": True}).status_code == SPEC["missing_revision"]["status"]
    enabled = enable(a)[0]
    assert {key: enabled.get(key) for key in SPEC["enabled"]} == SPEC["enabled"]
    conflict = a.c.patch(a.path, json={**SPEC["enable"], "room": True})
    assert {**conflict.json(), "status": conflict.status_code} == SPEC["conflict"]
    assert a.c.get(MANAGE).json()[0]["room"] is False
    old = a.c.patch(a.path, json=SPEC["legacy_patch"]).raise_for_status().json()[0]
    assert old["room"] and not old["deliver"]
    assert {key: old.get(key) for key in SPEC["enabled"]} == SPEC["enabled"]


def test_only_ordered_options_reach_qq_and_the_owner_can_clear_them(pair):
    a = pair
    granted(a, accounts=[a.me, a.friend])
    web(a, reply="没开启时的正文\n" + SPEC["proposal"])
    assert "雨后橱窗" not in qq(a).json()["context"]
    enable(a)
    web(a, reply="这行无关原文不带走\n" + SPEC["proposal"])
    ctx = qq(a).raise_for_status().json()["context"]
    assert "雨后橱窗" in ctx and "无关原文" not in ctx and len(ctx) <= SPEC["plugin"]["max_context"]
    assert "雨后橱窗" not in qq(a, sender="055567").json()["context"]
    assert "雨后橱窗" not in qq(a, "今天天气怎样").json()["context"]
    page = a.c.get(a.items)
    assert "no-store" in page.headers["cache-control"]
    (item,) = page.json()
    assert item.keys() == SPEC["list"][0].keys() and item["source"] == "webui"
    path = a.items + "/" + item["item_id"]
    detail = a.c.get(path).json()
    assert detail["options"] == SPEC["detail"]["options"] and detail["selected"] == 2
    assert "001234" not in json.dumps(detail)
    for _ in range(2):
        assert a.c.delete(path).status_code == SPEC["clear"]["status"]
    assert a.c.get(path).status_code == SPEC["expired"]["status"]
    assert "雨后橱窗" not in qq(a).json()["context"]


def test_inbound_capture_is_idempotent_and_turn_receipt_is_ephemeral(pair):
    a = pair
    granted(a, "capture")
    enable(a)
    for kind in ("capture", "retry"):
        result = qq(a, "给摄影展想三个选题", reply=SPEC["proposal"])
        assert result.json() == SPEC["plugin"][kind]
    assert len(a.c.get(a.items).json()) == 1
    result = web(a, "接着 QQ 的摄影展，选第三个", "好，拍街角旧书店。")
    assert "街角旧书店" in a.calls[-1][0]["content"]
    assert result["continuity"].keys() == SPEC["final_frame"]["continuity"].keys()
    assert result["continuity"]["used"] and result["continuity"]["source"] == "qq"
    assert qq(a).status_code == 403


COLORS = "1. 湖蓝\n2. 米白\n3. 暗红"


@pytest.mark.parametrize("action", ["clear", "expire", "off", "withdraw", "retract_source"])
def test_refresh_shows_only_the_part_used_by_that_answer_while_authorized(pair, action):
    a = pair
    granted(a)
    enable(a)
    a.continuity.now = lambda: 1797760800.0
    qq(a, SPEC["qq_request"], reply=SPEC["qq_reply"]).raise_for_status()
    result = web(a, SPEC["resume_request"]["message"], "好，试试。")
    answer = result["saved"]["answer"]
    item = result["continuity"]["item_id"]
    path = a.items + "/" + item
    page = f"/api/souls/{a.soul}/conversation"
    earlier = path + "?answer_id=" + answer
    later = web(a, "改成第二个", "也可以。")
    browse = web(a, "第一个怎么样？", "也可以试。")
    assert a.c.get(path).json()["selected"] == 2
    lines = a.c.get(page).raise_for_status().json()["lines"]
    assert [row.get("continuity") for row in lines] == [
        None,
        result["continuity"],
        None,
        later["continuity"],
        None,
        browse["continuity"],
    ]
    assert "低机位" not in str(lines) and "俯拍" not in str(lines)
    detail = a.c.get(earlier).raise_for_status().json()
    assert {**detail, "item_id": "demo-qq-item"} == SPEC["answer_detail"]
    assert a.c.get(path, params={"answer_id": later["saved"]["answer"]}).json()["options"] == [
        {"position": 2, "label": "俯拍"}
    ]
    question = a.c.get(path, params={"answer_id": browse["saved"]["answer"]}).json()
    assert question["selected"] is None and question["options"] == [{"position": 1, "label": "平视"}]
    assert a.c.get(path + "?answer_id=").status_code == 404
    assert a.c.get(path + "?answer_id=" + result["saved"]["mine"]).status_code == 404
    assert a.c.get(page + "?audience=group").json()["lines"] == []
    if action == "clear":
        a.c.delete(path).raise_for_status()
    elif action == "expire":
        a.continuity.now = lambda: 1797760800.0 + TTL
    elif action == "off":
        a.c.patch(a.path, json=SPEC["disable"]).raise_for_status()
    elif action == "withdraw":
        a.talk.withdraw(a.soul, [result["saved"]["mine"]])
    else:
        with a.db.tx() as c:
            assert a.events.drop(c, "platform=? AND role='user'", ("qq",))["deleted_events"] == 1
    assert a.c.get(earlier).status_code == 404
    refreshed = a.c.get(page).json()["lines"]
    assert all("continuity" not in row for row in refreshed if row["id"] == answer)
    assert any(row["content"] == "也可以试。" for row in refreshed)


def test_unavailable_receipt_cache_does_not_hide_saved_conversation(pair, monkeypatch):
    a = pair
    granted(a)
    enable(a)
    qq(a, SPEC["qq_request"], reply=SPEC["qq_reply"]).raise_for_status()
    result = web(a, SPEC["resume_request"]["message"], "好，试试。")
    monkeypatch.setattr(a.continuity, "receipts", lambda *_: 1 / 0)
    page = a.c.get(f"/api/souls/{a.soul}/conversation?limit=1").raise_for_status().json()
    (line,) = page["lines"]
    assert line["content"] == result["reply"] and "continuity" not in line


def test_retry_recovers_the_live_receipt_but_does_not_reapply_the_choice(pair):
    a = pair
    granted(a)
    enable(a)
    qq(a, SPEC["qq_request"], reply=SPEC["qq_reply"]).raise_for_status()
    text = SPEC["resume_request"]["message"]
    result = web(a, text, "试试这个。", turn="choice-retry")
    changed = web(a, "改成第二个", "好。")
    assert changed["continuity"]["item_id"] == result["continuity"]["item_id"]
    path = a.items + "/" + result["continuity"]["item_id"]
    for active in (True, False):
        if not active:
            a.c.delete(path).raise_for_status()
        retry = a.simulate_soul_turn(a.soul, text, turn="choice-retry", commit_turn=True)
        assert retry["reply"] == result["reply"] and retry["saved"] == result["saved"] and len(a.calls) == 2
        if active:
            assert retry["continuity"] == result["continuity"] and a.c.get(path).json()["selected"] == 2
        else:
            assert "continuity" not in retry


def test_real_direction_in_each_mode(pair):
    a = pair
    granted(a, "recall")
    enable(a)
    web(a)
    assert "雨后橱窗" in qq(a).json()["context"]
    assert qq(a, "列出三个配色", reply=COLORS).status_code == 403
    web(a, "接着 QQ 的配色，选第三个", "你指哪一组？")
    assert "暗红" not in a.calls[-1][0]["content"]
    granted(a, "capture")
    enable(a, 1)
    web(a, "给我三个配色", COLORS)
    assert a.c.get(a.items).json() == []
    assert qq(a, "给我三个配色", reply=COLORS).status_code == 201
    assert qq(a).status_code == 403
    result = web(a, "继续 QQ 的配色，选第三个", "定了。")
    assert "暗红" in a.calls[-1][0]["content"] and result["continuity"]["used"]


def test_default_deny_unknown_ambiguous_pending_and_delegated_settings(pair):
    a = pair
    other = a.people.link(a.owner_id, "qq", "009876")["id"]
    wx = a.people.link(a.owner_id, "wechat", "wxowner")["id"]
    for ids in ([a.friend], [a.me, other], [wx]):
        granted(a, accounts=ids)
        first = a.c.get(MANAGE).json()[0]
        assert not first["can_handoff"] and first["handoff_directions"] == []
        denied = a.c.patch(a.path, json=SPEC["enable"])
        assert {"status": denied.status_code, "error": denied.json()["error"]} == SPEC["forbidden"]
    pending = a.c.post(
        MANAGE + "?pair=true",
        json={"soul_id": a.soul, "account_ids": [a.me], "mode": "both", "adapter_id": "test_adapter"},
    ).json()
    assert a.c.patch(MANAGE + "/" + pending["id"], json=SPEC["enable"]).status_code == 403
    granted(a)
    for path, method, body in [
        (a.path, "PATCH", SPEC["enable"]),
        (a.items, "GET", None),
        (a.items + "/x", "DELETE", None),
    ]:
        result = a.c.request(method, path, headers=auth(a.token), json=body)
        assert result.status_code in (401, 403)
    assert all(not x["handoff"] for x in a.c.get(MANAGE).json())


def test_switching_targets_revokes_the_previous_one_in_both_directions(pair):
    a = pair
    old = granted(a)
    enable(a)
    web(a)
    old_item = a.c.get(a.items).json()[0]["item_id"]
    granted(a)
    assert "雨后橱窗" not in qq(a).text
    assert "雨后橱窗" in qq(a, token=old["token"]).json()["context"]
    assert a.c.patch(a.path, json=SPEC["enable"]).status_code == 409
    links = enable(a, 1)
    assert sum(x["handoff"] for x in links) == 1 and all(x["handoff_revision"] == 2 for x in links)
    assert a.c.get(a.items + "/" + old_item).status_code == 404
    assert "雨后橱窗" not in qq(a).json()["context"]
    assert qq(a, "给我几个配色", token=old["token"], reply=COLORS).status_code == 201
    assert a.c.get(a.items).json() == []
    web(a, "给三个海报配色", COLORS)
    assert "米白" in qq(a).json()["context"] and "米白" not in qq(a, token=old["token"]).json()["context"]


def test_no_handoff_to_another_soul_group_friend_mcp_or_preview(pair):
    a = pair
    body = {
        "soul_id": a.soul,
        "adapter_id": "test_adapter",
        "account_ids": [a.me, a.friend],
        "mode": "both",
        "group_ids": ["55501"],
    }
    link = a.c.post(MANAGE, json=body).json()
    a.token, a.path = link["token"], MANAGE + "/" + link["id"]
    enable(a)
    web(a)
    group = hmac.digest(a.token.encode(), b"qq\ntest_adapter\n55501\ngroup", "sha256").hex()
    group_result = qq(a, audience="group", group_tag=group).raise_for_status().json()
    assert "雨后橱窗" not in str(group_result) and "续聊" not in str(group_result)
    assert qq(a, sender="091111").status_code == 403
    for params in ({"sender": "055567"}, {"audience": "group", "group_tag": group}):
        assert qq(a, "给三个配色", reply=COLORS, **params).status_code == 201
    assert len(a.c.get(a.items).json()) == 1
    other = a.characters.create("薄雾")
    key = a.c.get(a.items).json()[0]["item_id"]
    elsewhere = f"/api/souls/{other}/continuity"
    assert a.c.get(elsewhere).json() == [] and a.c.get(elsewhere + "/" + key).status_code == 404
    assert a.c.delete(elsewhere + "/" + key).status_code == 204 and len(a.c.get(a.items).json()) == 1
    someone = create_link(a.c, other, [a.me]).json()
    assert a.c.patch(MANAGE + "/" + someone["id"], json=SPEC["enable"]).status_code == 200
    assert "雨后橱窗" not in qq(a, token=someone["token"]).json()["context"]
    who = {"principal_id": a.soul, "name": "潮汐", "platform": "test"}
    assert "雨后橱窗" not in str(McpDispatcher(a)._call_tool(who, "recall_memory", {"query": "就第二个，继续"}))
    assert qq(a, "给三个配色", msg_id="own", reply=COLORS).status_code == 201
    for params in (
        {"commit_turn": False},
        {"commit_turn": False, "scene": "剧场"},
        {"audience": "group"},
        {"audience": "public"},
        {"sender_platform": "qq", "sender_external_id": "055567", "commit_turn": False},
    ):
        result = web(a, "接着 QQ 的配色，选第三个", "好。", **params)
        assert "continuity" not in result and "暗红" not in a.calls[-1][0]["content"]
    assert "暗红" not in a.what_is_sent(a.soul, "接着 QQ 的配色，选第三个")["text"]


def test_exact_expiry_retries_and_background_sweep(pair):
    a = pair
    granted(a)
    enable(a)
    a.continuity.now = lambda: 1000
    web(a)
    item = a.c.get(a.items).json()[0]
    a.continuity.now = lambda: 1000 + TTL - 1
    assert "雨后橱窗" in qq(a).json()["context"]
    assert a.c.get(a.items).json()[0] == item
    a.continuity.now = lambda: 1000 + TTL
    assert "雨后橱窗" not in qq(a).json()["context"]
    assert a.c.get(a.items + "/" + item["item_id"]).status_code == 404
    assert qq(a, "给三个配色", reply=COLORS).json()["inserted"] == 2
    a.continuity.now = lambda: 1000 + TTL * 2
    assert qq(a, "给三个配色", reply=COLORS).json()["duplicates"] == 2
    a.continuity.sweep()
    assert not a.continuity._items and not a.continuity._focus


@pytest.mark.parametrize("action", ["unbind", "revoke", "permission", "withdraw", "disable", "stop"])
def test_every_revocation_path_invalidates_old_sources(pair, action):
    a = pair
    link = granted(a)
    enable(a)
    result = web(a)
    item = a.c.get(a.items).json()[0]
    if action == "unbind":
        a.people.unlink(a.owner_id, a.me)
        assert a.people.link(a.owner_id, "qq", "001234")["id"] != a.me
    if action == "revoke":
        a.agents.revoke_token(link["id"])
    if action == "permission":
        a.permissions.revoke(a.soul, a.ns)
        a.permissions.grant(a.soul, a.ns, write=True)
    if action == "withdraw":
        a.talk.withdraw(a.soul, [result["saved"]["mine"]])
    if action == "disable":
        a.c.patch(a.path, json={"handoff": False, "expected_handoff_revision": 1}).raise_for_status()
        qq(a, "给三个配色", reply=COLORS).raise_for_status()
        enable(a, 2)
        assert qq(a, "给三个配色", reply=COLORS).json()["duplicates"] == 2
    if action == "stop":
        a.stop_turn(a.soul, result["turn"])
    assert a.c.get(a.items).json() == []
    assert a.c.get(a.items + "/" + item["item_id"]).status_code == 404
    assert "雨后橱窗" not in str(qq(a).json())


def test_ambiguity_local_precedence_correcting_and_ending_one_topic(pair):
    a = pair
    granted(a)
    enable(a)
    web(a)
    assert CLARIFY in qq(a, "第九个").json()["context"]
    web(a, "给海报想三个配色", COLORS)
    ambiguous = qq(a).json()["context"]
    assert CLARIFY in ambiguous and "雨后橱窗" not in ambiguous and "米白" not in ambiguous
    assert "米白" in qq(a, "接着网页的配色，选第二个").json()["context"]
    assert "暗红" in qq(a, "改成第三个").json()["context"]
    assert "暗红" in qq(a, "刚才那个").json()["context"]
    qq(a, "这个话题到这里").raise_for_status()
    assert len(a.c.get(a.items).json()) == 1
    assert "雨后橱窗" in qq(a).json()["context"]
    qq(a, "给我几个配色", reply=COLORS).raise_for_status()
    assert "雨后橱窗" not in qq(a).json()["context"]
    history = [{"role": "user", "content": "给几个选题"}, {"role": "assistant", "content": SPEC["proposal"]}]
    assert "continuity" not in web(a, "第二个", "嗯。", history=history)
    assert "暗红" not in a.calls[-1][0]["content"]
    assert web(a, "接着 QQ 的配色，选第三个", "嗯。", history=history)["continuity"]["source"] == "qq"


def test_asking_about_an_option_does_not_choose_it_or_overwrite_a_decision(pair):
    a = pair
    granted(a)
    enable(a)
    web(a)
    (item,) = a.c.get(a.items).json()
    url = a.items + "/" + item["item_id"]
    assert "雨后橱窗" in qq(a, "第二个怎么样？").json()["context"]
    assert a.c.get(url).json()["selected"] is None
    assert "街角旧书店" in qq(a, "就选第三个").json()["context"]
    assert "雨后橱窗" in qq(a, "第二个呢？").json()["context"]
    assert a.c.get(url).json()["selected"] == 3
    assert "街角旧书店" in qq(a, "继续刚才的话题").json()["context"]


def test_unverified_local_choices_veto_a_guess_but_never_enter_the_prompt(pair):
    a = pair
    granted(a)
    enable(a)
    qq(a, SPEC["qq_request"], reply=SPEC["qq_reply"]).raise_for_status()
    stale = [{"role": "user", "content": "给我几个配色"}, {"role": "assistant", "content": COLORS}]
    assert "continuity" not in web(a, "第二个", "你指哪一组？", history=stale)
    assert "米白" not in str(a.calls[-1]) and "俯拍" not in str(a.calls[-1])
    assert web(a, "接着 QQ 的构图，选第二个", "好。", history=stale)["continuity"]["source"] == "qq"
    assert "米白" not in str(a.calls[-1]) and "俯拍" in str(a.calls[-1])


def test_local_choice_can_travel_only_after_commit_and_can_be_withdrawn(pair):
    a = pair
    granted(a, "recall")
    enable(a)
    web(a)
    history = [{"role": "user", "content": "给三个选题"}, {"role": "assistant", "content": SPEC["proposal"]}]
    (item,) = a.c.get(a.items).json()
    url = a.items + "/" + item["item_id"]
    web(a, "选第二个", "嗯。", commit_turn=False, history=history)
    assert a.c.get(url).json()["selected"] is None
    chosen = web(a, "选第二个", "好。", history=history)
    assert "continuity" not in chosen and a.c.get(url).json()["selected"] == 2
    assert "上次选定第2项「雨后橱窗」" in qq(a, "接着网页的摄影展").json()["context"]
    a.talk.withdraw(a.soul, [chosen["saved"]["mine"]])
    assert a.c.get(url).json()["selected"] is None
    assert "上次选定" not in qq(a, "继续").json()["context"]


def test_capture_only_selection_and_end_are_observed_at_the_source(pair):
    a = pair
    granted(a, "capture")
    enable(a)
    qq(a, "给三个配色", reply=COLORS, msg_id="colors").raise_for_status()
    qq(a, "就用第三个", reply="好。", msg_id="decision").raise_for_status()
    web(a, "接着 QQ 的配色", "继续吧。")
    assert "上次选定第3项「暗红」" in a.calls[-1][0]["content"]
    qq(a, "这个话题到这里", reply="好。", msg_id="end").raise_for_status()
    assert not a.c.get(a.items).json()


def test_retracted_destination_answer_does_not_keep_its_selection(pair):
    a = pair
    granted(a)
    enable(a)
    qq(a, "给三个配色", reply=COLORS).raise_for_status()
    result = web(a, "接着 QQ 的配色，选第三个", "好的。")
    url = a.items + "/" + result["continuity"]["item_id"]
    assert a.c.get(url).json()["selected"] == 3
    a.talk.withdraw(a.soul, [result["saved"]["answer"]])
    assert a.c.get(url).json()["selected"] is None


def test_overlapping_titles_must_match_the_requested_topic_and_kind(pair):
    a = pair
    granted(a)
    enable(a)
    web(a)
    web(a, "给摄影展想三个配色", COLORS)
    assert "米白" in qq(a, "接着网页的摄影展配色，选第二个").json()["context"]
    assert "雨后橱窗" in qq(a, "接着网页的摄影展选题，选第二个").json()["context"]
    assert CLARIFY in qq(a, "接着网页的摄影展，选第二个").json()["context"]


def test_excluded_original_response_cannot_become_eligible_by_cleaning(pair):
    a = pair
    granted(a)
    enable(a)
    web(a, reply=SPEC["proposal"] + "\n［附图：私人文件］")
    web(a, reply=SPEC["proposal"] + "\n［图片］")
    web(a, reply="<think>仅内部使用</think>" + SPEC["proposal"])
    assert not a.c.get(a.items).json()


@pytest.mark.parametrize(
    "request_text",
    [
        "这是小林发来的聊天记录，帮我挑一个",
        "同事给的两个私人方案",
        "给我三组项目内部数据",
        "给我一个诊断报告",
        "全是刚才他发给我的内容，挑两个",
        "给我三个备选，不要带到另一端",
        "这是三段源代码",
        "给我几个工具调用结果",
    ],
)
def test_sensitive_or_borrowed_material_never_becomes_a_proposal(request_text):
    assert proposal(request_text, SPEC["proposal"]) is None


def test_rewrite_duplicate_stop_and_failed_commit_do_not_leave_orphans(pair, monkeypatch):
    a = pair
    granted(a)
    enable(a)
    first = web(a, turn="turn-001")
    (item,) = a.c.get(a.items).json()
    same = a.simulate_soul_turn(a.soul, first["said"], turn=first["turn"], commit_turn=True)
    assert same["saved"] == first["saved"] and len(a.calls) == 1
    web(a, reply=None, turn="turn-001", again=True)
    assert a.c.get(a.items).json() == [item]
    with monkeypatch.context() as patch:

        def fail(*args, **kwargs):
            raise RuntimeError("synthetic save error")

        patch.setattr(a, "log_realtime_events", fail)
        with pytest.raises(RuntimeError):
            web(a, reply=COLORS, turn="turn-001", again=True)
    assert a.talk.answered(a.soul, first["turn"]) == first["reply"] and a.c.get(a.items).json() == [item]
    web(a, reply=COLORS, turn="turn-001", again=True)
    assert a.c.get(a.items + "/" + item["item_id"]).status_code == 404
    assert "米白" in qq(a).json()["context"]
    live = Live()
    live.stop()
    with pytest.raises(Stopped):
        web(a, live=live, turn="stop-001")
    assert not a.talk.answered(a.soul, "stop-001") and len(a.c.get(a.items).json()) == 1


def test_retries_concurrent_on_same_plugin_message_are_exactly_once(pair):
    a = pair
    granted(a)
    enable(a)
    with ThreadPoolExecutor(4) as pool:
        responses = list(pool.map(lambda _: qq(a, "给三个配色", reply=COLORS).json(), range(8)))
    assert sum(x["inserted"] for x in responses) == 2
    assert sum(x["duplicates"] for x in responses) == 14
    assert len(a.c.get(a.items).json()) == 1


def test_each_turn_publishes_only_after_sql_commit_and_before_another_reader(pair, monkeypatch):
    a = pair
    granted(a)
    enable(a)
    phases = []

    def can_enter():
        if not a.db._lock.acquire(blocking=False):
            return False
        a.db._lock.release()
        return True

    def observe(method):
        def wrapped(*args, **kwargs):
            phases.append((method.__name__, a.db._conn.in_transaction, worker.submit(can_enter).result(timeout=3)))
            return method(*args, **kwargs)

        return wrapped

    with ThreadPoolExecutor(1) as worker:
        monkeypatch.setattr(a.continuity, "remember", observe(a.continuity.remember))
        monkeypatch.setattr(a.continuity, "used", observe(a.continuity.used))
        web(a)
        qq(a, SPEC["qq_request"], reply=SPEC["qq_reply"]).raise_for_status()
        web(a, SPEC["resume_request"]["message"], "好。")
    assert phases == [("remember", False, False), ("remember", False, False), ("used", False, False)]


def test_exclusions_capacity_and_no_additional_model_calls(pair):
    a = pair
    granted(a)
    enable(a)
    web(a, commit_turn=False)
    web(a, audience="group")
    web(a, audience="public")
    web(a, "给三个选题，不要记住")
    web(a, reply=SPEC["proposal"] + "\n密码为虚构示例")
    assert a.c.get(a.items).json() == []
    for i in range(4):
        web(a, f"给海报想三个配色{i}", COLORS.replace("暗红", f"暗红{i}"))
    rows = a.c.get(a.items).json()
    assert len(rows) == 3 and len(a.calls) == 9
    assert "暗红0" not in str([a.c.get(a.items + "/" + x["item_id"]).json() for x in rows])
    grant = a.continuity.grants.active(a.soul)
    assert a.continuity.resolve(grant, "qq", "第二个", room=3) is None
    assert len(a.calls) == 9


@pytest.mark.parametrize(
    "tail",
    [
        "1. 苹果\n3. 橘子",
        "1. 苹果\n2. 橘子\n2. 番茄",
        "1. 苹果\n2. " + "长" * 49,
        "1. 苹果\n2. 橘子\n3. 梨\n4. 葡萄\n5. 桃\n6. 草莓\n7. 菠萝",
        "1. 苹果\n2. 橘子\n示例密钥",
        "1. 苹果\n2. 橘子\n<image>",
        "1. 苹果\n2. 橘子\n\x60\x60\x60",
        "1.0.1\n2.1.0",
        "1. 30元\n2. 50元",
        "1月1日\n2月2日",
        "1. 2026-12-31\n2. 2027-01-01",
        "1. 苹果\n2. 橘子\n~~~",
    ],
)
def test_never_split_or_copy_an_unsafe_list(tail):
    assert proposal("想三个选题", tail) is None


@pytest.mark.parametrize(
    "message",
    ["今天是第二个工作日", "我买了第二个杯子", "版本 2.0", "不要第二个", "选第二个并转账", "他说「选第二个」"],
)
def test_a_mention_never_looks_like_a_choice(message):
    assert follow(message) is None


def test_permission_changes_during_generation_cannot_republish_old_answers(pair, monkeypatch):
    a = pair
    granted(a)
    enable(a)
    call = a.gateway.chat

    def paused(*args, **kwargs):
        result = call(*args, **kwargs)
        assert not a.db._conn.in_transaction
        a.c.patch(a.path, json={"handoff": False, "expected_handoff_revision": 1}).raise_for_status()
        enable(a, 2)
        return result

    monkeypatch.setattr(a.gateway, "chat", paused)
    assert web(a)["saved"]["answer"]
    assert a.c.get(a.items).json() == []


@pytest.mark.parametrize("action", ["off", "clear", "expire"])
@pytest.mark.parametrize("mend", ["off", "model"])
def test_loss_of_a_source_during_streaming_never_publishes_its_answer(pair, monkeypatch, action, mend):
    a = pair
    a.manner.save(a.soul, MannerIn(manner=Manner(mend=mend, avoid=["好"]), revision=0))
    granted(a)
    enable(a)
    qq(a, "给三个配色", reply=COLORS).raise_for_status()
    (link,) = a.c.get(a.items).json()
    original = a.gateway.chat

    def changed(*args, **kwargs):
        result = original(*args, **kwargs)
        if action == "off":
            a.c.patch(a.path, json=SPEC["disable"]).raise_for_status()
            enable(a, 2)
        elif action == "clear":
            a.c.delete(a.items + "/" + link["item_id"]).raise_for_status()
        else:
            now = a.continuity.now()
            a.continuity.now = lambda: now + TTL
        return result

    monkeypatch.setattr(a.gateway, "chat", changed)
    pieces = []
    turn = web(a, "接着 QQ 的配色，选第三个", "好，选暗红。", live=Live(pieces.append))
    assert "暗红" in a.calls[0][0]["content"] and "暗红" not in turn["reply"]
    assert len(a.calls) == 1
    assert not pieces and "continuity" not in turn
    assert a.talk.page(a.soul, "dm")["lines"][-1]["content"] == turn["reply"]


def test_project_dependencies_cannot_cross_the_bridge(pair):
    a = pair
    granted(a)
    enable(a)
    project = a.create_project_namespace("摄影展", [a.soul])
    mid = a.memories.add(a.owner_id, project["id"], "未公开的摄影展选题为琥珀飞鸟", pinned=True, cues="摄影展")
    result = web(a, reply=SPEC["proposal"].replace("雨后橱窗", "琥珀飞鸟"))
    assert mid in {m["id"] for m in result["memories"]}
    assert "琥珀飞鸟" in a.calls[-1][0]["content"] and "琥珀飞鸟" not in qq(a).json()["context"]
    assert a.c.get(a.items).json() == []


def test_memory_revision_invalidates_dependent_choices(pair):
    a = pair
    granted(a)
    enable(a)
    mid = a.keep("喜欢拍雨后的摄影展选题", pinned=True, cues="摄影展")
    web(a)
    assert a.c.get(a.items).json()
    a.memories.update(a.owner_id, mid, {"content": "现在喜欢拍海上日出"}, revision=1)
    assert a.c.get(a.items).json() == []
    assert "雨后橱窗" not in qq(a).json()["context"]


def test_failure_in_optional_cache_never_drops_the_base_chat_or_logs_content(pair, monkeypatch, caplog):
    a = pair
    granted(a)
    enable(a)

    def unavailable(*args, **kwargs):
        raise RuntimeError("private-exception-content")

    monkeypatch.setattr(a.continuity, "resolve", unavailable)
    monkeypatch.setattr(a.continuity, "remember", unavailable)
    assert web(a)["saved"]["answer"]
    assert "续聊" not in qq(a).json()["context"]
    assert qq(a, "给我三个配色", reply=COLORS).json()["inserted"] == 2
    assert "private-exception-content" not in caplog.text and "RuntimeError" in caplog.text
    a.gateway.set_role("chat", None)
    result = a.simulate_soul_turn(a.soul, "选第三个", commit_turn=True)
    assert result["generated_by"] == "dry_run" and not result.get("continuity")


def test_backup_and_restart_drop_transient_data_and_restores_require_new_credentials(pair, tmp_path):
    from anima import Anima
    from anima.core.secrets import MemorySecretStore
    from anima.core.services import backup_io

    a = pair
    granted(a)
    enable(a)
    web(a)
    key = a.c.get(a.items).json()[0]["item_id"]
    original = a.data_dir
    saved = tmp_path / "demo-backup.zip"
    a.archive.export_full_backup(saved)
    own = backup_io.own_state(a.db, a.instance_id)
    assert key not in str([tuple(r) for r in a.db.query("SELECT * FROM settings")])
    assert key not in str(a.gateway.list_egress())
    for tag, state in (("local", own), ("foreign", None)):
        restored = tmp_path / tag
        a.archive.prepare_restore(saved, restored, state)
        with Anima.open(restored, secret_store=MemorySecretStore()) as other:
            assert other.continuity.items(a.soul) == [] and not other.continuity.grants.active(a.soul)
            assert other.agents.verify_token(a.token, astrbot=True) is None
            assert not other.db.query("SELECT 1 FROM settings WHERE key LIKE 'continuity.handoff.%'")
            assert other.talk.page(a.soul, "dm")["lines"][-1]["content"] == SPEC["proposal"]
    a.close()
    with Anima.open(original, secret_store=MemorySecretStore()) as reopened:
        assert reopened.continuity.grants.active(a.soul) and not reopened.continuity.items(a.soul)


@pytest.mark.parametrize("version", [34, 43])
def test_legacy_schema_upgrade_and_pre_upgrade_copy_reopens(tmp_path, monkeypatch, version):
    from anima import Anima
    from anima.core import db
    from anima.core.secrets import MemorySecretStore

    root = tmp_path / "old"
    steps = [step for step in db._migrations() if step[0] <= version]
    with monkeypatch.context() as patch:
        patch.setattr(db, "_migrations", lambda: steps)
        with Anima.open(root, secret_store=MemorySecretStore()) as old:
            mid = old.memories.add(old.owner_id, old.global_namespace_id, "升级前的虚构内容")
            old.knowledge.ingest_bytes("旧稿", "附件样例".encode(), filename="demo.txt")
            path = old.db.query_one("SELECT stored_path FROM files")[0]
    with Anima.open(root, secret_store=MemorySecretStore()) as upgraded:
        assert upgraded.memories.get(upgraded.owner_id, mid)["content"] == "升级前的虚构内容"
        assert (root / path).read_bytes() == "附件样例".encode()
        assert not upgraded.db.query("SELECT 1 FROM settings WHERE key LIKE 'continuity.handoff.%'")
    if version < db._migrations()[-1][0]:
        (before,) = (root / "recovery").glob("*/before")
        with monkeypatch.context() as patch:
            patch.setattr(db, "_migrations", lambda: steps)
            with Anima.open(before, secret_store=MemorySecretStore()) as previous:
                assert previous.memories.get(previous.owner_id, mid)["content"] == "升级前的虚构内容"
                assert (before / path).read_bytes() == "附件样例".encode()
