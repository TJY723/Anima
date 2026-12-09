"""Tests for modular soul presets, Will module, 4-tier scopes + Audience Gate,
Auto Eco<->Deep escalation, built-in Soul Playground, and domestic presets/cost summary.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from starlette.testclient import TestClient

from anima.core.instance import Anima
from anima.core.services.gateway import PROVIDER_PRESETS
from anima.server.app import create_app


def test_modular_presets_dependency_closure_and_graceful_degradation(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        # 1. Create a memory-only assistant -> forgetting, affect, values_self, will are ALL off
        ag = core.agents.create("日常备忘", slug="daily-notes", category="app")
        sid = ag["id"]
        ch = core.souls.update_modules(sid, preset="memory_only")
        assert ch["preset"] == "memory_only"
        assert ch["modules"]["memory"] is True
        assert ch["modules"]["forgetting"] is False
        assert ch["modules"]["affect"] is False
        assert ch["modules"]["will"] is False

        # Add memory & simulate 120 days -> forgetting=False means NO decay!
        mid = core.memories.add(core.owner_id, ag["namespace_id"], "下个月要去体检", importance=0.4)
        dec = core.souls.apply_decay(soul_id=sid, as_of=datetime.now(timezone.utc) + timedelta(days=120))
        assert dec["decayed"] == 0
        assert core.memories.get(core.owner_id, mid)["activation"] == 1.0

        # Turning ON `will` automatically pulls in its dependency `values_self`
        s2 = core.souls.update_modules(sid, modules={"will": True})
        assert s2["modules"]["will"] is True
        assert s2["modules"]["values_self"] is True

        # Turning OFF `values_self` cleanly cascades off `will`
        s3 = core.souls.update_modules(sid, modules={"values_self": False})
        assert s3["modules"]["values_self"] is False
        assert s3["modules"]["will"] is False
    finally:
        core.close()


def test_will_module_and_four_tier_scopes_with_audience_gate(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        s1 = core.characters.create("冷依依", share_global=False)
        s2 = core.characters.create("助手B", share_global=False)
        s3 = core.characters.create("无关角色C", share_global=False)

        c1 = core.characters.get(s1)
        core.memories.add(
            core.owner_id, c1["character_namespace_id"],
            "情境私密：用户深夜失眠时告诉依依真实心事", visibility="private", source_platform="qq",
        )
        core.memories.add(
            core.owner_id, c1["character_namespace_id"],
            "群内共享：周末一起去市美术馆看展", visibility="shareable", source_platform="qq",
        )

        # Shared Project namespace (4-tier scope) granted to s1 & s2 ONLY (never s3)
        proj = core.create_project_namespace("冬日联展策划", [s1, s2])
        core.memories.add(
            core.owner_id, proj["id"],
            "项目共识：冬日联展文案保持克制自然", visibility="shareable",
        )

        # Audience Gate canary: DM sees private + shareable + project; Group BLOCKS private!
        rec_dm = core.recall.recall(s1, "失眠 美术馆 联展", audience="dm", mode="deep")
        dm_contents = "\n".join(m["content"] for m in rec_dm["memories"])
        assert "真实心事" in dm_contents
        assert "市美术馆" in dm_contents
        assert "冬日联展文案" in dm_contents

        rec_group = core.recall.recall(s1, "失眠 美术馆 联展", audience="group", mode="deep")
        grp_contents = "\n".join(m["content"] for m in rec_group["memories"])
        assert "真实心事" not in grp_contents
        assert rec_group["meta"]["blocked_private_count"] == 1
        assert "市美术馆" in grp_contents
        assert "冬日联展文案" in grp_contents

        # Cross-soul & project boundary: s2 sees Project memory, s3 sees NOTHING
        assert len(core.recall.recall(s2, "冬日联展文案", audience="group")["memories"]) == 1
        assert len(core.recall.recall(s3, "冬日联展文案", audience="dm")["memories"]) == 0
        assert proj["id"] in core.souls.get_soul(s1)["shared_project_namespace_ids"]
        assert proj["id"] in core.souls.get_soul(s2)["shared_project_namespace_ids"]
        assert proj["id"] not in core.souls.get_soul(s3)["shared_project_namespace_ids"]

        # Will module goals & autonomy compile into context when enabled
        core.souls.set_will_autonomy(s1, "proactive")
        g = core.souls.create_goal(s1, kind="goal", title="本周提醒用户少熬夜看展前早睡")
        rec_will = core.recall.recall(s1, "美术馆", audience="dm", mode="eco")
        assert "少熬夜看展前早睡" in rec_will["compiled_context"]["text"]
        assert "主动推进" in rec_will["compiled_context"]["text"]

        # Completing or deleting goal removes it from active Will context
        core.souls.update_goal(s1, g["id"], status="completed")
        rec_after = core.recall.recall(s1, "美术馆", audience="dm", mode="eco")
        assert "少熬夜看展前早睡" not in rec_after["compiled_context"]["text"]
    finally:
        core.close()


def test_auto_escalation_playground_and_domestic_cost_api(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        sid = core.characters.create("冷依依", share_global=False)
        ch = core.characters.get(sid)
        # Seed a dormant memory (low activation)
        core.memories.add(
            core.owner_id, ch["character_namespace_id"],
            "三个月前买过一杯甜桂花拿铁", activation=0.14, visibility="private",
        )

        client = TestClient(create_app(core), base_url="http://127.0.0.1:8730")
        hdr = {"X-Anima-Client": "webui"}

        # 1. Specs & presets endpoint
        r_specs = client.get("/api/modules/specs")
        assert r_specs.status_code == 200
        assert any(p["id"] == "memory_only" for p in r_specs.json()["presets"])

        # 2. Playground with mode='auto' in DM auto-escalates when hitting dormant memory!
        r_pg_dm = client.post(
            f"/api/souls/{sid}/simulate",
            headers=hdr,
            json={"message": "还记得我三个月前买过的桂花拿铁吗？", "audience": "dm", "mode": "auto", "use_llm": False},
        )
        assert r_pg_dm.status_code == 200
        pg_dm = r_pg_dm.json()
        assert pg_dm["generated_by"] == "dry_run"
        assert pg_dm["runtime_mode"] == "deep"
        assert pg_dm["decision"]["auto_escalated"] is True
        assert pg_dm["decision"]["woken_count"] == 1

        # 3. Playground in Group mode physically blocks that private memory!
        r_pg_grp = client.post(
            f"/api/souls/{sid}/simulate",
            headers=hdr,
            json={"message": "桂花拿铁", "audience": "group", "mode": "deep", "use_llm": False},
        )
        assert r_pg_grp.status_code == 200
        pg_grp = r_pg_grp.json()
        assert pg_grp["decision"]["blocked_private_count"] == 1
        assert pg_grp["memories"] == []

        # 4. Domestic presets & cost summary
        preset_ids = {p["id"] for p in PROVIDER_PRESETS}
        assert {"deepseek", "siliconflow", "dashscope", "zhipu", "ark", "moonshot", "ollama"} <= preset_ids

        r_cost = client.get("/api/models/cost")
        assert r_cost.status_code == 200
        assert r_cost.json()["zero_cost_local"] is True
    finally:
        core.close()
