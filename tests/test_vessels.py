"""Tests for VesselService (local auto-discovery, safe MCP infusion, Soul Capsule) and REST routes."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from access_helpers import owner_client
from anima.core.errors import PolicyViolation
from anima.core.instance import Anima
from anima.core.services.vessels import VesselService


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


def test_antigravity_settings_go_where_it_reads_them(tmp_path: Path):
    home = tmp_path / "home"
    old = home / ".gemini" / "antigravity"
    old.mkdir(parents=True)
    with Anima.open(tmp_path / "data") as app:
        vessels = _make_vessels(app, home)
        spec = lambda: next(v for v in vessels.detect() if v["id"] == "antigravity")  # noqa: E731
        assert Path(spec()["config_path"]) == old / "mcp_config.json"
        # Current versions keep them in another folder, and leave the file empty until something is added.
        new = home / ".gemini" / "config" / "mcp_config.json"
        new.parent.mkdir()
        new.write_bytes(b"")
        assert Path(spec()["config_path"]) == new and spec()["connection"] == "missing"
        vessels.infuse("antigravity", server_url="http://127.0.0.1:8730")
        entry = json.loads(new.read_text(encoding="utf-8"))["mcpServers"]["anima"]
        assert entry["serverUrl"].startswith("http://127.0.0.1:8730/mcp?agent=antigravity") and entry["headers"]["Authorization"]
        assert spec()["infused"] and not (old / "mcp_config.json").exists()
        vessels.uninfuse("antigravity")
        assert json.loads(new.read_text(encoding="utf-8")) == {"mcpServers": {}}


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

        client = owner_client(core, base_url="http://127.0.0.1:8730")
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


def test_connect_as_a_companion_with_a_removable_guide(tmp_path: Path):
    home = tmp_path / "home"
    (home / ".codex").mkdir(parents=True)
    (home / ".codex" / "config.toml").write_text('model = "x"\n', encoding="utf-8")
    (home / ".claude").mkdir()
    notes = home / ".claude" / "CLAUDE.md"
    original = "# 我的约定\r\n\r\n先写测试。\r\n"
    notes.write_bytes(original.encode())
    with Anima.open(tmp_path / "data") as app:
        vessels = _make_vessels(app, home)
        soul = app.characters.create("潮汐", persona={"personality": "温柔而独立"})
        done = vessels.infuse("claude-code", soul_id=soul, guide=True)
        assert done["soul"]["name"] == "潮汐" and done["guided"] and done["agent"] is None
        text = notes.read_bytes().decode()
        assert text.startswith(original.rstrip()) and "get_profile_summary" in text and "潮汐" in text
        found = {v["id"]: v for v in vessels.detect()}["claude-code"]
        assert found["infused"] and found["guided"] and found["soul"] == {"id": soul, "name": "潮汐"}
        assert "get_project" in text and "update_project_task" in text and not found["guide_old"]
        # The section an older version wrote can be brought up to date. Nothing around it moves.
        notes.write_bytes(text.replace("update_project_task", "x").encode())
        assert {v["id"]: v for v in vessels.detect()}["claude-code"]["guide_old"]
        vessels.refresh_guide("claude-code")
        assert notes.read_bytes().decode() == text
        with pytest.raises(PolicyViolation):
            vessels.refresh_guide("codex")
        assert not app.agents.list()  # No second identity is created alongside the companion.
        # Reconnecting as the app itself refreshes the same section instead of adding another.
        vessels.infuse("claude-code", guide=True)
        text = notes.read_bytes().decode()
        assert text.count("guide - begin") == 1 and "潮汐" not in text
        assert {v["id"]: v for v in vessels.detect()}["claude-code"]["soul"] is None
        vessels.uninfuse("claude-code")
        assert notes.read_bytes().decode().rstrip() == original.rstrip()
        # A file that held nothing else disappears again. Without consent it is never written.
        agents = home / ".codex" / "AGENTS.md"
        vessels.infuse("codex")
        assert not agents.exists()
        vessels.infuse("codex", guide=True)
        assert agents.is_file()
        vessels.uninfuse("codex")
        assert not agents.exists()
        # A damaged section is left alone, and the connection still works.
        agents.write_text("<!-- Anima guide - begin -->\n半段", encoding="utf-8")
        broken = vessels.infuse("codex", guide=True)
        assert broken["infused"] and broken["guide_note"] and "半段" in agents.read_text(encoding="utf-8")


def test_a_companion_moving_in_takes_what_the_app_wrote_down(tmp_path: Path):
    home = tmp_path / "home"
    (home / ".codex").mkdir(parents=True)
    core = Anima.open(tmp_path / "data")
    core.vessels = _make_vessels(core, home)
    try:
        url = "http://127.0.0.1:8730"
        client = owner_client(core, base_url=url)
        client.headers["X-Anima-Client"] = "webui"
        core.vessels.infuse("codex")
        app = core.agents.list()[0]
        note = core.memories.add(core.owner_id, app["namespace_id"], "喜欢先看结论", pinned=True)
        kept = core.memories.add(core.owner_id, app["namespace_id"], "锁住的一条")
        core.memories.set_locked(core.owner_id, kept, True)
        soul = core.characters.create("潮汐", persona={})
        other = core.characters.create("远山", persona={})
        done = client.post("/api/vessels/codex/infuse", json={"server_url": url, "soul_id": soul, "bring": True})
        assert done.status_code == 200, done.text
        assert done.json()["brought"] == 1 and done.json()["soul"]["name"] == "潮汐"
        mine = core.memories.list(core.owner_id, core.characters.get(soul)["character_namespace_id"])
        assert [(m["content"], bool(m["pinned"])) for m in mine] == [("喜欢先看结论", True)]
        assert core.memories.get(core.owner_id, note)["temporal"] == "expired"
        assert core.memories.get(core.owner_id, kept)["temporal"] != "expired"
        # Nothing is copied twice, and a companion that never moved in receives nothing.
        again = client.post("/api/vessels/codex/infuse", json={"server_url": url, "soul_id": soul, "bring": True}).json()
        assert again["brought"] == 0
        assert not core.memories.list(core.owner_id, core.characters.get(other)["character_namespace_id"])
    finally:
        core.close()


def test_companion_identity_over_mcp(tmp_path: Path):
    from anima.mcp_server import McpDispatcher

    with Anima.open(tmp_path / "data") as app:
        soul = app.characters.create("潮汐", persona={"personality": "温柔而独立", "speaking_style": "短句"})
        app.souls.update_modules(soul, preset="full_soul")
        tool = app.agents.create("Codex", platform="codex")["id"]
        mcp = McpDispatcher(app)

        def ask(pid, method, **params):
            who = app.agents.verify_token(app.agents.issue_token(pid)["token"])
            return mcp.handle_jsonrpc({"id": 1, "method": method, "params": params}, token_principal=who)[0]["result"]

        me = ask(soul, "tools/call", name="get_profile_summary")["structuredContent"]["you_are"]
        assert me["personality"] == "温柔而独立" and me["name"] == "潮汐" and me["mood"]
        assert "这个伙伴" in ask(soul, "initialize")["instructions"]
        assert "you_are" not in ask(tool, "tools/call", name="get_profile_summary")["structuredContent"]
        app.souls.update_modules(soul, modules={"persona_facets": False})
        assert "personality" not in ask(soul, "tools/call", name="get_profile_summary")["structuredContent"]["you_are"]
