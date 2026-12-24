"""Only use isolated files and deterministic substitutes for operating-system failures."""

import json
import os
import stat
import sys

import pytest

from anima import Anima
from anima.core import secrets
from anima.core.errors import PolicyViolation
from anima.core.secrets import LocalVaultSecretStore, MemorySecretStore, WindowsCredStore

windows = pytest.mark.skipif(sys.platform != "win32", reason="Windows Credential Manager")


@pytest.mark.parametrize("damaged", ['{"one":"example",', '[]', '{"one":42}', '{"one":"example","two":null}'])
def test_damaged_file_store_is_never_reset_or_echoed(tmp_path, damaged):
    path = tmp_path / "test.json"
    path.write_text(damaged, encoding="utf-8")
    vault = LocalVaultSecretStore(path)
    for operation in (lambda: vault.get("one"), lambda: vault.set("two", "more"), lambda: vault.delete("one")):
        with pytest.raises(PolicyViolation) as err:
            operation()
        assert "example" not in str(err.value)
        assert path.read_text(encoding="utf-8") == damaged


def test_file_store_refreshes_atomically_and_preserves_existing_files(tmp_path, monkeypatch):
    path = tmp_path / "local.json"
    vault = LocalVaultSecretStore(path)
    other = tmp_path / "local.tmp"
    other.write_bytes(b"unrelated")
    vault.set("example", "first")
    if os.name != "nt":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert other.read_bytes() == b"unrelated"

    def fail(*args, **kwargs):
        raise PermissionError("test-sensitive-detail")

    with monkeypatch.context() as patch:
        patch.setattr(os, "replace", fail)
        with pytest.raises(PolicyViolation) as err:
            vault.set("example", "second")
        assert "test-sensitive-detail" not in str(err.value)
    assert vault.get("example") == "first"
    assert {x.name for x in tmp_path.iterdir()} == {path.name, other.name}


def test_broken_credential_does_not_prevent_backup_in_settings(tmp_path):
    path = tmp_path / "separate.json"
    vault = LocalVaultSecretStore(path)
    with Anima.open(tmp_path / "data", secret_store=vault) as app:
        p = app.gateway.create_provider("Test", "openai_compatible", "https://test.invalid", api_key="synthetic")
        path.write_text("corrupted", encoding="utf-8")
        row = app.gateway.list_providers()[0]
        assert not row["has_api_key"] and "密钥" in row["credential_error"]
        with pytest.raises(PolicyViolation):
            app.gateway.test_provider(p["id"])
        with pytest.raises(PolicyViolation):
            app.gateway.update_provider(p["id"], api_key="replacement")
        assert path.read_text(encoding="utf-8") == "corrupted"


@windows
def test_windows_write_failure_never_silently_stores_plaintext(monkeypatch, tmp_path):
    path = tmp_path / "legacy.json"
    vault = WindowsCredStore("fixture", fallback=LocalVaultSecretStore(path))
    monkeypatch.setattr(secrets, "_CredWriteW", lambda *_: False)
    monkeypatch.setattr(secrets, "_CredReadW", lambda *_: False)
    monkeypatch.setattr(secrets.ctypes, "get_last_error", lambda: 1168)
    with Anima.open(tmp_path / "data", secret_store=vault) as app:
        with pytest.raises(PolicyViolation, match="凭据管理器"):
            app.gateway.create_provider("Test", "openai_compatible", "https://test.invalid", api_key="synthetic")
        assert app.gateway.list_providers() == []
    assert not path.exists()


@windows
def test_windows_old_file_read_but_no_stale_fallback_during_failure(monkeypatch):
    legacy = MemorySecretStore()
    legacy.set("p", "old")
    vault = WindowsCredStore("fixture", fallback=legacy)
    monkeypatch.setattr(secrets, "_CredReadW", lambda *_: False)
    monkeypatch.setattr(secrets.ctypes, "get_last_error", lambda: 1168)
    assert vault.get("p") == "old"
    monkeypatch.setattr(secrets.ctypes, "get_last_error", lambda: 5)
    with pytest.raises(PolicyViolation):
        vault.get("p")
    monkeypatch.setattr(secrets, "_CredDeleteW", lambda *_: False)
    with pytest.raises(PolicyViolation):
        vault.delete("p")
    assert legacy.get("p") == "old"
    monkeypatch.setattr(secrets, "_CredWriteW", lambda *_: True)
    vault.set("p", "new")
    assert legacy.get("p") is None


def test_model_config_exposes_storage_kind_but_no_secret_or_path(tmp_path):
    from fastapi.testclient import TestClient

    from anima.server.app import create_app

    with Anima.open(tmp_path / "data", secret_store=LocalVaultSecretStore(tmp_path / "secret.json")) as app:
        app.gateway.create_provider("Demo", "openai_compatible", "https://demo.invalid", api_key="sample-credential")
        with TestClient(create_app(app, owner_token="test-session"), base_url="http://127.0.0.1") as client:
            cfg = client.get("/api/models/config", headers={"X-Anima-Owner-Token": "test-session"}).json()
            assert cfg["secret_backend"] == "file"
            body = json.dumps(cfg)
            assert "sample-credential" not in body and "secret.json" not in body


def test_missing_key_blocks_requests_but_keyless_local_services_still_work(tmp_path):
    import httpx

    seen = []

    def serve(req):
        seen.append(req.url.host)
        return httpx.Response(200, json={"models": []})

    vault = MemorySecretStore()
    with Anima.open(tmp_path / "data", secret_store=vault, transport=httpx.MockTransport(serve)) as app:
        remote = app.gateway.create_provider("Remote", "openai_compatible", "https://test.invalid",
                                             api_key="sample-credential")
        vault.delete(remote["id"])
        with pytest.raises(PolicyViolation, match="密钥"):
            app.gateway.test_provider(remote["id"])
        assert not seen
        assert app.gateway.list_providers()[0]["credential_error"]
        app.gateway.update_provider(remote["id"], api_key="replacement")
        assert "credential_error" not in app.gateway.list_providers()[0]
        local = app.gateway.create_provider("Local", "ollama", "http://127.0.0.1")
        vault.set(local["id"], "unrelated-value")
        assert not app.gateway.get_provider(local["id"])["has_api_key"]
        assert app.gateway._request_target(local["id"])[1] == ""
        app.gateway.test_provider(local["id"])
        assert seen == ["127.0.0.1"]
