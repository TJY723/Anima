"""Exercise upgrade checks without requiring a Git history in source distributions."""

import runpy
from pathlib import Path

import httpx
import pytest

from anima import Anima
from anima.core.secrets import MemorySecretStore


@pytest.fixture
def check():
    return runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "verify_anima20_upgrade.py"))


def test_upgrade_child_refuses_arbitrary_paths_and_unknown_stages(check, tmp_path):
    with pytest.raises(ValueError):
        check["exercise"](tmp_path, "seed", {})
    with pytest.raises(ValueError):
        check["exercise"](tmp_path, "reload-other-library", {})
    assert not list(tmp_path.iterdir())


def test_cold_copy_comparison_detects_an_attachment_change(check, tmp_path):
    folder = tmp_path / "sample"
    folder.mkdir()
    sample = folder / "example.txt"
    sample.write_bytes(b"example")
    before = check["fingerprint"](folder)
    sample.write_bytes(b"changed")
    assert check["fingerprint"](folder) != before


def test_product_archive_preserves_content_but_revokes_the_actual_plugin_credential(check, tmp_path):
    backup = tmp_path / "transfer.zip"
    restored = tmp_path / "restored"
    with Anima.open(tmp_path / "original", secret_store=MemorySecretStore(),
                    transport=httpx.MockTransport(check["offline"])) as app:
        state = check["seed"](app)
        check["inspect_sample"](app, state, restored=False)
        app.continuity.configure(state["token_id"], True, 0)
        assert app.continuity.grants.active(state["soul"])
        app.archive.export_full_backup(backup)
        app.archive.restore_full_backup(backup, restored)
    with Anima.open(restored, secret_store=MemorySecretStore(),
                    transport=httpx.MockTransport(check["offline"])) as app:
        check["inspect_sample"](app, state, restored=True)
        assert not app.continuity.grants.active(state["soul"])
        assert app.agents.verify_token(state["plugin"], astrbot=True) is None
        with pytest.raises(AssertionError):
            check["inspect_sample"](app, state, restored=False)
