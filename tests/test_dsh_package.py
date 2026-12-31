"""Offline release and the owner UI must deliver the same installable DSH artifact."""

import hashlib
import io
import json
import tarfile
from pathlib import Path

from access_helpers import owner_client
from anima import Anima, __version__
from anima.core.secrets import MemorySecretStore

ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / "adapters/dsh"
FILES = {
    "LICENSE",
    "README.md",
    "package.json",
    "cordis.patch.yml",
    "index.js",
    "client.js",
    "bridge.js",
    "nearby.js",
    "phone.js",
    "icon.png",
    "locale/en.json",
    "locale/zh.json",
}


def test_owner_gets_a_deterministic_offline_plugin_and_no_private_files(tmp_path):
    with (
        Anima.open(tmp_path, secret_store=MemorySecretStore()) as a,
        owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c,
    ):
        sid = a.characters.create("Sample")
        credential = a.agents.issue_token(sid)["token"]
        path = "/api/dsh/package"
        assert c.get(path, headers={"Authorization": "Bearer " + credential}).status_code in (401, 403)
        response = c.get(path)
        assert response.status_code == 200
        meta = response.json()
        assert meta["filename"] == f"dsh-anima-memory-{__version__}.tgz"
        assert not meta["local_path"] and not meta["url"]
        artifact = c.get(path + "/download").raise_for_status()
        assert c.get(path + "/download").content == artifact.content
        assert meta["filename"] in artifact.headers["Content-Disposition"]
        assert hashlib.sha256(artifact.content).hexdigest() == meta["sha256"]
        with tarfile.open(mode="r:gz", fileobj=io.BytesIO(artifact.content)) as package:
            assert {m.name for m in package} == {"package/" + f for f in FILES}
            assert len(package.getmembers()) == len(FILES)
            for member in package:
                assert member.isfile() and not member.uname and not member.gname and not member.mtime
                expected = (ADAPTER / member.name[8:]).read_bytes()
                if not member.name.endswith(".png"):
                    expected = expected.replace(b"\r\n", b"\n")
                assert package.extractfile(member).read() == expected
            manifest = json.load(package.extractfile("package/package.json"))
            assert manifest["version"] == __version__
            assert "scripts" not in manifest and not manifest.get("dependencies")
            assert manifest["dsh"]["bundle"]["patch"] == "./cordis.patch.yml"
            assert manifest["dsh"]["client"]["platform"] == "web"


def test_dsh_reads_the_same_icon_and_display_metadata_in_both_channels():
    from anima.server.dsh_package import build

    with tarfile.open(mode="r:gz", fileobj=io.BytesIO(build(ADAPTER))) as archive:
        manifest = json.load(archive.extractfile("package/package.json"))
        assert manifest["icon"] == "./icon.png"
        icon = archive.extractfile("package/icon.png").read()
        assert icon == (ROOT / "adapters/astrbot/astrbot_plugin_anima/logo.png").read_bytes()
        assert icon.startswith(b"\x89PNG\r\n") and len(icon) <= 256 * 1024
        assert manifest["exports"]["./locale/*.json"] == "./locale/*.json"
        for language, name in [("zh", "Anima 记忆"), ("en", "Anima Memory")]:
            meta = json.load(archive.extractfile(f"package/locale/{language}.json"))["meta"]
            assert meta["title"] == name
            assert 15 < len(meta["description"]) <= 150
