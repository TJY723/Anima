"""The actual standalone plugin and the browser API talk to the same isolated server."""

import asyncio
import json

import httpx
from astrbot_plugin_anima.bridge import Bridge, Endpoint

from test_astrbot_links import MANAGE
from test_continuity import SPEC, pair  # noqa: F401
from test_remembering import s  # noqa: F401


def simulate(a, request, answer, *following):
    a.answers.extend([answer, *following])
    result = a.c.post(f"/api/souls/{a.soul}/simulate/stream", json=request).raise_for_status()
    frames = [json.loads(line) for line in result.text.splitlines()]
    assert frames and "done" in frames[-1]
    return frames[-1]["done"], frames


def test_the_existing_plugin_pairs_and_hands_a_choice_back_to_the_stream(pair):  # noqa: F811
    a = pair
    fresh = (
        a.c.post(
            MANAGE + "?pair=true", json={"account_ids": [a.me], "adapter_id": "demo", "mode": "both", "soul_id": a.soul}
        )
        .raise_for_status()
        .json()
    )
    path = MANAGE + "/" + fresh["id"]

    async def conversation():
        target = Endpoint.parse("anima1 http://localhost:8730 " + fresh["token"])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=a.c.app)) as client:
            channel = Bridge(target, client)
            await channel.connect()
            tag = channel.accept("qq", "demo", "001234")
            assert tag and not channel.accept("qq", "demo", "009999")
            before = a.c.get(MANAGE).json()[0]
            assert {k: before[k] for k in SPEC["disabled"]} == SPEC["disabled"]
            a.c.patch(path, json=SPEC["enable"]).raise_for_status()
            first, _ = simulate(a, SPEC["web_request"], SPEC["proposal"])
            assert "continuity" not in first
            context, _ = await channel.recall(tag, SPEC["qq_question"])
            assert "雨后橱窗" in context and "街角旧书店" not in context
            for _ in range(2):
                await channel.capture(tag, SPEC["qq_request"], SPEC["qq_reply"], "msg-02", "demo-conv")
            assert len(a.c.get(a.items).json()) == 2
            second, _ = simulate(a, SPEC["resume_request"], "行，换到低机位。")
            assert "低机位" in a.calls[-1][0]["content"] and "俯拍" not in a.calls[-1][0]["content"]
            assert second["evidence_check"] == SPEC["final_frame"]["evidence_check"]
            receipt = second["continuity"]
            assert receipt.keys() == SPEC["final_frame"]["continuity"].keys()
            assert receipt["source"] == "qq" and receipt["used"] and len(a.calls) == 2
            detail = a.items + "/" + receipt["item_id"]
            assert a.c.get(detail).json()["selected"] == 3
            for stale in [True, False]:
                if stale:
                    assert a.c.patch(path, json=SPEC["enable"]).status_code == 409
                    assert a.c.get(detail).status_code == 200
                else:
                    a.c.patch(path, json=SPEC["disable"]).raise_for_status()
                    assert a.c.get(detail).status_code == 404
                    assert "雨后橱窗" not in (await channel.recall(tag, SPEC["qq_question"]))[0]

    asyncio.run(conversation())


def test_legacy_sign_clients_and_the_final_evidence_frame(pair):  # noqa: F811
    a = pair
    path = f"/api/souls/{a.soul}/manner"
    reading = a.c.put(path, json=SPEC["manner_request"]).raise_for_status().json()
    assert reading["sign_modes"] == ["direct", "contains", "exact"] and reading["sign_idle_seconds"] == 900
    again = a.c.put(path, json={"revision": 1, "manner": {"signs": [SPEC["legacy_sign"]]}}).raise_for_status().json()
    assert again["manner"]["signs"] == SPEC["manner_request"]["manner"]["signs"]
    result, frames = simulate(a, SPEC["evidence_request"], "我记不清了，但你那天穿白衬衫。")
    assert "白衬衫" not in str(frames) and result["evidence_check"] == SPEC["local_fallback"]
    assert "continuity" not in result and len(a.calls) == 1
    failed = {**SPEC["evidence_request"], "turn": "demo-safe-0002", "review_memory": True}
    result, frames = simulate(a, failed, "我记不清了，但你那天穿白衬衫。", None)
    assert "白衬衫" not in str(frames) and result["evidence_check"] == SPEC["failed_review"]
    assert len(a.calls) == 3
    mid = a.keep("用户周三去摄影展", cues="摄影展", temporal="planned")
    body = {"message": "我现在周几去摄影展？", "use_llm": True, "commit_turn": True, "turn": "demo-plan-0001"}
    result, _ = simulate(a, body, "是周三。")
    assert result["evidence_check"] == SPEC["supported"] and result["receipt"]["memories"][0]["id"] == mid
    move = {**body, "turn": "demo-plan-0002", "message": "改到周五"}
    correction, _ = simulate(a, move, "好，先按周五。")
    assert correction["correction"].keys() == SPEC["correction"].keys()
    cid = correction["correction"]["candidate_id"]
    a.c.post(f"/api/dreaming/candidates/{cid}/reject").raise_for_status()
    edited = a.c.patch("/api/memories/" + mid, json=SPEC["memory_edit"]).raise_for_status().json()
    assert edited["revision"] == 2 and edited["affected_reminders"] == []
    undo = SPEC["undo_edit"]
    a.c.post("/api/memories/edits", json={**undo, "items": [{**undo["items"][0], "id": mid}]}).raise_for_status()
    assert a.c.get("/api/memories/" + mid).json()["content"] == "用户周三去摄影展"
