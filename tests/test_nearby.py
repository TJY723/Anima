"""The door for the owner's phone: closed by default, encrypted, and only for the DSH plugin."""

import base64
import json
import shutil
import socket
import ssl
import subprocess
import threading
from http.client import HTTPSConnection
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.server import nearby
from anima.server.app import create_app

HEADERS = {"X-Anima-Client": "test", "X-Anima-Owner-Token": "owner-for-tests"}
TAG = "a" * 64


@pytest.fixture
def jr(tmp_path):
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as core:
        yield core


@pytest.fixture
def site(jr):
    app = create_app(jr, owner_token="owner-for-tests", background_worker=False)
    app.state.door.bind = "127.0.0.1"  # Never reachable from outside while testing.
    with TestClient(app, base_url="http://127.0.0.1:8730", headers=HEADERS) as web:
        yield web, jr


class ByName(HTTPSConnection):
    """Calls an address and expects the certificate of the name, as the plugin does."""

    def connect(self):
        self.sock = self._context.wrap_socket(socket.create_connection((self.host, self.port), self.timeout), server_hostname=nearby.NAME)


def ask(state, path, *, method="POST", body=None, **headers):
    host, port = state["origin"].removeprefix("https://").split(":")
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)  # Trusts nobody but the certificate of the pairing code.
    ctx.load_verify_locations(cadata=base64.urlsafe_b64decode(state["certificate"] + "=="))
    c = ByName(host, int(port), context=ctx, timeout=10)
    try:
        data = json.dumps(body or {"workspace": TAG})
        c.request(method, path, data, {"Content-Type": "application/json", "X-Anima-Client": "dsh-anima-memory", **headers})
        r = c.getresponse()
        return r.status, json.loads(r.read() or b"{}")
    finally:
        c.close()


def pair(web, jr):
    sid = jr.characters.create("远山")
    r = web.post("/api/dsh/links", json={"soul_id": sid, "mode": "soul", "write": True, "label": "手机"})
    assert r.status_code == 201, r.text
    return r.json()["token"]


def test_closed_until_the_owner_opens_it(site):
    web, _ = site
    assert web.get("/api/nearby").json() == {"available": True, "open": False, "addresses": [], "origin": "", "certificate": ""}
    assert web.put("/api/nearby", json={"open": True}, headers={"X-Anima-Owner-Token": "wrong"}).status_code == 401
    state = web.put("/api/nearby", json={"open": True}).json()
    assert state["open"] and state["origin"].startswith("https://127.0.0.1:")
    assert web.put("/api/nearby", json={"open": True}).json() == state
    assert not web.put("/api/nearby", json={"open": False}).json()["open"]
    port = int(state["origin"].rsplit(":", 1)[1])
    with socket.socket() as s:
        assert s.connect_ex(("127.0.0.1", port)) != 0


def test_only_the_plugin_requests_pass_and_only_with_a_code_or_token(site):
    web, jr = site
    state = web.put("/api/nearby", json={"open": True}).json()
    owner = {"X-Anima-Owner-Token": "owner-for-tests"}
    for method, path in [("GET", "/"), ("GET", "/api/overview"), ("GET", "/api/health"), ("POST", "/mcp"), ("POST", "/api/memories"),
                         ("POST", "/api/access/login"), ("PUT", "/api/nearby"), ("GET", "/api/v1/dsh/status"),
                         ("POST", "/api/v1/dsh/../memories"), ("POST", "/api/v1/dsh/recall?x=1")]:
        assert ask(state, path, method=method, **owner)[0] == 404, path
    assert ask(state, "/api/v1/dsh/recall", **owner)[0] == 401
    assert ask(state, "/api/access/dsh", **owner)[0] == 401
    assert ask(state, "/api/access/dsh", Origin="https://127.0.0.1")[0] == 404
    assert ask(state, "/api/access/dsh", Cookie="a=b")[0] == 404
    assert ask(state, "/api/access/dsh", body={"workspace": "x" * 20_000})[0] == 413
    code = pair(web, jr)
    status, got = ask(state, "/api/access/dsh", **{"X-Anima-Pairing": code})
    assert status == 200 and got["token"].startswith("adh_")
    assert ask(state, "/api/access/dsh", **{"X-Anima-Pairing": code})[0] == 401
    bearer = {"Authorization": "Bearer " + got["token"]}
    assert ask(state, "/api/v1/dsh/status", **bearer)[1]["role"] == "远山"
    assert ask(state, "/api/v1/dsh/status", body={"workspace": "b" * 64}, **bearer)[0] in (401, 403)


def test_same_certificate_and_port_after_a_restart(jr):
    seen = []
    for _ in range(2):
        app = create_app(jr, owner_token="owner-for-tests", background_worker=False)
        app.state.door.bind = "127.0.0.1"
        with TestClient(app, base_url="http://127.0.0.1:8730", headers=HEADERS) as web:
            seen.append(web.get("/api/nearby").json() if seen else web.put("/api/nearby", json={"open": True}).json())
    assert seen[0]["open"] and seen[0] == seen[1]


def test_a_certificate_without_the_name_is_made_again(jr, tmp_path):
    door = nearby.Door(jr, None)
    made = door._identity()
    assert door._identity() == made
    for old in (b"", b"not a certificate"):
        door._files[0].write_bytes(old)
        again = door._identity()
        assert again != made and door._identity() == again
        made = again


def test_not_offered_by_servers_and_trials(jr):
    for options in ({"allow_remote": True}, {"preview": True}):
        app = create_app(jr, owner_token="owner-for-tests", background_worker=False, **options)
        with TestClient(app, base_url="http://127.0.0.1:8730", headers=HEADERS) as web:
            assert not web.get("/api/nearby").json()["available"]
            assert web.put("/api/nearby", json={"open": True}).status_code == 400


def test_home_addresses_only():
    for yes in ("192.168.1.8", "10.0.0.2", "172.20.1.1", "100.101.2.3", "127.0.0.1", "::ffff:192.168.0.4"):
        assert nearby.is_home(yes), yes
    for no in ("8.8.8.8", "172.32.0.1", "100.128.0.1", "169.254.1.1", "2001:db8::1", "", "home"):
        assert not nearby.is_home(no), no


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_the_real_plugin_pairs_reads_and_writes_through_the_door(site):
    """The JavaScript plugin against the real listener, not a stand-in for either side."""
    web, jr = site
    state = web.put("/api/nearby", json={"open": True}).json()
    script = Path(__file__).with_name("nearby_plugin.mjs")

    def run(origin, certificate):
        invite = "|".join(["Anima2", origin, pair(web, jr), certificate])
        done = subprocess.run(["node", str(script), invite], capture_output=True, text=True, encoding="utf-8", timeout=40)
        assert done.returncode == 0, done.stderr
        return json.loads(done.stdout.splitlines()[-1])

    # The first address does not answer. The plugin finds the computer on the second one.
    with socket.socket() as spare:
        spare.bind(("127.0.0.1", 0))
        dead = f"https://127.0.0.1:{spare.getsockname()[1]}"
    got = run(dead + "," + state["origin"], state["certificate"])
    assert got["paired"]["role"] == "远山" and got["paired"]["nearby"]
    assert got["context"] and got["after"] == {"mode": "off"}
    assert jr.db.query_one("SELECT COUNT(*) AS n FROM memories WHERE content LIKE '%先说结论%'")["n"] == 1
    # Another computer with a certificate of the same name, made the same way.
    assert run(state["origin"], nearby.in_code(nearby.make_identity()[0])) == {"error": "stranger"}
    # The code never left the phone, so it can still be used.
    assert jr.db.query_one("SELECT COUNT(*) AS n FROM dsh_links WHERE workspace_hash IS NULL")["n"] == 1
    assert threading.active_count() < 60
