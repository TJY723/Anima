"""Tests for VesselService (local auto-discovery, safe MCP infusion, Soul Capsule) and REST routes."""

from __future__ import annotations

import json
from pathlib import Path

from starlette.testclient import TestClient

from anima.core.instance import Anima
from anima.core.services.vessels import VesselService
from anima.server.app import create_app


def _make_vessels(app: Anima, fake_home: Path) -> VesselService:
    return VesselService(
        app.db,
        app.agents,
        app.digests,
        app.permissions,
        app.owner_id,
        app.global_namespace_id,
        home_dir=fake_home,
        scan_drives=False,
    )


def test_vessel_detect_infuse_backup_and_uninfuse(tmp_path: Path):
    data_dir = tmp_path / "data"
    fake_home = tmp_path / "home"
    fake_home.mkdir()

    # Prepare fake Claude Code, Antigravity, and AstrBot configs with unrelated existing entries
    claude_cfg = fake_home / ".claude.json"
    claude_cfg.write_text(
        json.dumps({"theme": "dark", "mcpServers": {"other": {"url": "http://localhost:9999/mcp"}}}),
        encoding="utf-8",
    )
    agy_dir = fake_home / ".gemini" / "antigravity"
    agy_dir.mkdir(parents=True)
    agy_cfg = agy_dir / "mcp_config.json"
    agy_cfg.write_text(json.dumps({"mcpServers": {"docs": {"url": "https://docs.example/mcp"}}}), encoding="utf-8")

    astr_dir = fake_home / "astrbot" / "data"
    astr_dir.mkdir(parents=True)
    astr_cfg = astr_dir / "mcp_server.json"
    astr_cfg.write_text(json.dumps({"mcpServers": {}}), encoding="utf-8")

    app = Anima.open(data_dir)
    try:
        vessels = _make_vessels(app, fake_home)
        found = {v["id"]: v for v in vessels.detect()}
        assert found["claude-code"]["detected"] is True
        assert found["claude-code"]["infused"] is False
        assert found["antigravity"]["detected"] is True
        assert found["astrbot"]["detected"] is True
        assert found["cursor"]["detected"] is False

        # Infuse Claude Code -> creates .anima.bak, preserves unrelated keys & mcpServers.other
        res = vessels.infuse("claude-code", server_url="http://127.0.0.1:8730")
        assert res["infused"] is True
        bak = Path(res["backup_path"])
        assert bak.is_file()
        assert bak.name == ".claude.json.anima.bak"

        updated = json.loads(claude_cfg.read_text(encoding="utf-8"))
        assert updated["theme"] == "dark"
        assert "other" in updated["mcpServers"]
        assert updated["mcpServers"]["anima"]["url"] == "http://127.0.0.1:8730/mcp?agent=claude-code&platform=claude-code"
        # Auto-registered as an Agent
        assert any(a["slug"] == "claude-code" for a in app.agents.list())

        # Infuse AstrBot -> includes "active": true
        res_astr = vessels.infuse("astrbot", server_url="https://anima.example.com", token="anm_secret_tok")
        astr_data = json.loads(astr_cfg.read_text(encoding="utf-8"))
        assert astr_data["mcpServers"]["anima"]["active"] is True
        assert astr_data["mcpServers"]["anima"]["headers"]["Authorization"] == "Bearer anm_secret_tok"
        assert res_astr["agent"]["slug"] == "astrbot"

        # Detect now reflects infused = True
        found2 = {v["id"]: v for v in vessels.detect()}
        assert found2["claude-code"]["infused"] is True
        assert found2["astrbot"]["infused"] is True

        # Uninfuse removes only anima, keeping other servers intact
        removed = vessels.uninfuse("claude-code")
        assert removed["removed"] is True
        after_rm = json.loads(claude_cfg.read_text(encoding="utf-8"))
        assert "anima" not in after_rm["mcpServers"]
        assert "other" in after_rm["mcpServers"]
    finally:
        app.close()


def test_vessel_capsule_and_rest_api(tmp_path: Path):
    data_dir = tmp_path / "data"
    fake_home = tmp_path / "home"
    (fake_home / ".cursor").mkdir(parents=True)

    core = Anima.open(data_dir)
    try:
        core.vessels = _make_vessels(core, fake_home)
        core.memories.add(
            core.owner_id,
            core.global_namespace_id,
            "用户偏好简洁直接的架构解释，常用 Python 与 TypeScript。",
            importance=0.92,
            pinned=True,
            source_platform="manual",
        )
        ag = core.agents.create(name="Cursor", platform="cursor", category="agent")
        core.memories.add(
            core.owner_id,
            ag["namespace_id"],
            "在 Cursor 中喜欢开启严格类型检查。",
            importance=0.8,
            source_platform="cursor",
            source_agent_id=ag["id"],
        )

        client = TestClient(create_app(core), base_url="http://127.0.0.1:8730")
        r_det = client.get("/api/vessels/detect")
        assert r_det.status_code == 200
        by_id = {v["id"]: v for v in r_det.json()}
        assert by_id["cursor"]["detected"] is True
        assert by_id["cursor"]["can_infuse"] is True

        r_inf = client.post(
            "/api/vessels/cursor/infuse",
            headers={"X-Anima-Client": "webui"},
            json={"server_url": "http://127.0.0.1:8730"},
        )
        assert r_inf.status_code == 200
        assert r_inf.json()["infused"] is True
        assert (fake_home / ".cursor" / "mcp.json").is_file()

        r_cap = client.get("/api/vessels/capsule", params={"principal_id": ag["id"]})
        assert r_cap.status_code == 200
        cap = r_cap.json()
        assert "【Anima 灵魂胶囊" in cap["text"]
        assert "Python 与 TypeScript" in cap["text"]
        assert "严格类型检查" in cap["text"]
        assert cap["memory_count"] >= 2

        r_un = client.post("/api/vessels/cursor/uninfuse", headers={"X-Anima-Client": "webui"}, json={})
        assert r_un.status_code == 200
        assert r_un.json()["removed"] is True
    finally:
        core.close()
