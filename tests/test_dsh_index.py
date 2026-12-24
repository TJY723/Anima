"""Check release metadata without running Git, npm or a web service."""

import base64
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
source = importlib.util.spec_from_file_location("dsh_index", ROOT / "scripts/release/dsh_index.py")
module = importlib.util.module_from_spec(source)
source.loader.exec_module(module)


def test_release_index_pins_the_actual_subpackage_without_guessing_an_npm_publication():
    index = module.document("a" * 40, 1800000000)
    assert index["format"] == 1
    (plugin,) = index["plugins"]
    adapter = ROOT / "adapters" / "dsh"
    manifest = json.loads((adapter / "package.json").read_text("utf8"))
    assert plugin["name"] == manifest["name"]
    assert plugin["title"]["zh"] == "Anima 记忆" and plugin["title"]["en"] == "Anima Memory"
    assert base64.b64decode(plugin["icon"].split(",")[1]) == (adapter / "icon.png").read_bytes()
    assert plugin["metadata"]["category"] in index["metadata"]["categories"]
    (version,) = plugin["versions"]
    assert version["engines"]["dsh"] == manifest["engines"]["dsh"]
    assert version["version"] == manifest["version"] and version["publishTimestamp"] == 1800000000
    assert version["source"] == dict(
        type="git", url=manifest["homepage"] + ".git", commit="a" * 40, path="adapters/dsh"
    )
    assert "127.0.0.1" not in json.dumps(index)


@pytest.mark.parametrize("rev,ts", [("main", 10), ("a" * 40, -1), ("a" * 40, 1849000000000)])
def test_index_rejects_unpinned_or_malformed_versions(rev, ts):
    with pytest.raises(ValueError):
        module.document(rev, ts)
