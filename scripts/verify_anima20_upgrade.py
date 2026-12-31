"""Rehearse the local v1.5.1 upgrade and rollback on a new, synthetic library only."""

from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "ac6e89d840c9c69dfde12bf8b487d4f6815e04a0"
STAGES = ("seed", "upgrade", "reopen", "restore-old", "restore-new", "rollback", "recheck")
PREFIX = "anima20-upgrade-"
TEXT = "合成档案：每月第一个周末整理植物图册。"
MESSAGE = "谢谢你陪我整理书架上的图册。"
NEW = "升级后单独添加的合成记忆。"
ROLES = {"chat": "offline-chat", "extraction": "offline-notes"}


def offline(request):
    raise AssertionError("The upgrade drill must never contact a model or external service")


def fingerprint(folder: Path) -> dict[str, str]:
    """Cover the closed database and every attachment, not only their row counts."""
    result = {}
    for item in folder.rglob("*"):
        if item.is_symlink():
            raise ValueError("Only regular fixture files may be copied")
        if item.is_file():
            result[item.relative_to(folder).as_posix()] = hashlib.sha256(item.read_bytes()).hexdigest()
    return result


def seed(app) -> dict[str, str]:
    from anima.core.services.astrbot import AstrBotLinks, Grant
    from anima.core.services.events import EventIn

    soul = app.characters.create("微光", persona={"personality": "安静，喜欢观察植物。"}, share_global=False)
    namespace = app.characters.get(soul)["character_namespace_id"]
    memory = app.memories.add(app.owner_id, namespace, TEXT, pinned=True, epistemic="user_confirmed")
    app.log_realtime_events(
        platform="qa", character_id=soul, external_session_id="fixture", audience="dm",
        events=[EventIn("user", MESSAGE, "2025-01-02T12:00:00+00:00", sender_principal_id=app.owner_id)],
    )
    app.knowledge.ingest_bytes("合成样例", TEXT.encode(), filename="sample.txt", auto_embed=False)
    provider = app.gateway.create_provider("本地模拟", "ollama", "http://127.0.0.1:11434")
    for role, name in ROLES.items():
        app.gateway.set_role(role, provider["id"], name, temperature=0.35)
    app.gateway.update_policy({"paused": False, "auto_extract": False, "daily_token_budget": 12345})
    account = app.people.link(app.owner_id, "qq", "sample-only")["id"]
    links = AstrBotLinks(app)
    pairing = links.create(Grant(soul_id=soul, account_ids=[account], adapter_id="offline", mode="both"), pair=True)
    plugin = links.exchange(pairing["token"])
    assert plugin and not links.exchange(pairing["token"])
    return {"owner": app.owner_id, "instance": app.instance_id, "soul": soul, "namespace": namespace,
            "memory": memory, "provider": provider["id"], "account": account, "token_id": pairing["id"], "plugin": plugin}


def inspect_sample(app, state: dict[str, str], *, restored: bool) -> None:
    from anima.core.services.astrbot import AstrBotLinks

    db = app.db
    assert db.query_one("SELECT max(version) FROM schema_migrations")[0] == 44
    assert db.query_one("PRAGMA integrity_check")[0] == "ok" and not db.query("PRAGMA foreign_key_check")
    assert app.owner_id == state["owner"]
    card = app.characters.get(state["soul"])
    assert card["name"] == "微光" and card["persona"]["personality"] == "安静，喜欢观察植物。"
    assert card["character_namespace_id"] == state["namespace"]
    memory = app.memories.get(app.owner_id, state["memory"])
    assert memory["content"] == TEXT and memory["pinned"] and memory["epistemic"] == "user_confirmed"
    assert memory["namespace_id"] == state["namespace"]
    event = db.query_one("SELECT content,sender_principal_id FROM raw_events WHERE role='user'")
    assert event["content"] == MESSAGE and event["sender_principal_id"] == app.owner_id
    assert (app.data_dir / db.query_one("SELECT stored_path FROM files")[0]).read_bytes() == TEXT.encode()
    assert not db.query_one("SELECT 1 FROM soul_life WHERE care_on=1")
    assert not db.query_one("SELECT 1 FROM astrbot_links WHERE deliver=1")
    assert not app.gateway.list_egress()
    (provider,) = app.gateway.list_providers()
    assert provider["name"] == "本地模拟" and provider["kind"] == "ollama"
    policy = app.gateway.get_policy()
    assert policy["daily_token_budget"] == 12345 and not policy["auto_extract"]
    links = AstrBotLinks(app)
    credential = app.agents.verify_token(state["plugin"], astrbot=True)
    if restored:
        # A portable ZIP restored to a fresh instance must not turn old authorizations back on.
        assert app.instance_id != state["instance"] and provider["id"] != state["provider"]
        assert not provider["has_api_key"] and policy["paused"]
        assert all(app.gateway.get_role(role) is None for role in ROLES)
        assert credential is None and not links.list_active()
        assert not db.query_one("SELECT 1 FROM app_tokens WHERE revoked_at IS NULL")
        assert not db.query_one("SELECT 1 FROM settings WHERE key LIKE 'continuity.handoff.%'")
        assert not app.continuity.grants.active(state["soul"])
        return
    assert app.instance_id == state["instance"] and provider["id"] == state["provider"] and not policy["paused"]
    for role, name in ROLES.items():
        model = app.gateway.get_role(role)
        assert model["model"] == name and model["provider_id"] == state["provider"] and model["temperature"] == 0.35
    assert credential and credential["id"] == state["token_id"] and credential["principal_id"] == state["soul"]
    (link,) = links.list_active()
    assert link["state"] == "paired" and link["account_ids"] == [state["account"]] and not link["deliver"]
    status = links.status(state["token_id"], state["plugin"])
    assert status["adapter_id"] == "offline" and status["mode"] == "both" and len(status["accounts"]) == 1


def exercise(folder: Path, stage: str, state: dict[str, str]) -> dict[str, str]:
    """Resolve each code version in its own interpreter. Never accept a user data directory."""
    if (stage not in STAGES or folder.parent != Path(tempfile.gettempdir()).resolve()
            or not folder.name.startswith(PREFIX) or folder != Path.cwd().resolve()):
        raise ValueError("An upgrade drill needs a dedicated temporary directory and a known stage")
    source = (folder if stage in ("seed", "rollback") else ROOT) / "src"
    sys.path.insert(0, str(source))
    import httpx

    import anima
    from anima.core.secrets import MemorySecretStore

    assert Path(anima.__file__).resolve().is_relative_to(source.resolve())
    restored = stage in ("restore-old", "restore-new")
    data = folder / (stage if restored or stage == "rollback" else "live")
    if data.resolve().parent != folder:
        raise ValueError("Unexpected fixture location")
    with anima.Anima.open(data, secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as app:
        if stage == "seed":
            state = seed(app)
        inspect_sample(app, state, restored=restored)
        soul = state["soul"]
        changed = stage in ("reopen", "restore-new", "recheck")
        assert bool(app.db.query_one("SELECT 1 FROM memories WHERE content=?", (NEW,))) == changed
        if not restored:
            assert bool(app.continuity.grants.active(soul)) == changed
        if stage == "seed":
            app.archive.export_full_backup(folder / "old.zip")
        elif stage == "upgrade":
            from anima.core.services.relationships import Correction

            app.memories.add(app.owner_id, state["namespace"], NEW)
            # The new settings must be opt-in, switchable and persistent across a genuine restart.
            app.continuity.configure(state["token_id"], True, 0)
            assert app.continuity.grants.active(soul)
            app.continuity.configure(state["token_id"], False, 1)
            assert not app.continuity.grants.active(soul)
            app.continuity.configure(state["token_id"], True, 2)
            revision = app.relationships.get(app.owner_id, soul)["revision"]
            app.relationships.edit(app.owner_id, soul, Correction(revision=revision, paused=True))
            app.archive.export_full_backup(folder / "new.zip")
        elif stage == "reopen":
            for version in ("old", "new"):
                app.archive.restore_full_backup(folder / (version + ".zip"), folder / ("restore-" + version))
        assert bool(app.relationships.get(app.owner_id, soul)["paused"]) == (changed or stage == "upgrade")
        assert not app.gateway.list_egress()
    return state


def verify() -> None:
    if not __debug__:
        raise RuntimeError("Run without Python optimization so the drill checks remain enabled")
    revision = subprocess.check_output(["git", "rev-parse", "v1.5.1^{commit}"], cwd=ROOT, text=True).strip()
    if revision != BASE:
        raise ValueError("This drill requires the local v1.5.1 tag at " + BASE)
    archive = subprocess.check_output(["git", "archive", "--format=zip", BASE, "src/anima"], cwd=ROOT)
    with tempfile.TemporaryDirectory(prefix=PREFIX) as tmp:
        folder = Path(tmp).resolve()
        with zipfile.ZipFile(io.BytesIO(archive)) as contents:
            contents.extractall(folder)
        state = {}
        for stage in STAGES:
            if stage == "upgrade":
                closed = fingerprint(folder / "live")
                assert "anima.db" in closed and any(name.startswith("files/") for name in closed)
                shutil.copytree(folder / "live", folder / "before")
                assert fingerprint(folder / "before") == closed
            if stage == "rollback":
                assert fingerprint(folder / "before") == closed
                shutil.copytree(folder / "before", folder / "rollback")
                assert fingerprint(folder / "rollback") == closed
            # The synthetic plugin credential stays in the private pipes, never in arguments, files or the log.
            result = subprocess.run(
                [sys.executable, "-I", "-B", "-X", "utf8", str(Path(__file__).resolve()), "--child", stage],
                cwd=folder, input=json.dumps(state), encoding="utf-8", stdout=subprocess.PIPE, check=True, timeout=90,
                env={**os.environ, "ANIMA_SCAN_DRIVES": "0"},
            )
            state = json.loads(result.stdout)
            print(f"{stage} ok (schema 44)", flush=True)
        assert fingerprint(folder / "before") == closed
        print("PASS v1.5.1 upgrade, restart, both archive restores, closed-copy rollback and live recheck")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--child" and not sys.stdout.isatty():
        output = exercise(Path.cwd().resolve(), sys.argv[2], json.load(sys.stdin))
        json.dump(output, sys.stdout)
    elif len(sys.argv) == 1:
        verify()
    else:
        raise SystemExit("Run verify_anima20_upgrade.py without arguments")
