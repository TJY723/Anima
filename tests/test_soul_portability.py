"""A shareable template must not export private interactions. Import is atomic."""

import hashlib
import io
import json
import zipfile

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.services.relationships import Correction
from anima.core.services.voice import Voice


@pytest.fixture()
def source(tmp_path):
    with Anima.open(tmp_path / "source") as core:
        sid = core.characters.create("渡船", persona={
            "description": "北方的图书馆员", "creator": "PRIVATE-author", "system_prompt": "PRIVATE-note",
            "first_mes": "PRIVATE-first", "creator_notes": "PRIVATE-extra", "speaking_style": "喜欢双关语",
        })
        role = core.characters.get(sid)
        mid = core.memories.add(core.owner_id, role["character_namespace_id"], "PRIVATE-fact", stability=0, importance=0,
                                valid_from="2025-01-01", valid_to="2025-02-01")
        core.memories.set_locked(core.owner_id, mid, True)
        published = core.memories.add(core.owner_id, role["self_namespace_id"], "收藏星图", realm="character_self",
                                      visibility="public", pinned=True, epistemic="user_confirmed",
                                      emotion_tag="PRIVATE-memory", source_channel="PRIVATE-source")
        core.memories.add(core.owner_id, role["self_namespace_id"], "PRIVATE-group", realm="character_self",
                          visibility="shareable")
        goal = core.souls.create_goal(sid, title="PRIVATE-goal")
        core.souls.update_goal(sid, goal["id"], status="completed")
        core.souls.bind_channel(sid, "test", "PRIVATE-channel", audience="group")
        core.relationships.edit(core.owner_id, sid, Correction(
            revision=0, voice=Voice(tone="frank", phrases=["专属口头禅"]), paused=True, attitude="PRIVATE-attitude"))
        yield core, sid, published


def test_sharing_only_carries_public_content_and_can_import(source, tmp_path):
    core, sid, _ = source
    packet = core.archive.export_soul_bundle(sid, mode="share_sanitized")
    with zipfile.ZipFile(io.BytesIO(packet)) as z:
        everything = b"\n".join(z.read(info) for info in z.infolist()).decode()
        assert "PRIVATE-" not in everything
        assert "专属口头禅" not in everything
        assert sid not in everything
        assert "收藏星图" in everything and "喜欢双关语" in everything
    with Anima.open(tmp_path / "dest") as dest:
        result = dest.archive.import_soul_bundle(packet)
        assert result["imported_memories"] == 1 and result["imported_goals"] == 0
        assert dest.relationships.get(dest.owner_id, result["soul_id"])["voice"] == Voice().model_dump()
        assert dest.db.query_one("SELECT pinned FROM memories")[0] == 0
        assert not dest.souls.get_soul(result["soul_id"])["share_global"]


def test_private_bundle_keeps_owner_voice_locks_dates_and_goal_status(source, tmp_path):
    core, sid, _ = source
    packet = core.archive.export_soul_bundle(sid, mode="private_full")
    with Anima.open(tmp_path / "dest") as dest:
        new = dest.archive.import_soul_bundle(packet)["soul_id"]
        rel = dest.relationships.get(dest.owner_id, new)
        assert rel["voice"]["phrases"] == ["专属口头禅"] and rel["paused"]
        assert rel["manual"]["attitude"] == "PRIVATE-attitude"
        assert dest.souls.list_goals(new)[0]["status"] == "completed"
        m = dest.db.query_one("SELECT * FROM memories WHERE content='PRIVATE-fact'")
        assert m["importance"] == m["stability"] == 0
        assert m["valid_from"] == "2025-01-01" and m["valid_to"] == "2025-02-01"
        assert m["locked"]


def test_share_preview_rejects_stale_content(source):
    core, sid, mid = source
    with owner_client(core, base_url="http://localhost", headers={"X-Anima-Client": "test"}) as client:
        result = client.get(f"/api/souls/{sid}/share-preview")
        assert result.is_success
        data = result.json()
        assert "PRIVATE-" not in result.text and "收藏星图" in result.text
        path = f"/api/souls/{sid}/export?mode=share_sanitized&preview={data['fingerprint']}"
        assert client.get(path).is_success
        core.memories.update(core.owner_id, mid, {"content": "新加入的其他内容"})
        assert client.get(path).status_code == 409


@pytest.mark.parametrize("issue", ["no_checks", "extra", "bad_data", "bad_memory", "bad_goal", "bad_voice", "future"])
def test_corrupt_soul_import_never_creates_partial_principals(source, tmp_path, issue):
    core, sid, _ = source
    raw = core.archive.export_soul_bundle(sid)
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        data = {name: z.read(name) for name in z.namelist()}
    meta = json.loads(data.pop("manifest.json"))
    if issue == "bad_memory":
        data["memories.jsonl"] += b'{"content":"bad","importance":8}\n'
    if issue == "bad_goal":
        data["will.json"] = b'{"goals":[{"title":"oops","kind":"???"}]}'
    if issue == "bad_voice":
        data["relationship.json"] = b'{"voice":{"phrases":["a","a"]}}'
    if issue == "bad_data":
        data["soul.json"] = b"["
    if issue == "future":
        meta["format_version"] = "9.0"
    meta["checksums"] = {name: hashlib.sha256(value).hexdigest() for name, value in data.items()}
    if issue == "no_checks":
        meta.pop("checksums")
    if issue == "extra":
        data["unlisted.json"] = b"{}"
    rewritten = io.BytesIO()
    with zipfile.ZipFile(rewritten, "w") as z:
        for name, value in data.items():
            z.writestr(name, value)
        z.writestr("manifest.json", json.dumps(meta))
    with Anima.open(tmp_path / "dest") as dest:
        with pytest.raises(PolicyViolation):
            dest.archive.import_soul_bundle(rewritten.getvalue())
        assert dest.stats()["souls"] == dest.stats()["memories"] == 0
        assert not dest.db.query("SELECT * FROM grants")



def test_expression_override_only_travels_in_a_private_profile(source, tmp_path):
    core, sid, _ = source
    core.relationships.edit(core.owner_id, sid, Correction(revision=1, disposition="playful"))
    with Anima.open(tmp_path / "recipient") as dest:
        for mode, wanted in (("private_full", "playful"), ("share_sanitized", "auto")):
            packet = core.archive.export_soul_bundle(sid, mode=mode)
            new = dest.archive.import_soul_bundle(packet)["soul_id"]
            state = dest.relationships.get(dest.owner_id, new)["feelings"]
            assert state["setting"] == wanted and state["timeline"] == []
