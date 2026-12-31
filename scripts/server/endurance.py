"""Bounded Compose soak with disposable accounts, a real adapter and no external model."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import secrets
import sys
import tempfile
import time
from contextlib import ExitStack
from datetime import datetime, timezone
from pathlib import Path

import httpx
from smoke import ROOT, SECRET, docker, isolated, pair, start


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


async def exercise(args, compose, c, report):
    sys.path.insert(0, str(ROOT / "adapters/astrbot"))
    from astrbot_plugin_anima.bridge import Bridge, Endpoint, Refused

    original = start(compose, c)
    h = pair(compose, c)
    first = time.monotonic()
    initial = c.get("/api/overview", headers=h).raise_for_status().json()
    people = [
        initial["owner_id"],
        c.post("/api/people", json={"name": "Guest"}, headers=h).raise_for_status().json()["id"],
    ]
    role = c.post("/api/characters", headers=h, json={"name": "River", "preset": "full_soul", "share_global": True})
    soul = role.raise_for_status().json()["id"]
    private = "本轮偏好 " + secrets.token_hex(8)
    c.post(
        "/api/memories",
        headers=h,
        json={"pinned": True, "namespace_id": initial["global_namespace_id"], "content": private},
    ).raise_for_status()
    ids = []
    for i, owner in enumerate(people):
        row = c.post(
            "/api/people/" + owner + "/accounts",
            headers=h,
            json={"platform": "qq", "external_id": "001" + str(i), "confirmed": True},
        )
        ids.append(row.raise_for_status().json()["id"])

    def issue(adapter):
        row = c.post(
            "/api/astrbot/links?pair=true",
            headers=h,
            json={"adapter_id": adapter, "soul_id": soul, "account_ids": ids, "mode": "both"},
        )
        return row.raise_for_status().json()

    # Use the real DSH routes alongside the two AstrBot senders. A linked
    # workspace must survive session rotation without widening its scope.
    def invitation(shared: bool):
        return (
            c.post(
                "/api/dsh/links",
                headers=h,
                json={"soul_id": soul, "include_global": shared},
            )
            .raise_for_status()
            .json()
        )

    def exchange_dsh(grant, workspace):
        return c.post(
            "/api/access/dsh",
            headers={"X-Anima-Client": "smoke", "X-Anima-Pairing": grant["token"]},
            json={"workspace": workspace},
        )

    workspaces = [secrets.token_hex(32) for _ in people]
    grants = [invitation(shared) for shared in (True, False)]
    tokens = [exchange_dsh(g, ws).raise_for_status().json()["token"] for g, ws in zip(grants, workspaces, strict=True)]
    pending = invitation(True)

    def recall_dsh(index, workspace):
        return c.post(
            "/api/v1/dsh/recall",
            headers={"Authorization": "Bearer " + tokens[index]},
            json={"workspace": workspace, "message": "本轮偏好"},
        )

    def check_dsh():
        for i, workspace in enumerate(workspaces):
            text = recall_dsh(i, workspace).raise_for_status().json()["context"]
            assert (private in text) == (i == 0)
            assert recall_dsh(i, workspaces[1 - i]).status_code == 403
        links = c.get("/api/dsh/links", headers=h).raise_for_status().json()
        counts = {link["token_id"]: link["last_recall_count"] for link in links if link["state"] == "paired"}
        assert counts == {grants[0]["id"]: 1, grants[1]["id"]: 0}

    current = issue("demo")
    unused = issue("unused")
    browser_code = compose("exec", "-T", "anima", "pair").decode().strip()
    issued = time.monotonic()
    endpoint = Endpoint.parse(f"anima1 {c.base_url} {current['token']}")
    summary = dict(
        cycles=0,
        elapsed_s=0,
        max_gap_s=0,
        max_turn_ms=0,
        duplicates=0,
        dsh_workspace_checks=0,
        dsh_revoked=False,
        codes_expired=False,
        session_expired=False,
        restart_verified=False,
        revoked=False,
    )

    def verify_counts():
        view = c.get("/api/overview", headers=h).raise_for_status().json()
        assert view["owner_id"] == people[0] and view["stats"]["events"] == summary["cycles"] * 4
        for user in people:
            result = c.get("/api/people/" + user + "/relationships/" + soul, headers=h).raise_for_status()
            assert result.json()["messages"] == summary["cycles"]

    async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=6) as http:
        bridge = Bridge(endpoint, http)
        key = await bridge.connect()
        previous = first
        deadline = first + args.seconds
        while True:
            tick = time.monotonic()
            elapsed = tick - first
            summary["max_gap_s"] = round(max(summary["max_gap_s"], tick - previous), 2)
            previous = tick
            if tick - issued > 302 and not summary["codes_expired"]:
                assert (
                    c.post("/api/access/login", headers={SECRET: browser_code, "X-Anima-Client": "smoke"}).status_code
                    == 401
                )
                assert (
                    c.post(
                        "/api/access/astrbot", headers={"X-Anima-Pairing": unused["token"], "X-Anima-Client": "astrbot"}
                    ).status_code
                    == 401
                )
                assert exchange_dsh(pending, workspaces[0]).status_code == 401
                summary["codes_expired"] = True
            if not summary["session_expired"]:
                status = c.get("/api/overview", headers=h).status_code
                if elapsed < 16 * 3600 - 5:
                    assert status == 200
                if elapsed > 16 * 3600 + 2:
                    assert status == 401
                if status == 401:
                    h = pair(compose, c)
                    summary["session_expired"] = True
            await bridge.connect()
            assert bridge.accept("qq", "demo", "unknown") is None

            async def exchange(i):
                started = time.monotonic()
                tag = bridge.accept("qq", "demo", "001" + str(i))
                assert tag
                message = "先给我一个简单的例子。"
                hint, voice = await bridge.recall(tag, message)
                assert voice == ""
                assert (private in hint) == (i == 0)
                for _ in range(2):
                    await bridge.capture(tag, message, "好，我们从一个例子开始。", str(summary["cycles"]), "session")
                return round((time.monotonic() - started) * 1000, 2)

            timing = await asyncio.gather(exchange(0), exchange(1))
            summary["max_turn_ms"] = max(summary["max_turn_ms"], *timing)
            summary["cycles"] += 1
            summary["duplicates"] += 2
            summary["elapsed_s"] = round(elapsed, 2)
            verify_counts()
            check_dsh()
            summary["dsh_workspace_checks"] += len(workspaces)
            report("running", **summary)
            if tick >= deadline:
                break
            await asyncio.sleep(max(0, min(tick + args.interval, deadline) - time.monotonic()))

        assert original != start(compose, c)
        assert c.get("/api/overview", headers=h).status_code == 401
        h = pair(compose, c)
        verify_counts()
        again = Bridge(endpoint, http)
        assert await again.connect(key) == key
        for i in range(len(people)):
            tag = again.accept("qq", "demo", "001" + str(i))
            assert tag
            hint, voice = await again.recall(tag, "偏好")
            assert voice == ""
            assert (private in hint) == (i == 0)
        check_dsh()
        summary["restart_verified"] = True
        c.delete("/api/tokens/" + grants[0]["id"], headers=h).raise_for_status()
        assert recall_dsh(0, workspaces[0]).status_code == 401
        assert recall_dsh(1, workspaces[1]).raise_for_status().json()["context"] == ""
        summary["dsh_revoked"] = True
        c.delete("/api/tokens/" + current["id"], headers=h).raise_for_status()
        try:
            await again.connect()
        except Refused:
            assert again.accept("qq", "demo", "0010") is None
            summary["revoked"] = True
        assert summary["revoked"]
        assert args.seconds < 310 or summary["codes_expired"]
        assert args.seconds < 16 * 3600 + 5 or summary["session_expired"]
        logs = compose("logs", "--no-color")
        protected = [key, private, browser_code, current["token"], h[SECRET], pending["token"], *workspaces, *tokens]
        protected.extend(g["token"] for g in grants)
        assert all(x.encode() not in logs for x in protected)
        summary["events"] = 4 * summary["cycles"]
        return summary


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=20)
    parser.add_argument("--interval", type=int, default=5)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--offline-zip", type=Path, help="Trusted offline ZIP with image already loaded locally")
    args = parser.parse_args()
    if not (1 <= args.seconds <= 86400 and 1 <= args.interval <= 600):
        parser.error("Invalid duration or interval")
    if args.report and (args.report.exists() or not args.report.parent.is_dir()):
        parser.error("Choose an unused report path in an existing folder")
    ctx = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").decode().strip()
    if not ctx.startswith(("unix://", "npipe://")) or os.environ.get("DOCKER_HOST"):
        raise SystemExit("Only a local Docker engine is supported.")
    info = dict(started=now(), duration_s=args.seconds, interval_s=args.interval)

    def report(state, **extra):
        info.update(updated=now(), state=state, **extra)
        text = json.dumps(info, indent=2)
        if args.report:
            with tempfile.NamedTemporaryFile(dir=args.report.parent, mode="w", encoding="utf8", delete=False) as file:
                file.write(text + "\n")
            Path(file.name).replace(args.report)
        if state != "running":
            print(text, flush=True)

    report("starting")
    try:
        with ExitStack() as resources:
            directory = None
            if args.offline_zip:
                from distribution_smoke import unpack

                base = Path(resources.enter_context(tempfile.TemporaryDirectory(prefix="anima-offline-")))
                directory = unpack(args.offline_zip, base.resolve())
                info["image"] = (directory / "deploy/image-id.txt").read_text("ascii").strip()
            compose, client = resources.enter_context(isolated(directory))
            result = asyncio.run(exercise(args, compose, client, report))
    except BaseException as exc:
        report("failed", error_type=type(exc).__name__)
        raise
    report("passed", **result)


if __name__ == "__main__":
    main()
