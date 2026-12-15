"""Derived summaries and automatic extraction must honor the same grants as direct reads."""

import json
import re

import httpx
import pytest
from fastapi.testclient import TestClient

from anima import Anima
from anima.core.errors import PermissionDenied
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.server import create_app


def test_application_cannot_recover_revoked_data_from_summary_or_history(tmp_path):
    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore()) as a:
        ag = a.agents.create("Example")
        pid = ag["id"]
        a.remember_from_principal(pid, "不再共享的记录")
        a.log_realtime_events(principal_id=pid, platform="desktop", external_session_id="s",
                              events=[EventIn("user", "不再共享的旧对话", "2026-03-01")])
        token = a.agents.issue_token(pid)["token"]
        a.permissions.revoke(pid, ag["namespace_id"])
        assert "不再共享" not in json.dumps(a.recall_grouped(pid, "共享"), ensure_ascii=False)
        with pytest.raises(PermissionDenied):
            a.log_realtime_events(principal_id=pid, platform="desktop", external_session_id="s",
                                  events=[EventIn("user", "新的对话", "2026-03-02")])
        with TestClient(create_app(a), base_url="http://127.0.0.1", headers={"Authorization": "Bearer " + token}) as c:
            for method, params in (("resources/read", {"uri": "anima://summary"}),
                                   ("tools/call", {"name": "get_profile_summary"})):
                result = c.post("/mcp", json={"id": 1, "jsonrpc": "2.0", "method": method, "params": params})
                assert result.is_success and "不再共享" not in result.text


def test_automatic_extraction_cannot_read_or_write_other_spaces(tmp_path):
    prompts = []
    protected = ""

    def handler(req):
        message = json.loads(req.content)["messages"][1]["content"]
        prompts.append(message)
        source = re.findall(r'<turn id="(evt_[A-Z0-9]+)"', message)[0]
        item = {"content": "新偏好是纸质笔记", "kind": "preference", "target_space": "global",
                "confidence": 0.99, "epistemic": "user_stated", "source_event_ids": [source]}
        items = [item, {**item, "content": "修改其他空间的尝试", "action": "merge", "target_memory_id": protected}]
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"items": items})}}]})

    with Anima.open(tmp_path / "data", secret_store=MemorySecretStore(), transport=httpx.MockTransport(handler)) as a:
        provider = a.gateway.create_provider("Local", "openai_compatible", "http://127.0.0.1:1234/v1")
        a.gateway.set_role("extraction", provider["id"], "demo")
        a.memories.add(a.owner_id, a.global_namespace_id, "未公开的名片内容")
        other = a.agents.create("Other")
        protected = a.remember_from_principal(other["id"], "其他空间的原文")["id"]
        ag = a.agents.create("Writer", share_global=False)
        a.log_realtime_events(platform="desktop", principal_id=ag["id"], external_session_id="notes",
                              audience="dm", events=[EventIn("user", "我改用纸质笔记了", "2026-03-02")])
        result = a.dreaming.run_dream()
        assert prompts and "未公开的名片内容" not in prompts[0] and "其他空间的原文" not in prompts[0]
        assert a.memories.get(a.owner_id, protected)["content"] == "其他空间的原文"
        assert not a.memories.search(a.owner_id, "纸质笔记", namespaces=[a.global_namespace_id])
        assert a.memories.search(ag["id"], "纸质笔记")[0]["namespace_id"] == ag["namespace_id"]
        assert result["stats"]["created"] == 1 and result["stats"]["merged"] == 0
