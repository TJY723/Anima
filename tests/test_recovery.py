"""Real archive validation and crash recovery in isolated data directories."""

import hashlib
import json
import secrets
import sqlite3
import zipfile

import pytest
from fastapi.testclient import TestClient

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import InstanceLockedError, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.server import create_app


@pytest.fixture()
def sample(tmp_path):
    source = tmp_path / "source"
    archive = tmp_path / "full.zip"
    with Anima.open(source, secret_store=MemorySecretStore()) as a:
        a.memories.add(a.owner_id, a.global_namespace_id, "星河合奏团")
        a.knowledge.ingest_bytes("年历", "上弦月备忘".encode(), filename="sample.txt")
        app = a.agents.create("Client")
        old = a.agents.issue_token(app["id"])["token"]
        p = a.gateway.create_provider("Sample", "openai_compatible", "https://mock.invalid", api_key="unused-test-key")
        a.gateway.set_role("extraction", p["id"], "test")
        a.archive.export_full_backup(archive)
        return archive, a.instance_id, old


def client(a):
    return owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"})


def preview(c, z):
    uploaded = c.post("/api/uploads", params={"filename": "copy.zip"}, content=z.read_bytes()).json()
    return c.post("/api/archive/restore/preview", json={"upload_id": uploaded["upload_id"]})


def confirm(c, key, **kwargs):
    return c.post("/api/archive/restore/confirm", json={"preview_id": key, "confirm": True, **kwargs})


def test_preview_cancel_confirmation_restart_and_rollback(sample, tmp_path):
    z, old_instance, token = sample
    root = tmp_path / "dest"
    with Anima.open(root, secret_store=MemorySecretStore()) as a, client(a) as c:
        current = a.memories.add(a.owner_id, a.global_namespace_id, "当前库里的留言")
        r = preview(c, z)
        assert r.status_code == 200, r.text
        plan = r.json()
        assert plan["counts"]["memories"] == 1 and plan["counts"]["documents"] == 1
        assert plan["sha256"] == hashlib.sha256(z.read_bytes()).hexdigest()
        assert c.post("/api/archive/restore/cancel", json={"preview_id": plan["preview_id"]}).is_success
        assert confirm(c, plan["preview_id"]).status_code in (404, 409)
        fresh = preview(c, z).json()
        key = fresh["preview_id"]
        assert confirm(c, key, confirm=False).status_code == 422
        assert confirm(c, key).json()["state"] == "pending"
        assert confirm(c, key).status_code == 409
        assert a.memories.get(a.owner_id, current)["content"] == "当前库里的留言"

    with Anima.open(root, secret_store=MemorySecretStore()) as b, client(b) as c:
        assert b.instance_id != old_instance and b.agents.verify_token(token) is None
        assert b.gateway.get_role("extraction") is None and b.gateway.get_policy()["paused"]
        assert not b.gateway.list_providers()[0]["has_api_key"]
        assert not b.gateway.list_providers()[0]["key_hint"]
        assert [m["content"] for m in c.get("/api/memories").json()] == ["星河合奏团"]
        stored = b.db.query_one("SELECT stored_path FROM files")[0]
        assert (root / stored).read_text(encoding="utf8") == "上弦月备忘"
        after = c.get("/api/archive/restore").json()
        assert after["state"] == "complete" and len(after["points"]) == 1
        point = after["points"][0]["id"]
        before = c.get("/api/archive/points/" + point)
        assert before.status_code == 200
        rollback = tmp_path / "rollback.zip"
        rollback.write_bytes(before.content)
        assert zipfile.is_zipfile(rollback)
        undo = c.post("/api/archive/restore/preview", json={"point_id": point})
        assert undo.is_success and undo.json()["counts"]["documents"] == 0
        assert confirm(c, undo.json()["preview_id"]).is_success
    with Anima.open(root) as restored:
        assert restored.memories.get(restored.owner_id, current)["content"] == "当前库里的留言"
        assert not list((root / "files").rglob("*"))
        assert not restored.db.query("PRAGMA foreign_key_check")


def test_recovery_is_local_owner_only(sample, tmp_path):
    z, _, _ = sample
    with Anima.open(tmp_path / "dest") as a:
        owner = secrets.token_urlsafe()
        remote = create_app(a, owner_token=owner, allow_remote=True)
        with TestClient(remote, headers={"Authorization": "Bearer " + owner}) as c:
            assert c.get("/api/archive/restore").status_code == 403
            assert preview(c, z).status_code == 403
        app = a.agents.create("Independent")
        credential = a.agents.issue_token(app["id"])["token"]
        with TestClient(create_app(a), base_url="http://localhost",
                        headers={"Authorization": "Bearer " + credential}) as c:
            assert c.get("/api/archive/restore").status_code == 403


def test_active_data_dir_can_never_be_overwritten(sample, tmp_path):
    z, _, _ = sample
    with Anima.open(tmp_path / "dest") as a:
        mid = a.memories.add(a.owner_id, a.global_namespace_id, "处理中")
        with pytest.raises(InstanceLockedError):
            a.archive.restore_full_backup(z, a.data_dir, overwrite=True)
        assert a.memories.get(a.owner_id, mid)["content"] == "处理中"


def test_staged_edits_prevent_switch(sample, tmp_path):
    root = tmp_path / "dest"
    with Anima.open(root) as a, client(a) as c:
        mid = a.memories.add(a.owner_id, a.global_namespace_id, "原始库")
        key = preview(c, sample[0]).json()["preview_id"]
        assert confirm(c, key).is_success
    incoming = next((root / "recovery").glob("*/incoming/anima.db"))
    with incoming.open("ab") as f:
        f.write(b"unexpected")
    with Anima.open(root) as b, client(b) as c:
        assert b.memories.get(b.owner_id, mid)["content"] == "原始库"
        assert c.get("/api/archive/restore").json()["state"] == "failed"


def test_interrupted_switch_rolls_back_on_cold_start(sample, tmp_path, monkeypatch):
    from anima.core.services import recovery

    root = tmp_path / "dest"
    with Anima.open(root) as a, client(a) as c:
        mid = a.memories.add(a.owner_id, a.global_namespace_id, "原始库")
        a.knowledge.ingest_bytes("稿件", "原稿保留".encode(), filename="origin.txt")
        file = a.db.query_one("SELECT stored_path FROM files")[0]
        assert confirm(c, preview(c, sample[0]).json()["preview_id"]).is_success
    orig = recovery._move

    def stop_before_db(src, dst):
        if src.name == "anima.db" and src.parent.name == "incoming":
            raise KeyboardInterrupt
        orig(src, dst)

    with monkeypatch.context() as patch:
        patch.setattr(recovery, "_move", stop_before_db)
        with pytest.raises(KeyboardInterrupt):
            Anima.open(root)
    with Anima.open(root) as b, client(b) as c:
        assert b.memories.get(b.owner_id, mid)["content"] == "原始库"
        assert (root / file).read_text(encoding="utf8") == "原稿保留"
        assert c.get("/api/archive/restore").json()["state"] == "failed"


@pytest.mark.parametrize("problem", ["missing_file", "unrelated", "duplicate", "extra", "unknown_schema", "bad_zip"])
def test_self_consistent_but_invalid_backups_never_replace_data(sample, tmp_path, problem):
    zip_in, _, _ = sample
    rewritten = tmp_path / "candidate.zip"
    with zipfile.ZipFile(zip_in) as z:
        data = {name: z.read(name) for name in z.namelist()}
    manifest = json.loads(data.pop("manifest.json"))
    if problem == "missing_file":
        data = {k: value for k, value in data.items() if not k.startswith("files/")}
    if problem == "extra":
        data[".secrets.json"] = b"{}"
    if problem == "duplicate":
        data["ANIMA.db"] = data["anima.db"]
    if problem in ("unrelated", "unknown_schema"):
        stage = tmp_path / "staged.db"
        if problem == "unknown_schema":
            stage.write_bytes(data["anima.db"])
        db = sqlite3.connect(stage)
        db.execute("CREATE TABLE unrecognized(data TEXT)")
        db.commit()
        db.close()
        data["anima.db"] = stage.read_bytes()
    manifest["checksums"] = {name: hashlib.sha256(payload).hexdigest() for name, payload in data.items()}
    with zipfile.ZipFile(rewritten, "w") as target:
        for name, payload in data.items():
            target.writestr(name, payload)
        target.writestr("manifest.json", json.dumps(manifest))
    if problem == "bad_zip":
        rewritten.write_bytes(b"not a zip")
    with Anima.open(tmp_path / "dest") as a, client(a) as c:
        response = preview(c, rewritten)
        assert response.status_code == 422, response.text
        assert c.get("/api/archive/restore").json()["state"] == "idle"
        with pytest.raises(PolicyViolation):
            a.archive.restore_full_backup(rewritten, tmp_path / "new")
        assert not (tmp_path / "new" / "anima.db").exists()


def test_owner_project_counts_exclude_private_agent_namespaces(sample, tmp_path):
    with Anima.open(tmp_path / "current") as a, client(a) as c:
        a.agents.create("Independent")
        a.create_project_namespace("Design", [])
        assert c.get("/api/overview").json()["stats"]["projects"] == 1
        plan = preview(c, sample[0]).json()
        assert plan["counts"]["projects"] == 0
        outcome = a.archive.restore_full_backup(sample[0], tmp_path / "destination")
        with Anima.open(tmp_path / "destination") as restored:
            assert outcome["instance_id"] == restored.instance_id != sample[1]


def test_repeated_restore_keeps_local_reauthorization_available(sample, tmp_path):
    root = tmp_path / "current"
    for i in range(2):
        with Anima.open(root) as a, client(a) as c:
            if not i:
                token_id = a.agents.issue_token(a.agents.create("Test")["id"])["id"]
                with a.db.tx() as db:
                    db.execute("INSERT INTO managed_connections VALUES ('test',?,'sample')", (token_id,))
            assert confirm(c, preview(c, sample[0]).json()["preview_id"]).is_success
    with Anima.open(root) as a:
        assert [tuple(r) for r in a.db.query("SELECT * FROM managed_connections")] == [("test", None, "sample")]


def _old_directory(root, monkeypatch):
    from anima.core import db

    previous = [migration for migration in db._migrations() if migration[0] <= 9]
    with monkeypatch.context() as patch:
        patch.setattr(db, "_migrations", lambda: previous)
        with Anima.open(root) as old:
            old.memories.add(old.owner_id, old.global_namespace_id, "升级前保留的内容")
            old.knowledge.ingest_bytes("旧稿", "完整附件".encode(), filename="sample.txt")
            return old.db.query_one("SELECT stored_path FROM files")[0]


def test_upgrade_makes_one_verified_reusable_recovery_point(tmp_path, monkeypatch):
    root = tmp_path / "original"
    path = _old_directory(root, monkeypatch)
    for _ in range(2):
        with Anima.open(root) as a, client(a) as c:
            points = c.get("/api/archive/restore").json()["points"]
            assert len(points) == 1 and points[0]["kind"] == "upgrade"
            previous = root / "recovery" / points[0]["id"] / "before"
            assert (previous / path).read_bytes() == "完整附件".encode()
            saved = c.get("/api/archive/points/" + points[0]["id"])
            assert saved.is_success
            backup = tmp_path / "preupgrade.zip"
            backup.write_bytes(saved.content)
            result = preview(c, backup).json()
            assert result["schema_version"] == 9 and result["counts"]["memories"] == 1
    with Anima.open(tmp_path / "fresh") as fresh, client(fresh) as c:
        assert c.get("/api/archive/restore").json()["points"] == []


def test_insufficient_space_leaves_old_schema_intact(tmp_path, monkeypatch):
    from anima.core import db

    root = tmp_path / "original"
    _old_directory(root, monkeypatch)

    def fail(*args, **kwargs):
        raise OSError("simulated insufficient disk space")

    with monkeypatch.context() as patch:
        patch.setattr(db.Database, "backup_to", fail)
        with pytest.raises(PolicyViolation, match="升级"):
            Anima.open(root)
    con = sqlite3.connect(root / "anima.db")
    try:
        assert con.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0] == 9
        assert not list(root.glob("recovery/*/point.json"))
    finally:
        con.close()


@pytest.mark.parametrize("change", ["future", "gap", "bad_sql"])
def test_unknown_or_interrupted_migration_never_partially_upgrades(tmp_path, monkeypatch, change):
    from anima.core import db

    root = tmp_path / "original"
    _old_directory(root, monkeypatch)
    con = sqlite3.connect(root / "anima.db")
    try:
        if change == "future":
            con.execute("INSERT INTO schema_migrations VALUES (100,'test')")
        elif change == "gap":
            con.execute("DELETE FROM schema_migrations WHERE version=3")
        else:
            modified = db._migrations() + [(50, "SELECT FROM invalid;")]
            monkeypatch.setattr(db, "_migrations", lambda: modified)
        con.commit()
        initial = con.execute("SELECT * FROM schema_migrations").fetchall()
        with pytest.raises((PolicyViolation, sqlite3.OperationalError)):
            Anima.open(root)
        assert initial == con.execute("SELECT * FROM schema_migrations").fetchall()
        assert not con.execute("SELECT 1 FROM sqlite_master WHERE name='managed_connections'").fetchone()
    finally:
        con.close()


@pytest.mark.parametrize("problem", ["malformed_preference", "unknown_tone", "empty_stages", "not_a_persona"])
def test_corrupt_user_data_stops_before_switch(tmp_path, problem):
    from anima.core.services.projects import PlanEdit
    from anima.core.services.relationships import Correction

    root = tmp_path / "candidate"
    with Anima.open(root) as a:
        role = a.characters.create("Test")
        a.relationships.edit(a.owner_id, role, Correction(revision=0, paused=True))
        pid = a.create_project_namespace("Test")["id"]
        a.projects.save_plan(a.owner_id, pid, PlanEdit(revision=0, current=1, steps=[{"name": k} for k in ("确认", "测试", "交付")]))
        with a.db.tx() as db:
            db.execute({
                "malformed_preference": "UPDATE relationship_settings SET muted_json='['",
                "unknown_tone": """UPDATE relationship_settings SET voice_json='{"tone":"unknown"}'""",
                "empty_stages": "UPDATE project_plan_versions SET steps_json='[]'",
                "not_a_persona": "UPDATE persona_versions SET fields_json='[]'",
            }[problem])
        with pytest.raises(PolicyViolation):
            a.archive.export_full_backup(tmp_path / "data.zip")


@pytest.mark.parametrize("statement", [
    "UPDATE instance_meta SET value='-' WHERE key='memories_version'",
    "DELETE FROM instance_meta WHERE key='memory_feed_epoch'",
    "DELETE FROM memory_feed",
    "UPDATE sqlite_sequence SET seq=0 WHERE name='memory_feed'",
])
def test_unreadable_memory_index_stops_before_switch(tmp_path, statement):
    with Anima.open(tmp_path / "candidate") as a:
        a.memories.add(a.owner_id, a.global_namespace_id, "用于检查同步的一条记录")
        with a.db.tx() as db:
            db.execute(statement)
        with pytest.raises(PolicyViolation, match="同步"):
            a.archive.export_full_backup(tmp_path / "data.zip")
