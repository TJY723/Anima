"""Tests for first-class Agents/Plugins, platform provenance, Auto-Digest,
quiet autonomous dreaming, Streamable HTTP MCP (/mcp), and remote server mode auth.
"""

from __future__ import annotations

import json

import httpx
from fastapi.testclient import TestClient

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.server import create_app

H = {"X-Anima-Client": "test"}


def test_agent_character_isolation_provenance_and_quiet_dreaming(tmp_path):
    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content.decode("utf-8"))
        user_msg = body["messages"][1]["content"]
        if "<memory_list>" in user_msg:
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": json.dumps({
                        "summary": "用户在做 Python 与 TypeScript 工具开发，重视简洁代码和本地隐私。",
                        "highlights": ["全栈 Python / TS 开发", "重视本地隐私"],
                    }, ensure_ascii=False)}}],
                    "usage": {"prompt_tokens": 90, "completion_tokens": 45},
                },
            )
        import re
        eids = re.findall(r'<turn id="(evt_[A-Z0-9]+)"', user_msg)
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": json.dumps({"items": [
                    {
                        "action": "add",
                        "target_space": "agent",
                        "content": "用户在 Claude Code 中偏好先跑测试再重构，不喜欢过度抽象",
                        "kind": "preference",
                        "realm": "reality",
                        "epistemic": "ai_inferred",
                        "temporal": "timeless",
                        "confidence": 0.78,
                        "source_event_ids": eids[:1],
                        "rationale": "从编程对话归纳的稳定习惯",
                    }
                ]}, ensure_ascii=False)}}],
                "usage": {"prompt_tokens": 110, "completion_tokens": 55},
            },
        )

    transport = httpx.MockTransport(handler)
    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore(), transport=transport) as jr:
        p = jr.gateway.create_provider("Mock", "openai_compatible", "http://127.0.0.1:9999/v1")
        jr.gateway.set_role("extraction", p["id"], "mock-v1")

        # Quiet mode is ON by default: reasonable inferences auto-admit without nagging the user!
        assert jr.gateway.get_policy()["quiet_mode"] is True

        companion_id = jr.characters.create("星舟", share_global=True)
        companion = jr.characters.get(companion_id)
        jr.memories.add(jr.owner_id, jr.global_namespace_id, "用户是全栈开发者，常写 Python 与 TypeScript",
                        source_platform="manual")
        jr.memories.add(companion_id, companion["character_namespace_id"], "和星舟约定雪夜听黑胶唱片",
                        source_platform="sillytavern")
        jr.memories.add(companion_id, companion["self_namespace_id"], "星舟的窗台养着一盆蓝雪花",
                        realm="character_self", source_platform="sillytavern")

        cc = jr.agents.ensure("claude-code", name="Claude Code", platform="claude-code", share_global=True)
        astr = jr.agents.ensure("astrbot-companion", name="AstrBot 陪伴插件", platform="astrbot", category="plugin")
        jr.remember_from_principal(astr["id"], "在 QQ 群里提醒用户早点休息", scope="agent", platform="astrbot")

        # Real-time conversation logged by Claude Code -> quiet dream auto-admits into Claude Code's namespace!
        jr.log_realtime_events(
            platform="claude-code",
            external_session_id="cc-sess-1",
            events=[EventIn("user", "写代码先补测试，别做过度抽象。", "2026-12-08T01:00:00+08:00")],
            principal_id=cc["id"],
            title="重构讨论",
        )
        run = jr.dreaming.run_dream()
        assert run["stats"]["created"] == 1
        assert run["stats"]["candidates"] == 0  # quiet mode: zero unnecessary approval prompts!

        # Claude Code recalls global ("全栈开发者") + its own memory ("先跑测试"), NEVER 星舟 or AstrBot!
        rec_cc = jr.recall_grouped(cc["id"], "Python 测试 过度抽象")
        assert len(rec_cc["about_me"]) == 1
        assert len(rec_cc["own_memories"]) == 1
        assert rec_cc["own_memories"][0]["source_platform"] == "claude-code"
        assert jr.memories.search(cc["id"], "黑胶唱片") == []
        assert jr.memories.search(cc["id"], "蓝雪花") == []
        assert jr.memories.search(cc["id"], "QQ 群") == []

        # Auto-Digest with LLM works and logs egress under purpose="auto_digest".
        dig = jr.digests.refresh("global", "global", use_llm=True, force=True)
        assert dig["generated_by"] == "llm"
        assert "Python" in dig["summary"]
        assert any(e["purpose"] == "auto_digest" for e in jr.gateway.list_egress())


def test_http_mcp_server_realtime_lifecycle(tmp_path):
    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore()) as jr:
        with owner_client(jr, base_url="http://127.0.0.1:8730") as c:
            # 1. An authorized client initializes a session independent of its advertised name.
            ag = jr.agents.create("Antigravity", slug="antigravity", platform="antigravity")
            jr.agents.update(ag["id"], can_write_global=True)
            c.headers["Authorization"] = "Bearer " + jr.agents.issue_token(ag["id"])["token"]
            r_init = c.post("/mcp", json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"clientInfo": {"name": "antigravity", "version": "2.0"}},
            })
            assert r_init.status_code == 200
            sid = r_init.headers["mcp-session-id"]
            assert "antigravity" in r_init.json()["result"]["instructions"].lower()

            # Notification returns 202 with empty body.
            assert c.post("/mcp", headers={"Mcp-Session-Id": sid},
                          json={"jsonrpc": "2.0", "method": "notifications/initialized"}).status_code == 202

            # 2. List tools.
            tools = c.post("/mcp", headers={"Mcp-Session-Id": sid},
                           json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).json()["result"]["tools"]
            assert {t["name"] for t in tools} >= {"get_profile_summary", "recall_memory", "remember", "log_conversation"}
            # No channel to listen on. A 404 would tell the client that its session has expired.
            quiet = c.get("/mcp", headers={"Mcp-Session-Id": sid, "Accept": "text/event-stream"})
            assert quiet.status_code == 405 and quiet.headers["allow"] == "POST"
            # Clients let lookups and additions through without asking each time, but not replacements.
            hints = {t["name"]: t["annotations"] for t in tools}
            assert hints["recall_memory"] == {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}
            assert not hints["remember"]["readOnlyHint"] and not hints["remember"]["destructiveHint"]
            assert hints["update_project_task"]["destructiveHint"]

            # 3. Remember into agent space & about_me space (with idempotent dedupe).
            r_mem = c.post("/mcp", headers={"Mcp-Session-Id": sid}, json={
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "remember", "arguments": {
                    "content": "用户在 Antigravity 中偏好先对齐架构再写代码", "scope": "agent", "kind": "preference"
                }},
            }).json()["result"]["structuredContent"]
            assert r_mem["saved"] is True and r_mem["deduplicated"] is False

            r_dup = c.post("/mcp", headers={"Mcp-Session-Id": sid}, json={
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": {"name": "remember", "arguments": {
                    "content": "用户在 Antigravity 中偏好先对齐架构再写代码。", "scope": "agent"
                }},
            }).json()["result"]["structuredContent"]
            assert r_dup["deduplicated"] is True

            c.post("/mcp", headers={"Mcp-Session-Id": sid}, json={
                "jsonrpc": "2.0", "id": 5, "method": "tools/call",
                "params": {"name": "remember", "arguments": {
                    "content": "用户住在东八区，经常深夜开发", "scope": "about_me"
                }},
            })

            # 4. Recall returns clearly separated about_me and own_memories + summary resource!
            rec = c.post("/mcp", headers={"Mcp-Session-Id": sid}, json={
                "jsonrpc": "2.0", "id": 6, "method": "tools/call",
                "params": {"name": "recall_memory", "arguments": {"query": "架构 深夜开发"}},
            }).json()["result"]["structuredContent"]
            assert len(rec["about_me"]) == 1
            assert len(rec["own_memories"]) == 1

            res_read = c.post("/mcp", headers={"Mcp-Session-Id": sid}, json={
                "jsonrpc": "2.0", "id": 7, "method": "resources/read",
                "params": {"uri": "anima://summary"},
            }).json()["result"]["contents"][0]["text"]
            assert "关于我" in res_read

            # 5. Platform filter works on /api/memories with the owner credential.
            del c.headers["Authorization"]
            assert len(c.get("/api/memories", params={"platform": "antigravity"}).json()) == 2
            assert len(c.get("/api/agents").json()) == 1


def test_remote_server_mode_owner_and_scoped_agent_tokens(tmp_path):
    with Anima.open(tmp_path / "d", secret_store=MemorySecretStore()) as jr:
        owner_secret = "owner-super-secret-token"
        app = create_app(jr, allow_remote=True, owner_token=owner_secret)
        with TestClient(app, base_url="https://memory.example.com") as c:
            # Health is reachable, protected API refuses anonymous requests.
            assert c.get("/api/health").json()["remote_mode"] is True
            assert c.get("/api/overview").status_code == 401
            assert c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code == 401

            owner_h = {"Authorization": f"Bearer {owner_secret}"}
            assert c.get("/api/overview", headers=owner_h).status_code == 200

            # Owner creates an AstrBot plugin agent and issues a scoped Bearer token.
            ag = c.post("/api/agents", headers=owner_h, json={
                "name": "AstrBot 陪伴插件", "platform": "astrbot", "category": "plugin"
            }).json()
            tok = c.post(f"/api/agents/{ag['id']}/tokens", headers=owner_h, json={"label": "VPS"}).json()
            agent_h = {"Authorization": f"Bearer {tok['token']}"}

            # Scoped agent token CANNOT access admin APIs!
            assert c.get("/api/models/config", headers=agent_h).status_code == 401
            assert c.get("/api/agents", headers=agent_h).status_code == 401

            # Scoped agent token CAN call /api/v1/* and /mcp, and cannot spoof another agent_slug!
            w = c.post("/api/v1/remember", headers=agent_h, json={
                "agent_slug": "spoofed-other-agent",
                "content": "AstrBot 记录的群聊偏好",
                "scope": "agent",
            })
            assert w.status_code == 201
            assert w.json()["namespace_id"] == ag["namespace_id"]
            assert w.json()["source_platform"] == "astrbot"

            mcp_ok = c.post("/mcp?agent=spoofed", headers=agent_h, json={
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "recall_memory", "arguments": {"query": "群聊偏好"}},
            })
            assert mcp_ok.status_code == 200
            assert len(mcp_ok.json()["result"]["structuredContent"]["own_memories"]) == 1

            # Revoking the token takes effect immediately.
            assert c.delete(f"/api/tokens/{tok['id']}", headers=owner_h).status_code == 200
            assert c.post("/api/v1/recall", headers=agent_h, json={"query": "群聊偏好"}).status_code == 401
