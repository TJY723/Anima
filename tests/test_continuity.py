"""1.5 manager and unmodified AstrBot wire formats, with invented identities only."""

import json
from pathlib import Path

import pytest

from access_helpers import owner_client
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
    item, = page.json()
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
