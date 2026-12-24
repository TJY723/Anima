"""General settings are scoped to the installed host, never to an app credential."""

import secrets

import pytest
from fastapi.testclient import TestClient

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.server import create_app
from anima.server.preferences import TrayBridge

GENERAL = "/api/general"
STARTUP = GENERAL + "/startup"
ENABLE = {"expected": "off", "mode": "quiet"}


@pytest.fixture
def core(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as app:
        yield app


def managed(core, tray=None, **options):
    owner = secrets.token_urlsafe()
    app = create_app(core, owner_token=owner, tray=tray, **options)
    headers = {"X-Anima-Owner-Token": owner, "X-Anima-Client": "test"}
    return TestClient(app, base_url="http://127.0.0.1", headers=headers)


def test_current_user_only_fixed_modes_and_stale_views(core):
    called = []
    state = "off"

    def native(line):
        nonlocal state
        tag, request, expected, action = line.split()
        assert tag == "ANIMA_STARTUP" and len(request) == 32
        called.append((expected, action))
        if action == "read":
            assert expected == "-"
        elif state != expected:
            tray.receive(f"startup {request} stale")
            return
        else:
            state = action
        tray.receive(f"startup {request} {state}")

    tray = TrayBridge(native)
    with managed(core, tray) as client:
        with TestClient(client.app, base_url="http://127.0.0.1") as anonymous:
            assert anonymous.get(GENERAL).status_code == 401
            assert anonymous.patch(STARTUP, json=ENABLE).status_code == 401
        grant = core.agents.issue_token(core.characters.create("样例"))["token"]
        headers = {"Authorization": "Bearer " + grant}
        assert client.get(GENERAL, headers=headers).status_code == 403
        assert client.patch(STARTUP, json=ENABLE, headers=headers).status_code == 403
        assert client.patch(STARTUP, json=ENABLE, headers={"Origin": "https://example.org"}).status_code == 403
        for bad in [{}, {"mode": "quiet"}, {**ENABLE, "path": "fake"}, {**ENABLE, "mode": "quiet\nopen"},
                    {**ENABLE, "expected": "unavailable"}, {**ENABLE, "mode": True}]:
            assert client.patch(STARTUP, json=bad).status_code == 422
        assert not called
        summary = client.get(GENERAL).raise_for_status().json()
        assert summary["host"] == "windows" and summary["startup"] == "off"
        assert client.patch(STARTUP, json=ENABLE).json()["startup"] == "quiet"
        assert client.patch(STARTUP, json=ENABLE).status_code == 409
        assert state == "quiet"
        for next_mode in ("window", "off"):
            res = client.patch(STARTUP, json={"expected": state, "mode": next_mode}).raise_for_status()
            assert res.json()["startup"] == next_mode == state
        assert called == [("-", "read"), ("off", "quiet"), ("off", "quiet"), ("quiet", "window"), ("window", "off")]


@pytest.mark.parametrize("opts,kind", [({}, "source"), ({"preview": True}, "preview"), ({"allow_remote": True}, "server")])
def test_non_desktop_never_requests_an_os_change(core, opts, kind):
    def forbidden(line):
        raise AssertionError("Only the local daily desktop can change Startup")

    with managed(core, TrayBridge(forbidden) if opts else None, **opts) as client:
        data = client.get(GENERAL).raise_for_status().json()
        assert data["host"] == kind and data["startup"] == "unsupported"
        assert client.patch(STARTUP, json=ENABLE).status_code == 403
        assert client.get("/api/health").json().get("startup") is None


def test_workspace_counts_are_revocable_and_not_pending_invitations(core):
    with managed(core) as client:
        sid = core.characters.create("测试用户")
        pending = client.post("/api/dsh/links", json={"soul_id": sid}).raise_for_status().json()
        assert client.get(GENERAL).json()["connections"] == {"dsh": 0, "astrbot": 0, "managed": 0}
        reply = client.post("/api/access/dsh", headers={"X-Anima-Pairing": pending["token"]},
                            json={"workspace": "d" * 64}).raise_for_status().json()
        link = core.people.link(core.owner_id, "qq", "12345")
        bot = client.post("/api/astrbot/links", json={
            "soul_id": sid, "adapter_id": "sample", "account_ids": [link["id"]], "mode": "recall",
        }).raise_for_status().json()
        application = core.agents.issue_token(sid)
        with core.db.tx() as c:
            c.execute("INSERT INTO managed_connections VALUES(?,?,?)", ("test", application["id"], "x"))
        res = client.get(GENERAL)
        assert res.json()["connections"] == {"dsh": 1, "astrbot": 1, "managed": 1}
        for value in (sid, reply["token"], bot["token"], application["token"], "测试用户", "12345", "sample"):
            assert value not in res.text
        for t in (pending, bot, application):
            core.agents.revoke_token(t["id"])
        assert client.get(GENERAL).json()["connections"] == {"dsh": 0, "astrbot": 0, "managed": 0}


def test_pipe_timeout_and_malformed_replies_are_never_success(core):
    def unresponsive(line):
        req = line.split()[1]
        tray.receive("startup " + "a" * 32 + " quiet")
        tray.receive(f"startup {req} quiet ignored")
        tray.receive(f"startup {req} unknown")

    tray = TrayBridge(unresponsive, timeout=0.02)
    with managed(core, tray) as client:
        assert client.get(GENERAL).json()["startup"] == "unavailable"
        assert client.patch(STARTUP, json=ENABLE).status_code == 503


@pytest.mark.parametrize("answer,status", [("foreign", 409), ("unavailable", 503), ("off", 503)])
def test_does_not_report_success_if_native_write_refused(core, answer, status):
    def respond(line):
        tray.receive(f"startup {line.split()[1]} {answer}")

    tray = TrayBridge(respond)
    with managed(core, tray) as client:
        assert client.patch(STARTUP, json=ENABLE).status_code == status
