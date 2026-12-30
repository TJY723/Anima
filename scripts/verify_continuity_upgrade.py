"""Exercise the 1.3 and 1.4 source trees on synthetic data only. Requires the two Git objects locally."""

from __future__ import annotations

import io
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASES = {34: "647234f3fa0f0146d9e71f72ccf3dd7e67ec22b6", 43: "18fcfd883cfcaa04a81ec8bf658d8e0357c69d2f"}
TEXT = "合成档案：雨后橱窗"
CUE = {"you": "小狗", "ta": "听见了。"}


def exercise(version: int, stage: str) -> None:
    """In a fresh interpreter, assert that no installed working copy won import resolution."""
    folder = Path.cwd().resolve()
    if (folder.parent != Path(tempfile.gettempdir()).resolve() or not folder.name.startswith("anima-compat-")
            or version not in BASES or stage not in ("seed", "upgrade", "rollback", "reopen")):
        raise ValueError("A compatibility run needs a dedicated scratch directory")
    source = (folder if stage in ("seed", "rollback") else ROOT) / "src"
    data = folder / "demo"
    if stage == "rollback" and version == 34:
        data, = (data / "recovery").glob("*/before")
    if not data.resolve().is_relative_to(folder):
        raise ValueError("Unexpected data path")
    sys.path.insert(0, str(source))
    import anima
    from anima.core.secrets import MemorySecretStore
    from anima.core.services.astrbot import AstrBotLinks, Grant
    from anima.core.services.manner import Manner, MannerIn

    assert Path(anima.__file__).resolve().is_relative_to(source.resolve())
    with anima.Anima.open(data, secret_store=MemorySecretStore()) as a:
        bridge = AstrBotLinks(a)
        if stage == "seed":
            soul = a.characters.create("潮汐")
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
        expected = 43 if stage in ("upgrade", "reopen") else version
        assert a.db.query_one("SELECT max(version) FROM schema_migrations")[0] == expected
        assert a.db.query_one("PRAGMA integrity_check")[0] == "ok" and not a.db.query("PRAGMA foreign_key_check")
        link, = bridge.list_active()
        if stage == "upgrade":
            assert link["can_handoff"] and not link["handoff"] and link["handoff_revision"] == 0
            if version == 43:
                sign, = a.manner.of(soul).signs
                assert sign.match == "direct" and not sign.until_exit
            a.continuity.configure(token_id, True, 0)
            mode = Manner(signs=[{**CUE, "match": "exact", "until_exit": True}])
            a.manner.save(soul, MannerIn(manner=mode, revision=int(version == 43)))
        elif stage == "reopen":
            assert link["handoff"] and not a.continuity.items(soul)
            assert a.manner.of(soul).signs[0].until_exit
        else:
            assert "handoff" not in link
            if version == 43:
                assert a.manner.of(soul).signs[0].model_dump() == CUE


def verify() -> None:
    for version, revision in BASES.items():
        with tempfile.TemporaryDirectory(prefix="anima-compat-") as tmp:
            folder = Path(tmp)
            archive = subprocess.check_output(
                ["git", "archive", "--format=zip", revision, "src/anima"], cwd=ROOT)
            with zipfile.ZipFile(io.BytesIO(archive)) as contents:
                contents.extractall(folder)
            for stage in ("seed", "upgrade", "rollback", "reopen"):
                subprocess.run([sys.executable, "-I", "-B", __file__, "--child", str(version), stage],
                               check=True, cwd=folder)
                print(f"{revision[:7]} schema {version} {stage} ok")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--child"]:
        exercise(int(sys.argv[2]), sys.argv[3])
    else:
        verify()
