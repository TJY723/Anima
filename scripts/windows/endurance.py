"""Run a bounded, offline desktop endurance test in a temporary Windows profile.

The real installed Python runtime serves requests. A private pipe stands in for
the tray so the test can exercise its one-use tickets and session lifetime. No
user configuration, existing server, credentials or model endpoint is needed.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import queue
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

import httpx


def utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def private_environment(home: Path, port: int) -> dict[str, str]:
    safe = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "SYSTEMROOT",
            "SYSTEMDRIVE",
            "COMSPEC",
            "WINDIR",
            "PATHEXT",
            "PROGRAMFILES",
            "PROGRAMFILES(X86)",
            "PROGRAMW6432",
            "PROCESSOR_ARCHITECTURE",
            "NUMBER_OF_PROCESSORS",
            "PROGRAMDATA",
        }
    }
    local = home / "AppData/Local"
    tmp = home / "Temp"
    tmp.mkdir(parents=True)
    root = Path(os.environ["SystemRoot"])
    safe.update(
        HOME=str(home),
        USERPROFILE=str(home),
        APPDATA=str(home / "AppData/Roaming"),
        LOCALAPPDATA=str(local),
        TMP=str(tmp),
        TEMP=str(tmp),
        ANIMA_PORT=str(port),
        ANIMA_NO_BROWSER="1",
        ANIMA_SCAN_DRIVES="0",
        ANIMA_DATA=str(local / "Anima"),
        NO_PROXY="127.0.0.1,localhost",
        PATH=os.pathsep.join([str(root / "System32"), str(root)]),
    )
    return safe


def install(setup: Path, env: dict[str, str], client: httpx.Client) -> Path:
    project = Path(__file__).resolve().parents[2] / "pyproject.toml"
    version = tomllib.loads(project.read_text(encoding="utf8"))["project"]["version"]
    folder = Path(env["LOCALAPPDATA"]) / "Programs/Anima" / version.replace("rc", "-rc.")
    executable = folder / "Anima.exe"
    runtime = folder / "runtime/python.exe"
    options = dict(cwd=env["HOME"], env=env, check=True, timeout=120, creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        subprocess.run([setup], **options)
        assert runtime.is_file() and executable.is_file()
        for _ in range(240):
            try:
                health = client.get("/api/health").raise_for_status().json()
                assert health["version"] == version and not health["remote_mode"]
                assert client.get("/api/overview").status_code == 401
                break
            except httpx.TransportError:
                time.sleep(0.25)
        else:
            raise TimeoutError("Installer startup timeout")
    finally:
        if executable.is_file():
            subprocess.run([executable, "--exit"], **options)
    for _ in range(100):
        try:
            client.get("/api/health", timeout=1)
        except httpx.TransportError:
            time.sleep(0.5)
            return runtime
        time.sleep(0.2)
    raise TimeoutError("Installer shutdown timeout")


@contextmanager
def desktop(runtime: Path, env: dict[str, str], client: httpx.Client):
    command = [runtime, "-B", "-X", "utf8", "-m", "anima.server.desktop", env["ANIMA_PORT"]]
    with subprocess.Popen(
        command,
        cwd=runtime.parents[1],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        env=env,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as proc:
        replies = queue.Queue()

        def read():
            for line in proc.stdout:
                replies.put(line.strip())
            replies.put(b"closed")

        def unlock():
            proc.stdin.write(b"open\n")
            proc.stdin.flush()
            line = replies.get(timeout=10)
            assert line.startswith(b"ANIMA_OPEN ")
            body = {"ticket": line.split(maxsplit=1)[1].decode("ascii")}
            path = "/api/access/exchange"
            result = client.post(path, json=body).raise_for_status().json()
            assert client.post(path, json=body).status_code == 401
            return {"X-Anima-Owner-Token": result["session"]}

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        try:
            assert replies.get(timeout=60) == b"ANIMA_READY"
            yield unlock
        finally:
            proc.stdin.close()
            try:
                assert proc.wait(timeout=25) == 0
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=10)
                raise
            reader.join(timeout=2)


def snapshot(client: httpx.Client, owner: dict, memories: int, events: int) -> None:
    raw = client.get("/api/archive/backup", headers=owner).raise_for_status().content
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["counts"]["memories"] == memories
        assert manifest["counts"]["events"] == events
        assert set(archive.namelist()) == set(manifest["checksums"]) | {"manifest.json"}
        for path, digest in manifest["checksums"].items():
            assert hashlib.sha256(archive.read(path)).hexdigest() == digest
        with tempfile.TemporaryDirectory(prefix="anima-verify-") as temp:
            path = Path(temp) / "anima.db"
            path.write_bytes(archive.read("anima.db"))
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
                assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
                assert not db.execute("PRAGMA foreign_key_check").fetchone()


class Traffic:
    """Clients share a project. Only one can see the owner's private memory."""

    def __init__(self, client: httpx.Client, unlock, home: Path):
        self.client, self.unlock = client, unlock
        self.owner = self.first = unlock()
        self.started = time.monotonic()
        self.next_renewal = 8 * 3600
        self.next_backup = 0
        self.cursor = 0
        info = self.request("GET", "overview")
        assert Path(info["data_dir"]).resolve() == (home / "AppData/Local/Anima").resolve()
        assert not info["dreaming"]["configured"] and not info["stats"]["memories"]
        self.agents = [
            self.request("POST", "agents", {"name": name, "share_global": i == 0})["id"]
            for i, name in enumerate(["Aster", "Birch"])
        ]
        self.tokens = [self.issue(i) for i in range(2)]
        self.request(
            "POST",
            "memories",
            {"content": "私有示例 夜蓝色蓝图", "namespace_id": info["global_namespace_id"], "visibility": "private"},
        )
        self.pid = self.request(
            "POST", "namespaces/projects", {"title": "QA", "member_soul_ids": self.agents, "can_write": True}
        )["id"]
        self.request("POST", "namespaces/projects", {"title": "unshared"})
        self.task = self.request("POST", f"projects/{self.pid}/tasks", {"title": "复核", "requirements": "核对清单"})[
            "id"
        ]
        self.counts = dict(
            cycles=0,
            accepted_edits=0,
            rejected_stale_edits=0,
            duplicate_events=0,
            revocations=0,
            snapshots=0,
            renewals=0,
            expired=False,
            restart_verified=False,
        )
        self.latencies: list[float] = []

    def request(self, method: str, path: str, body: dict | None = None, headers=None):
        return (
            self.client.request(method, "/api/" + path, json=body, headers=headers or self.owner)
            .raise_for_status()
            .json()
        )

    def issue(self, index: int) -> tuple[str, dict]:
        record = self.request("POST", f"agents/{self.agents[index]}/tokens", {"label": "temporary"})
        return record["id"], {"Authorization": "Bearer " + record["token"]}

    def mcp(self, index: int, name: str, **args) -> dict:
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}
        return self.client.post("/mcp", json=body, headers=self.tokens[index][1]).raise_for_status().json()["result"]

    def edit(self, index: int, revision: int) -> dict:
        return self.mcp(
            index,
            "update_project_task",
            project_id=self.pid,
            task_id=self.task,
            revision=revision,
            progress=revision % 100,
            handoff=f"client-{index}/{revision}",
            next_step="复核",
        )

    def check_sessions(self):
        elapsed = time.monotonic() - self.started
        status = self.client.get("/api/access/check", headers=self.first).status_code
        if elapsed > 16 * 3600 + 2:
            assert status == 401
            self.counts["expired"] = True
        elif elapsed < 16 * 3600 - 2:
            assert status == 200
        if elapsed >= self.next_renewal:
            self.owner = self.unlock()
            self.next_renewal += 8 * 3600
            self.counts["renewals"] += 1
        assert self.client.get("/api/access/check", headers=self.owner).status_code == 200

    def backup(self):
        snapshot(self.client, self.owner, self.counts["cycles"] + 1, self.counts["cycles"])
        self.counts["snapshots"] += 1

    def rotate(self, index: int):
        tid, old = self.tokens[index]
        self.request("DELETE", "tokens/" + tid)
        assert self.client.post("/mcp", json={}, headers=old).status_code == 401
        self.tokens[index] = self.issue(index)
        self.counts["revocations"] += 1

    def cycle(self, pool: ThreadPoolExecutor):
        start = time.monotonic()
        self.check_sessions()
        n = self.counts["cycles"] + 1
        # Race two real HTTP calls against the same revision. Confirm the winner
        # by reading it back as the other client, including unchanged fields.
        futures = [pool.submit(self.edit, i, n) for i in range(2)]
        results = [job.result(timeout=18) for job in futures]
        assert sum(int(r["isError"]) for r in results) == 1
        winner = int(results[0]["isError"])
        assert results[winner]["structuredContent"]["revision"] == n + 1
        check = self.mcp(1 - winner, "get_project", project_id=self.pid)["structuredContent"]["tasks"][0]
        assert check["handoff"] == f"client-{winner}/{n}" and check["requirements"] == "核对清单"
        assert check["author_id"] == self.agents[winner]
        self.counts["accepted_edits"] += 1
        self.counts["rejected_stale_edits"] += 1
        index = n % 2
        assert [p["id"] for p in self.mcp(index, "list_projects")["structuredContent"]["projects"]] == [self.pid]
        assert self.client.get("/api/overview", headers=self.tokens[index][1]).status_code == 403
        for agent, audience in ((0, "dm"), (0, "group"), (1, "dm")):
            recall = self.mcp(agent, "recall_memory", audience=audience, query="夜蓝色", mode="eco")[
                "structuredContent"
            ]
            assert ("私有示例" in json.dumps(recall, ensure_ascii=False)) == (agent == 0 and audience == "dm")
        mid = self.mcp(index, "remember", content=f"巡检记录 样本 {n:07d}")["structuredContent"]["memory_id"]
        feed = self.request("GET", f"memories/feed?after={self.cursor}")
        assert not feed["more"] and mid in {m["id"] for m in feed["items"]}
        self.cursor = feed["cursor"]
        assert not self.request("GET", f"memories/feed?after={self.cursor}")["items"]
        events = {
            "external_session_id": f"direct-{index}",
            "audience": "dm",
            "events": [
                {"role": "user", "external_event_id": f"example-{n}", "content": f"测试对话 {n}，先给出结论。"},
            ],
        }
        for expected in (1, 0):
            result = self.request("POST", "v1/events", events, self.tokens[index][1])
            assert result["inserted"] == expected
        self.counts["duplicate_events"] += 1
        self.counts["cycles"] = n
        if start - self.started >= self.next_backup:
            self.backup()
            self.rotate(self.counts["revocations"] % 2)
            self.next_backup += 3600
        self.latencies.append(time.monotonic() - start)

    def finish(self):
        self.check_sessions()
        self.backup()
        assert self.request("POST", "access/lock", {})["locked"]
        assert self.client.get("/api/overview", headers=self.owner).status_code == 401
        self.owner = self.unlock()
        self.backup()

    def restart(self, unlock):
        assert self.client.get("/api/overview", headers=self.owner).status_code == 401
        self.owner = unlock()
        n = self.counts["cycles"]
        assert self.request("GET", "overview")["stats"]["memories"] == n + 1
        for index in range(2):
            data = self.mcp(index, "get_project", project_id=self.pid)["structuredContent"]
            assert data["tasks"][0]["revision"] == n + 1
        self.backup()
        self.counts["restart_verified"] = True

    def summary(self) -> dict:
        ordered = sorted(self.latencies)
        return {
            **self.counts,
            "elapsed_s": round(time.monotonic() - self.started, 2),
            "p95_cycle_ms": round(1000 * ordered[int(0.95 * len(ordered))], 1) if ordered else None,
            "max_cycle_ms": round(1000 * ordered[-1], 1) if ordered else None,
        }


def exercise(args, report):
    with tempfile.TemporaryDirectory(prefix="anima-run-") as folder, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        home = Path(folder) / "Example 验收"
        env = private_environment(home, port)
        base = f"http://127.0.0.1:{port}"
        with httpx.Client(base_url=base, trust_env=False, timeout=15, headers={"X-Anima-Client": "qa"}) as client:
            runtime = install(args.setup, env, client)
            with desktop(runtime, env, client) as unlock, ThreadPoolExecutor(max_workers=2) as pool:
                traffic = Traffic(client, unlock, home)
                deadline = traffic.started + args.seconds
                prev = traffic.started
                gap = 0.0
                while True:
                    now = time.monotonic()
                    gap = max(gap, now - prev)
                    prev = now
                    traffic.cycle(pool)
                    report("running", max_gap_s=round(gap, 2), **traffic.summary())
                    if now >= deadline:
                        break
                    time.sleep(max(0, min(deadline, now + args.interval) - time.monotonic()))
                traffic.finish()
                if args.seconds >= 16 * 3600 + 5:
                    assert traffic.counts["expired"]
            with desktop(runtime, env, client) as unlock:
                traffic.restart(unlock)
            return traffic.summary()


def main():
    if sys.platform != "win32" or not __debug__:
        raise SystemExit("Use Windows with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("setup", type=Path)
    parser.add_argument("--seconds", type=int, default=30)
    parser.add_argument("--interval", type=int, default=5)
    parser.add_argument("--report", type=Path, help="New status JSON file, updated after each cycle")
    args = parser.parse_args()
    if not (1 <= args.seconds <= 86400 and 1 <= args.interval <= 600):
        parser.error("Use a duration of 1–86400 seconds and an interval of 1–600 seconds")
    args.setup = args.setup.resolve(strict=True)
    with args.setup.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if args.report:
        args.report.touch(exist_ok=False)
    info = dict(started=utc(), installer_sha256=digest, duration_s=args.seconds, interval_s=args.interval)

    def report(state, **extra):
        info.update(state=state, updated=utc(), **extra)
        text = json.dumps(info, indent=2)
        if args.report:
            with tempfile.NamedTemporaryFile(dir=args.report.parent, mode="w", encoding="utf8", delete=False) as temp:
                temp.write(text + "\n")
            Path(temp.name).replace(args.report)
        if state != "running":
            print(text, flush=True)

    report("starting")
    try:
        summary = exercise(args, report)
    except BaseException as exc:
        report("failed", error_type=type(exc).__name__)
        raise
    report("passed", **summary)


if __name__ == "__main__":
    main()
