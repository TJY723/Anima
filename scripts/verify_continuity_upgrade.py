"""Exercise the 1.3 and 1.4 source trees on synthetic data only. Requires the two Git objects locally."""

from __future__ import annotations

import asyncio
import io
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASES = {34: "647234f3fa0f0146d9e71f72ccf3dd7e67ec22b6", 43: "18fcfd883cfcaa04a81ec8bf658d8e0357c69d2f"}
CURRENT_SCHEMA = 44
TEXT = "合成档案：雨后橱窗"
CUE = {"you": "小狗", "ta": "听见了。"}


async def wire(core, folder: Path, stage: str) -> None:
    """Use the opposite revision of the standalone bridge against this server, in process only."""
    plugin = (ROOT if stage == "seed" else folder) / "adapters" / "astrbot"
    sys.path.insert(0, str(plugin))
    import httpx
    from astrbot_plugin_anima import bridge

    from anima.core.secrets import MemorySecretStore
    from anima.core.services.astrbot import AstrBotLinks, Grant
    from anima.server import create_app

    assert Path(bridge.__file__).resolve().is_relative_to(plugin.resolve())
    with core.open(folder / ("wire-" + stage), secret_store=MemorySecretStore()) as a:
        soul = a.characters.create("潮汐")
        account = a.people.link(a.owner_id, "qq", "001234")["id"]
        link = AstrBotLinks(a).create(
            Grant(soul_id=soul, account_ids=[account], adapter_id="offline", mode="both"), pair=True
        )
        app = create_app(a, background_worker=False)
        target = bridge.Endpoint.parse("anima1 http://localhost:8730 " + link["token"])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app)) as client:
            channel = bridge.Bridge(target, client)
            await channel.connect()
            me = channel.accept("qq", "offline", "001234")
            assert me and not channel.accept("qq", "offline", "009999")
            if stage == "upgrade":
                a.continuity.configure(link["id"], True, 0)
            response = await channel.recall(me, "给海报想三个配色")
            text = response[0] if isinstance(response, tuple) else response
            assert isinstance(text, str) and len(text) <= 3000
            for _ in range(2):
                await channel.capture(me, "给海报想三个配色", "1. 湖蓝\n2. 米白\n3. 暗红", "e-1", "conversation")
            assert a.db.query_one("SELECT count(*) FROM raw_events")[0] == 2
            if stage == "upgrade":
                (item,) = a.continuity.items(soul)
                assert a.continuity.items(soul, item["item_id"])["options"][1]["label"] == "米白"


def exercise(version: int, stage: str) -> None:
    """In a fresh interpreter, assert that no installed working copy won import resolution."""
    folder = Path.cwd().resolve()
    if (
        folder.parent != Path(tempfile.gettempdir()).resolve()
        or not folder.name.startswith("anima-compat-")
        or version not in BASES
        or stage not in ("seed", "upgrade", "rollback", "reopen")
    ):
        raise ValueError("A compatibility run needs a dedicated scratch directory")
    source = (folder if stage in ("seed", "rollback") else ROOT) / "src"
    data = folder / "demo"
    if stage == "rollback" and version < CURRENT_SCHEMA:
        (data,) = (data / "recovery").glob("*/before")
    if not data.resolve().is_relative_to(folder):
        raise ValueError("Unexpected data path")
    sys.path.insert(0, str(source))
    import anima
    from anima.core.secrets import MemorySecretStore
    from anima.core.services.astrbot import AstrBotLinks, Grant
    from anima.core.services.manner import Manner, MannerIn
    from anima.core.services.projects import NewTask, TaskPatch

    assert Path(anima.__file__).resolve().is_relative_to(source.resolve())
    with anima.Anima.open(data, secret_store=MemorySecretStore()) as a:
        bridge = AstrBotLinks(a)
        if stage == "seed":
            soul = a.characters.create("潮汐")
            pid = a.create_project_namespace("声音地图", [soul])["id"]
            a.projects.save(a.owner_id, pid, NewTask(title="听雨", next_step="剪片", progress=30))
            a.memories.add(a.owner_id, a.global_namespace_id, TEXT)
            a.knowledge.ingest_bytes("合成样例", TEXT.encode(), filename="demo.txt")
            account = a.people.link(a.owner_id, "qq", "001234")["id"]
            bridge.create(Grant(soul_id=soul, account_ids=[account], adapter_id="offline", mode="both"))
            if version == 43:
                a.manner.save(soul, MannerIn(manner=Manner(signs=[CUE]), revision=0))

        soul = a.db.query_one("SELECT id FROM characters")[0]
        token_id = a.db.query_one("SELECT token_id FROM astrbot_links")[0]
        assert a.db.query_one("SELECT content FROM memories")[0] == TEXT
        assert (data / a.db.query_one("SELECT stored_path FROM files")[0]).read_bytes() == TEXT.encode()
        expected = CURRENT_SCHEMA if stage in ("upgrade", "reopen") else version
        assert a.db.query_one("SELECT max(version) FROM schema_migrations")[0] == expected
        columns = {r["name"] for r in a.db.query("PRAGMA table_info(project_task_versions)")}
        assert ("via" in columns) == (expected >= 44)
        versions = a.db.query("SELECT * FROM project_task_versions ORDER BY revision")
        assert len(versions) == (2 if stage == "reopen" else 1)
        first = versions[0]
        assert (first["title"], first["next_step"], first["progress"]) == ("听雨", "剪片", 30)
        if expected >= 44:
            assert first["via"] == ""
        assert a.db.query_one("PRAGMA integrity_check")[0] == "ok" and not a.db.query("PRAGMA foreign_key_check")
        (link,) = bridge.list_active()
        if stage == "upgrade":
            assert link["can_handoff"] and not link["handoff"] and link["handoff_revision"] == 0
            a.projects.save(
                a.owner_id, first["project_id"], TaskPatch(revision=1, progress=60), first["task_id"], via="Codex"
            )
            if version == 43:
                (sign,) = a.manner.of(soul).signs
                assert sign.match == "direct" and not sign.until_exit
            a.continuity.configure(token_id, True, 0)
            mode = Manner(signs=[{**CUE, "match": "exact", "until_exit": True}])
            a.manner.save(soul, MannerIn(manner=mode, revision=int(version == 43)))
        elif stage == "reopen":
            assert (versions[1]["progress"], versions[1]["via"], versions[1]["next_step"]) == (60, "Codex", "剪片")
            assert link["handoff"] and not a.continuity.items(soul)
            assert a.manner.of(soul).signs[0].until_exit
        else:
            assert "handoff" not in link
            if version == 43:
                assert a.manner.of(soul).signs[0].model_dump() == CUE
    if stage in ("seed", "upgrade"):
        asyncio.run(wire(anima.Anima, folder, stage))


def verify() -> None:
    for version, revision in BASES.items():
        with tempfile.TemporaryDirectory(prefix="anima-compat-") as tmp:
            folder = Path(tmp)
            archive = subprocess.check_output(
                [
                    "git",
                    "archive",
                    "--format=zip",
                    revision,
                    "src/anima",
                    "adapters/astrbot/astrbot_plugin_anima/bridge.py",
                ],
                cwd=ROOT,
            )
            with zipfile.ZipFile(io.BytesIO(archive)) as contents:
                contents.extractall(folder)
            for stage in ("seed", "upgrade", "rollback", "reopen"):
                subprocess.run(
                    [sys.executable, "-I", "-B", __file__, "--child", str(version), stage], check=True, cwd=folder
                )
                print(f"{revision[:7]} schema {version} {stage} ok")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--child"]:
        exercise(int(sys.argv[2]), sys.argv[3])
    else:
        verify()
