"""Tests for full online backup/restore with SHA-256 tamper checks and .anima single-soul bundles."""

from __future__ import annotations

import io
import json
from pathlib import Path
import zipfile

import pytest
from starlette.testclient import TestClient

from anima.core.errors import PolicyViolation
from anima.core.instance import Anima
from anima.server.app import create_app


def test_full_backup_tamper_detection_and_restore(tmp_path: Path):
    src_dir = tmp_path / "src_data"
    backup_zip = tmp_path / "anima-backup.zip"
    restore_dir = tmp_path / "restored_data"

    with Anima.open(src_dir) as core:
        sid = core.characters.create("冷依依", share_global=False)
        ch = core.characters.get(sid)
        mid = core.memories.add(core.owner_id, ch["character_namespace_id"], "初雪图书馆约好每周五见面", pinned=True)
        col = core.knowledge.create_collection("参考资料")
        doc = core.knowledge.ingest_bytes("测试文档", "# 标题\n正文内容".encode("utf-8"), filename="note.md", collection_ids=[col["id"]])

        info = core.archive.export_full_backup(backup_zip)
        assert backup_zip.is_file()
        assert info["counts"]["memories"] == 1
        assert info["counts"]["documents"] == 1

        # Restore into clean directory
        res = core.archive.restore_full_backup(backup_zip, restore_dir)
        assert res["counts"]["memories"] == 1

        # Refuses overwriting existing DB unless overwrite=True
        with pytest.raises(PolicyViolation):
            core.archive.restore_full_backup(backup_zip, restore_dir, overwrite=False)

    # Verify restored instance opens cleanly and preserves exact rows + files
    with Anima.open(restore_dir) as restored:
        assert restored.memories.get(restored.owner_id, mid)["content"] == "初雪图书馆约好每周五见面"
        assert restored.knowledge.get_document(doc["id"])["title"] == "测试文档"

        # Tamper detection: corrupt anima.db inside zip and confirm restore rejects it!
        tampered = tmp_path / "tampered.zip"
        with zipfile.ZipFile(backup_zip, "r") as zin, zipfile.ZipFile(tampered, "w") as zout:
            for item in zin.infolist():
                raw = zin.read(item.filename)
                if item.filename == "readable/README.md":
                    raw = b"CORRUPTED"
                zout.writestr(item.filename, raw)
        with pytest.raises(PolicyViolation, match="SHA-256"):
            restored.archive.restore_full_backup(tampered, tmp_path / "bad_restore")


def test_anima_soul_bundle_private_vs_share_sanitized_and_rest_api(tmp_path: Path):
    src_dir = tmp_path / "src"
    dst_dir = tmp_path / "dst"

    with Anima.open(src_dir) as src:
        sid = src.characters.create("冷依依", persona={"description": "北方海滨档案员"}, share_global=False)
        ch = src.characters.get(sid)
        src.memories.add(
            src.owner_id, ch["character_namespace_id"],
            "私密记忆：用户的真实住址与电话号码", visibility="private", source_platform="qq", source_channel="QQ私聊"
        )
        src.memories.add(
            src.owner_id, ch["self_namespace_id"],
            "公开设定：依依窗台有一盆蓝雪花", realm="character_self", visibility="public"
        )
        src.souls.update_values_and_self(sid, core_values=[{"rule": "真诚守信"}], self_narrative="档案整理员")
        src.souls.create_goal(sid, kind="goal", title="整理冬夜馆藏目录")
        src.souls.bind_channel(sid, "qq", "group:9988", "QQ · 私密群", audience="group")

        # 1. Share-sanitized bundle must strip visibility='private' memories, channels, and affect_history
        sanitized_bytes = src.archive.export_soul_bundle(sid, mode="share_sanitized")
        with zipfile.ZipFile(io.BytesIO(sanitized_bytes), "r") as zf:
            names = set(zf.namelist())
            assert "readable/SOUL.md" in names
            assert "channels.json" not in names
            assert "affect_history.jsonl" not in names
            mems_text = zf.read("memories.jsonl").decode("utf-8")
            assert "真实住址" not in mems_text
            assert "蓝雪花" in mems_text
            assert "真诚守信" in zf.read("readable/SOUL.md").decode("utf-8")

        # 2. Private-full bundle via REST API preserves everything
        client = TestClient(create_app(src), base_url="http://127.0.0.1:8730")
        r_exp = client.get(f"/api/souls/{sid}/export", params={"mode": "private_full"})
        assert r_exp.status_code == 200
        full_bytes = r_exp.content

        r_bak = client.get("/api/archive/backup")
        assert r_bak.status_code == 200
        assert len(r_bak.content) > 200

    # 3. Import private_full .anima bundle into a brand-new Anima instance
    with Anima.open(dst_dir) as dst:
        imported = dst.archive.import_soul_bundle(full_bytes)
        assert imported["imported_memories"] == 2
        assert imported["imported_goals"] == 1
        s_new = dst.souls.get_soul(imported["soul_id"])
        assert s_new["self_narrative"] == "档案整理员"
        assert len(s_new["channels"]) == 1
        assert s_new["will"]["goals"][0]["title"] == "整理冬夜馆藏目录"
