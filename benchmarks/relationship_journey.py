"""Replay twelve fictional weeks over the management and realtime HTTP APIs.

This is a deterministic continuity test, not a human study or a test of model prose.
The database is closed every week. No model connection is allowed.
"""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
from fastapi.testclient import TestClient

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.server import create_app

BASE = datetime(2026, 1, 5, 11, tzinfo=timezone.utc)
MARKER = "虚构的紫铜车票"
OWNER = ("qq", "demo-owner")
ALIAS = ("wechat", "demo-alias")
FRIEND = ("qq", "demo-friend")
STRANGER = ("wechat", "demo-stranger")


def offline(request):
    raise AssertionError("Unexpected outbound model request")


def run(root: Path) -> dict:
    checks: list[dict] = []
    inserted = 0
    storage = MemorySecretStore()
    transport = httpx.MockTransport(offline)

    def check(label, value):
        checks.append({"week": week, "check": label, "ok": bool(value)})

    def exercise(week, core, client, first, other, person, link):

        path = f"/api/people/{core.owner_id}/relationships/{first}"

        def read():
            return client.get(path).raise_for_status().json()

        def edit(**fields):
            return client.patch(path, json={"revision": read()["revision"], **fields}).raise_for_status().json()

        def say(soul, actor, lines, audience="dm", replay=False, phase="regular"):
            nonlocal inserted
            platform, account = actor
            instant = BASE + timedelta(weeks=week - 1)
            label = f"{week}-{soul}-{platform}-{account}-{audience}-{phase}"
            messages = [
                {
                    "content": line,
                    "sender_external_id": account,
                    "external_event_id": f"{label}-{i}",
                    "occurred_at": (instant + timedelta(hours=i)).isoformat(),
                }
                for i, line in enumerate(lines)
            ]
            batch = {"character_id": soul, "platform": platform, "external_session_id": label,
                     "audience": audience, "events": messages}
            result = client.post("/api/v1/events", json=batch).raise_for_status().json()
            inserted += result["inserted"]
            if result["inserted"] != len(lines):
                raise AssertionError("Failed to stage synthetic events")
            if replay:
                result = client.post("/api/v1/events", json=batch).raise_for_status().json()
                check("idempotent replay", result["duplicates"] == len(lines) and not result["inserted"])

        def view(soul, actor, audience="dm", query="紫铜车票"):
            result = client.post("/api/v1/recall", json={
                "principal_id": soul, "sender_platform": actor[0], "sender_external_id": actor[1],
                "query": query, "audience": audience, "mode": "eco", "rehearse": False,
            }).raise_for_status().json()
            sections = result["compiled_context"]["sections"]
            relation = next((s["text"] for s in sections if s["id"] == "relationship"), "")
            return relation, result["compiled_context"]["text"]

        if week == 1:
            say(first, OWNER, ["这次讨论，先说结论吧，对不对？"], replay=True, phase="intro")
            check("wait for more evidence", not read()["automatic"]["impression"])
            say(first, ALIAS, ["换个平台聊，直接给答案，对不对？", "明天早上再约，对不对？"], phase="intro")
            # Both preferences reach their evidence threshold only when the two accounts are combined.
            observed = read()
            counts = {s["id"]: s["count"] for s in observed["signals"]}
            check("combine confirmed aliases", counts.get("brief") == 2 and counts.get("habit") == 3)
            check("owner sees the observed phrase", "对不对" in observed["automatic"]["impression"])
            hints = [view(first, actor)[0] for actor in (OWNER, ALIAS)]
            check("both accounts recall meaning", all("结论" in h and "确认彼此是否理解" in h for h in hints))
            check("do not feed the speaker's phrase to the character", all("对不对" not in h for h in hints))
            edit(voice={"tone": "playful", "initiative": "idea", "avoid": ["尊敬的顾客"], "phrases": ["开船啦"]})
        if week == 3:
            muted = edit(muted=["brief"])
            check("mute a single inference", "结论" not in view(first, OWNER)[0] and muted["muted"] == ["brief"])
            edit(muted=[])
        if week == 4:
            check("temporary override", "听完" in view(first, OWNER, query="先听我说完")[0]
                  and "结论" in view(first, OWNER)[0])
            edit(attitude="先确认目的，再看路线。")
            check("manual correction", "先确认目的" in view(first, OWNER)[0])
        if week == 5:
            check("persist correction across restart", "先确认目的" in view(first, ALIAS)[0])
            edit(attitude=None, paused=True)
        if week == 6:
            check("pause persists", read()["paused"])
            edit(paused=False)

        before = read()["messages"]
        if week <= 4:
            focus = [f"第{week}周的计划，先说结论，对不对？", f"第{week}轮先讲结论吧"]
        elif week == 5:
            focus = ["我不想听结论", "先看一个例子", "先举个例子吧"]
        else:
            focus = [f"第{week}周想一步一步理解", f"这段路线第{week}版请分步骤讲"]
        ordinary = [f"航线第{week}周第{i}处标注已复核" for i in range(8)]
        say(first, ALIAS if week % 2 == 0 else OWNER, focus + ordinary)
        say(first, OWNER, ["别替我做", "给我点空间"], "group")
        say(first, STRANGER, ["先看个例子", "先举一个例子"])
        say(first, FRIEND, [f"第{week}天，听我说完", f"第{week}回我想先说完"])
        say(other, OWNER, [f"第{week}段先看个例子", f"章节{week}先举一个例子"])
        state = read()
        check("count only this pair", state["messages"] == before + (0 if week == 5 else len(focus + ordinary)))
        owner_hint, dm = view(first, OWNER)
        peer_hint, peer_view = view(first, FRIEND)
        other_hint, other_view = view(other, OWNER)
        group_hint, group = view(first, OWNER, "group")
        public_hint, public = view(first, OWNER, "public")
        stranger_hint, stranger = view(first, STRANGER)
        check("learn evolving preference", ("结论" if week <= 5 else "过程") in owner_hint)
        check("no cross-pair habits", "听完" in peer_hint and "例子" in other_hint and
              "例子" not in owner_hint and "空间" not in owner_hint and "听完" not in owner_hint)
        check("audience separation", not any([group_hint, public_hint, stranger_hint]) and "船长" in dm and
              "队长" in group and "船长" not in group and "队长" not in public)
        check("private memory and voice", MARKER in dm and "尊敬的顾客" in dm and
              all(s not in t for t in (peer_view, other_view, group, public, stranger)
                  for s in (MARKER, "船长", "尊敬的顾客")))
        if week >= 6:
            check("no old advice", "结论" not in owner_hint and "例子" not in owner_hint)
        if week == 12:
            valid = [signal["id"] for signal in state["signals"]]
            check("old cues roll off", "brief" not in valid and "habit" not in valid and "detail" in valid)
            core.people.unlink(core.owner_id, link["id"])
            check("unlink takes effect", not view(first, ALIAS)[0] and MARKER not in view(first, ALIAS)[1])
            core.people.link(person, *ALIAS)
            check("rebind uses new person", "听完" in view(first, ALIAS)[0] and MARKER not in view(first, ALIAS)[1])
        if core.gateway.list_egress():
            raise AssertionError("Unexpected egress log")

    for week in range(1, 13):
        with Anima.open(root, secret_store=storage, transport=transport) as core:
            if week == 1:
                first = core.characters.create("北风", share_global=True)
                other = core.characters.create("夏雨")
                person = core.people.save("同行者")["id"]
                core.people.link(person, *FRIEND)
                core.people.link(core.owner_id, *OWNER)
                link = core.people.link(core.owner_id, *ALIAS)
                core.people.set_address(core.owner_id, first, {"dm": "船长", "group": "队长", "public": ""})
                core.memories.add(core.owner_id, core.global_namespace_id, MARKER, visibility="private")
            owner = secrets.token_urlsafe()
            api = create_app(core, owner_token=owner)
            headers = {"X-Anima-Client": "benchmark", "X-Anima-Owner-Token": owner}
            with TestClient(api, base_url="http://127.0.0.1", headers=headers) as client:
                exercise(week, core, client, first, other, person, link)
    failed = [c for c in checks if not c["ok"]]
    return {"simulated_weeks": 12, "database_reopens": 11, "messages": inserted, "checks": len(checks),
            "passed": len(checks) - len(failed), "failed": failed}


if __name__ == "__main__":
    with TemporaryDirectory(prefix="anima-relationship-") as tmp:
        report = run(Path(tmp) / "sample")
        print(json.dumps(report, ensure_ascii=False, indent=2))
        raise SystemExit(int(bool(report["failed"])))
