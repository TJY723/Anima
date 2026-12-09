"""Tests for Multi-Soul isolation, cross-group channel continuity, forgetting/rehearsal,
soul affect evolution/rollback, and Eco vs Deep context compilation.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from starlette.testclient import TestClient

from anima.core.instance import Anima
from anima.core.services.events import EventIn
from anima.server.app import create_app


def test_multi_soul_isolation_and_cross_group_channel_continuity(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        # Two completely independent Souls (neither shares global card by default)
        soul_a = core.characters.create("冷依依", share_global=False)
        soul_b = core.characters.create("林屿", share_global=False)
        ch_a = core.characters.get(soul_a)
        ch_b = core.characters.get(soul_b)

        # Bind TWO different QQ groups to Soul A -> memories must seamlessly continue across groups!
        core.souls.bind_channel(soul_a, "qq", "group:1001", "QQ · 深夜闲聊群")
        core.souls.bind_channel(soul_a, "qq", "group:2002", "QQ · 创作交流群")

        # Ingest Group A & Group B events using ONLY platform + channel_key (no explicit character_id)
        r1 = core.log_realtime_events(
            platform="qq",
            external_session_id="qq:group:1001:day1",
            channel_key="group:1001",
            channel_label="QQ · 深夜闲聊群",
            title="深夜闲聊群记录",
            events=[EventIn("user", "我们在深夜闲聊群约好冬天去海边灯塔看初雪。", "2026-11-20T22:00:00+08:00")],
        )
        r2 = core.log_realtime_events(
            platform="qq",
            external_session_id="qq:group:2002:day2",
            channel_key="group:2002",
            channel_label="QQ · 创作交流群",
            title="创作交流群记录",
            events=[EventIn("user", "刚换到创作交流群，顺便补充海边灯塔旁边有家旧书店。", "2026-11-21T20:00:00+08:00")],
        )
        assert r1["soul_id"] == soul_a
        assert r2["soul_id"] == soul_a

        # Soul A recalls turns from BOTH QQ groups in deep mode; Soul B sees ZERO of them!
        rec_a = core.recall.recall(soul_a, "海边灯塔", mode="deep", include_history=True)
        assert len(rec_a["history"]) == 2
        labels = {h["channel_label"] for h in rec_a["history"]}
        assert labels == {"QQ · 深夜闲聊群", "QQ · 创作交流群"}

        rec_b = core.recall.recall(soul_b, "海边灯塔", mode="deep", include_history=True)
        assert rec_b["history"] == []
        assert rec_b["memories"] == []

        # Separate impressions & memories per soul
        core.memories.add(
            core.owner_id, ch_a["character_namespace_id"],
            "依依觉得用户深夜聊天时很温柔细心", source_platform="qq", source_channel="QQ · 深夜闲聊群",
            emotion_tag="温暖", emotion_intensity=0.8,
        )
        core.memories.add(
            core.owner_id, ch_b["character_namespace_id"],
            "林屿觉得用户讨论结构问题时一针见血", source_platform="qq", source_channel="QQ · 创作交流群",
            emotion_tag="专注", emotion_intensity=0.7,
        )
        assert len(core.recall.recall(soul_a, "一针见血", mode="deep")["memories"]) == 0
        assert len(core.recall.recall(soul_b, "温柔细心", mode="deep")["memories"]) == 0
    finally:
        core.close()


def test_forgetting_decay_and_eco_vs_deep_waking_compiler(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        soul_id = core.characters.create("冷依依", share_global=False)
        ch = core.characters.get(soul_id)
        ns = ch["character_namespace_id"]

        m_pinned = core.memories.add(
            core.owner_id, ns, "用户和依依约定每年立冬互推一首钢琴曲",
            importance=0.9, pinned=True, emotion_tag="温暖", emotion_intensity=0.9,
        )
        m_locked = core.memories.add(
            core.owner_id, ns, "用户在市北旧书店买过一本绝版诗集",
            importance=0.6,
        )
        core.memories.set_locked(core.owner_id, m_locked, True)
        m_casual = core.memories.add(
            core.owner_id, ns, "某天路过巷口买了一杯很甜的桂花拿铁",
            importance=0.35, stability=0.3,
        )

        # Simulate 95 days elapsed without recall -> casual memory decays to dormant, pinned & locked stay intact
        future = datetime.now(timezone.utc) + timedelta(days=95)
        dec = core.souls.apply_decay(soul_id=soul_id, as_of=future)
        assert dec["decayed"] == 1
        assert dec["newly_dormant"] == 1

        assert core.memories.get(core.owner_id, m_pinned)["activation"] == 1.0
        assert core.memories.get(core.owner_id, m_locked)["activation"] == 1.0
        assert core.memories.get(core.owner_id, m_casual)["activation"] < 0.25

        # Eco mode (fast reply): skips dormant memory & stays concise within 750-token budget
        eco = core.recall.recall(soul_id, "桂花拿铁", mode="eco")
        assert eco["runtime_mode"] == "eco"
        assert eco["memories"] == []
        assert eco["meta"]["dormant_skipped"] == 1
        assert eco["compiled_context"]["budget_tokens"] == 750

        # Deep mode (precise thinking): wakes dormant memory, compiles it into prompt, and rehearses it back to vivid!
        deep = core.recall.recall(soul_id, "桂花拿铁", mode="deep", rehearse=True)
        assert deep["runtime_mode"] == "deep"
        assert len(deep["memories"]) == 1
        assert deep["memories"][0]["id"] == m_casual
        assert deep["memories"][0]["woken_from_dormant"] is True
        assert "重新唤醒的沉睡记忆" in deep["compiled_context"]["text"]
        assert deep["compiled_context"]["budget_tokens"] == 3200
        # Rehearsal restored clarity back above vivid threshold!
        revived = core.memories.get(core.owner_id, m_casual)
        assert revived["activation"] >= 0.65
        assert revived["recall_count"] == 1
    finally:
        core.close()


def test_soul_affect_evolution_lock_rollback_and_rest_api(tmp_path: Path):
    core = Anima.open(tmp_path / "data")
    try:
        soul_id = core.characters.create("冷依依", share_global=False)
        client = TestClient(create_app(core), base_url="http://127.0.0.1:8730")
        hdr = {"X-Anima-Client": "webui"}

        # List souls via REST
        r_list = client.get("/api/souls")
        assert r_list.status_code == 200
        souls = r_list.json()
        assert len(souls) == 1
        assert souls[0]["soul_type"] == "character"
        assert souls[0]["default_mode"] == "eco"

        # Switch default mode to deep
        r_patch = client.patch(f"/api/souls/{soul_id}", headers=hdr, json={"default_mode": "deep"})
        assert r_patch.status_code == 200
        assert r_patch.json()["default_mode"] == "deep"

        # Auto-evolve affect from warm conversation turns
        core.souls.evolve_affect_from_events(
            soul_id,
            [
                {"id": "evt_1", "role": "user", "content": "谢谢你一直陪着我，我们一起去看初雪和画展吧，真好。"},
            ],
            use_llm=False,
        )
        s1 = client.get(f"/api/souls/{soul_id}").json()
        assert s1["affect"]["mood"] == "温暖"
        assert s1["affect"]["warmth"] > 0.60
        assert len(s1["affect_history"]) == 1
        hist_id = s1["affect_history"][0]["id"]

        # Manual calibration & lock
        r_aff = client.patch(
            f"/api/souls/{soul_id}/affect",
            headers=hdr,
            json={"mood": "挂念", "mood_note": "惦记着你的睡眠", "warmth": 0.82, "locked": True, "reason": "手动校准"},
        )
        assert r_aff.status_code == 200
        assert r_aff.json()["affect"]["mood"] == "挂念"
        assert r_aff.json()["affect"]["locked"] is True

        # Locked affect ignores automated evolution
        core.souls.evolve_affect_from_events(
            soul_id, [{"id": "evt_2", "role": "user", "content": "生气，算了别烦我"}], use_llm=False
        )
        assert client.get(f"/api/souls/{soul_id}").json()["affect"]["mood"] == "挂念"

        # Revert to earlier history snapshot
        r_rev = client.post(f"/api/souls/{soul_id}/affect/{hist_id}/revert", headers=hdr, json={})
        assert r_rev.status_code == 200
        assert r_rev.json()["affect"]["mood"] == "温暖"

        # Bind & unbind channel via REST
        r_ch = client.post(
            f"/api/souls/{soul_id}/channels",
            headers=hdr,
            json={"platform": "qq", "channel_key": "group:7788", "label": "QQ · 冬夜漫谈群"},
        )
        assert r_ch.status_code == 201
        cid = r_ch.json()["id"]
        assert any(c["label"] == "QQ · 冬夜漫谈群" for c in client.get(f"/api/souls/{soul_id}").json()["channels"])
        assert client.delete(f"/api/souls/{soul_id}/channels/{cid}", headers=hdr).status_code == 200
    finally:
        core.close()
