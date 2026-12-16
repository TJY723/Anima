"""Desktop and worker lifecycle checks, always with a private temporary profile."""

import os
import socket
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

import httpx

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.worker import DreamWorker


def test_port_conflict_never_opens_or_upgrades_a_database(tmp_path):
    folder = tmp_path / "data"
    env = {k: v for k, v in os.environ.items() if not k.startswith("ANIMA_")}
    env["ANIMA_DATA"] = str(folder)
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        reserved.listen()
        port = reserved.getsockname()[1]
        with subprocess.Popen(
            [sys.executable, "-m", "anima.server.desktop", str(port)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
        ) as process:
            try:
                assert process.wait(timeout=15) == 4
                assert process.stdout.read() == b""
            finally:
                process.stdin.close()
    assert not (folder / "anima.db").exists()


def test_shutdown_does_not_send_another_chunk_or_lose_unread_work(tmp_path):
    pending = threading.Event()
    resume = threading.Event()
    calls = []

    def respond(req):
        calls.append(req.url.path)
        pending.set()
        assert resume.wait(10)
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"items":[]}'}}]})

    path = tmp_path / "db"
    with Anima.open(path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(respond)) as a:
        p = a.gateway.create_provider("Mock", "openai_compatible", "http://127.0.0.1:9999/v1")
        a.gateway.set_role("extraction", p["id"], "fixture")
        a.gateway.update_policy({"auto_extract": True})
        events = [EventIn("user", f"笔记 {n}", "2026-01-01T10:00:00Z") for n in range(90)]
        session = a.events.ingest("manual", "long", events)
        a.dreaming.enqueue_sessions([session.session_id])
        worker = DreamWorker(a)
        worker.start()
        try:
            assert pending.wait(5)
            with ThreadPoolExecutor(max_workers=1) as pool:
                done = pool.submit(worker.stop)
                try:
                    assert worker._stop.wait(5)
                    assert not done.done()
                finally:
                    resume.set()
                done.result(timeout=5)
        finally:
            resume.set()
            worker.stop()
        assert len(calls) == 1
        assert a.dreaming.list_jobs()[0]["state"] == "queued"
        assert a.dreaming.pending_event_stats()["unread_events"] == 50
    with Anima.open(path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(respond)) as b:
        b.dreaming.process_queued_jobs()
        assert b.dreaming.list_jobs()[0]["state"] == "done"
        assert b.dreaming.pending_event_stats()["unread_events"] == 0
        assert len(calls) == 3


def test_desktop_restores_twice_on_same_listener_and_expires_old_tabs(tmp_path):
    import time

    env = {k: v for k, v in os.environ.items() if not k.startswith("ANIMA_")}
    env["ANIMA_DATA"] = str(tmp_path / "clean")
    env["ANIMA_SCAN_DRIVES"] = "0"
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        port = reserved.getsockname()[1]
    with subprocess.Popen(
        [sys.executable, "-u", "-m", "anima.server.desktop", str(port)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
    ) as process, httpx.Client(base_url=f"http://127.0.0.1:{port}/api", trust_env=False,
                               headers={"X-Anima-Client": "desktop-test"}, timeout=3) as http:
        try:
            assert process.stdout.readline().strip() == b"ANIMA_READY"
            process.stdin.write(b"open\n")
            process.stdin.flush()
            ticket = process.stdout.readline().decode().split()[1]
            user = "X-Anima-Owner-Token"
            http.headers[user] = http.post("access/exchange", json={"ticket": ticket}).raise_for_status().json()["session"]
            backup = http.get("archive/backup").raise_for_status().content
            for number in range(1, 3):
                upload = http.post("uploads?filename=test.zip", content=backup).raise_for_status().json()
                plan = http.post("archive/restore/preview", json={"upload_id": upload["upload_id"]})
                receipt = http.post("archive/restore/confirm", json={
                    "preview_id": plan.raise_for_status().json()["preview_id"], "confirm": True,
                }).raise_for_status().json()
                expires = time.monotonic() + 12
                while time.monotonic() < expires:
                    try:
                        if http.get("health", timeout=1).json()["generation"] == receipt["generation"]:
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(0.1)
                else:
                    raise AssertionError("The restored desktop listener was not available")
                assert http.get("overview").status_code == 401
                token = http.post("access/exchange", json={"ticket": receipt["ticket"]})
                http.headers[user] = token.raise_for_status().json()["session"]
                state = http.get("archive/restore").raise_for_status().json()
                assert state["state"] == "complete" and len(state["points"]) == number
        finally:
            process.stdin.close()
            assert process.wait(timeout=15) == 0


def test_tray_settings_ticket_is_one_use_and_status_contains_only_counts(tmp_path):
    from queue import Queue

    env = {k: v for k, v in os.environ.items() if not k.startswith("ANIMA_")}
    env.update(ANIMA_DATA=str(tmp_path / "tray"), ANIMA_SCAN_DRIVES="0")
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        port = reserved.getsockname()[1]
    with subprocess.Popen(
        [sys.executable, "-u", "-m", "anima.server.desktop", str(port), "--tray"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
    ) as proc, httpx.Client(base_url=f"http://127.0.0.1:{port}/api", trust_env=False,
                           headers={"X-Anima-Client": "tray-test"}, timeout=8) as client:
        lines = Queue()

        def reader():
            for line in proc.stdout:
                lines.put(line.strip().decode("ascii"))

        def send(line):
            proc.stdin.write((line + "\n").encode("ascii"))
            proc.stdin.flush()

        threading.Thread(target=reader, daemon=True).start()
        try:
            assert lines.get(timeout=15) == "ANIMA_READY"
            send("settings")
            tag, once = lines.get(timeout=5).split()
            assert tag == "ANIMA_SETTINGS" and len(once) == 43
            session = client.post("access/exchange", json={"ticket": once}).raise_for_status().json()["session"]
            assert client.post("access/exchange", json={"ticket": once}).status_code == 401
            client.headers["X-Anima-Owner-Token"] = session
            send("status")
            assert lines.get(timeout=5) == "ANIMA_LINKS 0 0 0"
            char = client.post("characters", json={"name": "清晨"}).raise_for_status().json()
            code = client.post("dsh/links", json={"soul_id": char["id"]}).raise_for_status().json()
            client.post("access/dsh", headers={"X-Anima-Pairing": code["token"]},
                        json={"workspace": "e" * 64}).raise_for_status()
            send("status")
            assert lines.get(timeout=5) == "ANIMA_LINKS 1 0 0"
            with ThreadPoolExecutor(max_workers=1) as executor:
                general = executor.submit(client.get, "general")
                label, key, expected, action = lines.get(timeout=6).split()
                assert (label, expected, action) == ("ANIMA_STARTUP", "-", "read")
                send(f"startup {key} window")
                info = general.result(timeout=8).raise_for_status().json()
                assert info["startup"] == "window" and info["connections"]["dsh"] == 1
            client.delete("tokens/" + code["id"]).raise_for_status()
            send("status")
            assert lines.get(timeout=5) == "ANIMA_LINKS 0 0 0"
        finally:
            proc.stdin.close()
            assert proc.wait(timeout=15) == 0
