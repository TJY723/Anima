"""Preview lets a user exercise the full library without configuring real clients."""

import secrets

from fastapi.testclient import TestClient

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.server import create_app


def test_preview_disables_client_discovery_and_configuration(tmp_path, monkeypatch):
    def reject(*args, **kwargs):
        raise AssertionError("preview must not touch any client")

    with Anima.open(tmp_path / "preview", secret_store=MemorySecretStore()) as app:
        for method in ("detect", "infuse", "uninfuse"):
            monkeypatch.setattr(app.vessels, method, reject)
        owner = secrets.token_urlsafe()
        api = create_app(app, owner_token=owner, preview=True)
        with TestClient(api, base_url="http://127.0.0.1", headers={
            "X-Anima-Owner-Token": owner, "X-Anima-Client": "preview",
        }) as c:
            assert c.get("/api/overview").json()["preview_mode"] is True
            assert c.get("/api/vessels/detect").json() == []
            for operation in ("infuse", "uninfuse"):
                reply = c.post("/api/vessels/codex/" + operation, json={"server_url": "http://127.0.0.1"})
                assert reply.status_code == 403
            c.post("/api/memories", json={"namespace_id": app.global_namespace_id,
                                          "content": "第一条偏好"}).raise_for_status()
            assert c.get("/api/vessels/capsule").json()["items"]
            assert c.get("/api/archive/backup").content.startswith(b"PK")
            assert c.get("/api/models/config").json()["secret_backend"] == "memory"
            assert c.get("/api/tokens").json() == []


def test_source_preview_requires_a_separate_local_folder(tmp_path, monkeypatch):
    from anima.cli import main

    regular = tmp_path / "regular"
    monkeypatch.setenv("ANIMA_DATA", str(regular))
    monkeypatch.setenv("ANIMA_OWNER_TOKEN", secrets.token_urlsafe())
    monkeypatch.setenv("ANIMA_ALLOW_REMOTE", "0")
    for args in ([], ["--data-dir", str(regular)], ["--data-dir", str(regular / "child")],
                 ["--data-dir", str(tmp_path)], ["--allow-remote", "--data-dir", str(tmp_path / "test")]):
        assert main(["serve", "--preview", *args]) == 2
    assert not regular.exists()


def test_source_preview_uses_in_memory_secrets(tmp_path, monkeypatch):
    import uvicorn

    from anima.cli import main

    owner = secrets.token_urlsafe()
    monkeypatch.setenv("ANIMA_DATA", str(tmp_path / "regular"))
    monkeypatch.setenv("ANIMA_ALLOW_REMOTE", "0")
    monkeypatch.setenv("ANIMA_OWNER_TOKEN", owner)

    def verify(server):
        with TestClient(server.config.app, base_url="http://127.0.0.1",
                        headers={"X-Anima-Owner-Token": owner, "X-Anima-Client": "preview"}) as c:
            assert c.get("/api/overview").json()["preview_mode"] is True
            assert c.get("/api/models/config").json()["secret_backend"] == "memory"
            assert c.get("/api/vessels/detect").json() == []

    monkeypatch.setattr(uvicorn.Server, "run", verify)
    assert main(["serve", "--preview", "--data-dir", str(tmp_path / "trial")]) == 0
    assert not (tmp_path / "regular").exists()
