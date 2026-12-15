"""Only approved origins and redacted diagnostics for model calls."""

import json

import httpx
import pytest

from anima import Anima
from anima.core.errors import ModelGatewayError, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.gateway import PROVIDER_PRESETS, normalize_base_url


@pytest.mark.parametrize("url", [
    "https://", "https://user:pass@example.org", "https://host.invalid/v1?token=oops", "https://example.net#private",
    "http://host.invalid:broken", "https://example.net\\path", "https://examp le.net", "http://host.invalid:100000",
])
def test_urls_cannot_store_embedded_credentials(url):
    with pytest.raises(PolicyViolation):
        normalize_base_url("openai_compatible", url)


def test_no_silent_credential_forwarding(tmp_path):
    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore()) as a:
        p = a.gateway.create_provider("Test", "openai_compatible", "https://mock.invalid", api_key="test-secret")
        with pytest.raises(PolicyViolation):
            a.gateway.update_provider(p["id"], base_url="https://alternate.invalid")
        assert a.gateway.get_provider(p["id"])["base_url"] == p["base_url"]
        with pytest.raises(PolicyViolation):
            a.gateway.create_provider("Test", "openai_compatible", "http://remote.invalid", api_key="test-secret")
        alt = a.gateway.update_provider(p["id"], base_url="https://alternate.invalid", api_key="")
        assert not alt["has_api_key"]
        local = a.gateway.create_provider("Local", "openai_compatible", "http://[::1]:9000", api_key="local")
        assert local["has_api_key"]


def test_provider_error_text_and_body_are_not_persisted(tmp_path):
    secret = "example-private-key"
    marker = "private-dialogue-example"

    def request(req):
        return httpx.Response(429, text=f"rate limit {marker} {secret}")

    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        p = a.gateway.create_provider("Test", "openai_compatible", "https://mock.invalid", api_key=secret)
        a.gateway.set_role("extraction", p["id"], "model")
        with pytest.raises(ModelGatewayError, match="429") as err:
            a.gateway.chat([{"role": "user", "content": marker}])
        message = str(err.value) + json.dumps(a.gateway.list_egress(), ensure_ascii=False)
        assert secret not in message and marker not in message
    data = (tmp_path / "d" / "anima.db").read_bytes()
    assert secret.encode() not in data and marker.encode() not in data


def test_deepseek_preset_uses_bounded_json_without_hidden_reasoning(tmp_path):
    calls = []

    def request(req):
        calls.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"items":[]}'}}]})

    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        preset = next(p for p in PROVIDER_PRESETS if p["id"] == "deepseek")
        p = a.gateway.create_provider("Test", preset["kind"], preset["base_url"])
        a.gateway.set_role("extraction", p["id"], preset["suggested_model"])
        a.gateway.chat_json([{"role": "user", "content": "给出 JSON"}])
        assert calls[0]["model"] == "deepseek-flash"
        assert calls[0]["thinking"] == {"type": "disabled"}
        assert 1 <= calls[0]["max_tokens"] <= 8192

def test_off_peak_blocks_worker_without_consuming_queue(tmp_path, monkeypatch):
    from anima.core.services.events import EventIn
    from anima.core.worker import DreamWorker

    def fake(req):
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"items":[]}'}}]})

    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore(), transport=httpx.MockTransport(fake)) as a:
        p = a.gateway.create_provider("Test", "openai_compatible", "https://mock.invalid")
        a.gateway.set_role("extraction", p["id"], "fixed")
        a.gateway.update_policy({"off_peak_only": True})
        ingest = a.events.ingest("test", "A", [EventIn("user", "测试", "2026-01-02")])
        a.dreaming.enqueue_sessions([ingest.session_id])
        worker = DreamWorker(a)
        monkeypatch.setattr("anima.core.services.gateway.utcnow", lambda: "2026-12-15T01:00:00+00:00")
        worker._tick()
        assert not a.gateway.list_egress()
        assert a.dreaming.list_jobs()[0]["state"] == "queued"
        monkeypatch.setattr("anima.core.services.gateway.utcnow", lambda: "2026-12-15T10:00:00+00:00")
        worker._tick()
        assert len(a.gateway.list_egress()) == 1
        assert a.dreaming.list_jobs()[0]["state"] == "done"
