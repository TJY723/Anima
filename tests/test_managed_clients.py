"""Safe renewal of 0.1.1 registrations and token rotation for desktop clients."""

import json
import tomllib

import pytest

from anima import Anima
from anima.core.errors import PolicyViolation
from anima.core.services.vessels import VesselService


@pytest.fixture()
def setup(tmp_path):
    home = tmp_path / "user"
    (home / ".codex").mkdir(parents=True)
    with Anima.open(tmp_path / "data") as a:
        a.vessels = VesselService(a.db, a.agents, a.digests, a.permissions, a.owner_id, a.global_namespace_id,
                                  home_dir=home, scan_drives=False)
        yield a, home


def status(a, name):
    return next(v for v in a.vessels.detect() if v["id"] == name)


def test_codex_reauthorize_legacy_rotate_and_disconnect(setup):
    a, home = setup
    cfg = home / ".codex" / "config.toml"
    original = b'# retained\r\n[projects.example]\r\ntrust_level="trusted"\r\n'
    cfg.write_bytes(original + b'\n\n# Anima managed MCP - begin\n[mcp_servers.anima]\n'
                    b'url = "http://127.0.0.1:8730/mcp?agent=codex&platform=codex"\n# Anima managed MCP - end\n')
    ag = a.agents.create("Codex", slug="codex", share_global=True)
    manual = a.agents.issue_token(ag["id"])["token"]
    assert status(a, "codex")["connection"] == "legacy"
    assert not status(a, "codex")["infused"]

    def token():
        config = tomllib.loads(cfg.read_text(encoding="utf8"))["mcp_servers"]["anima"]
        return config["http_headers"]["Authorization"].split(" ")[1]

    receipt = a.vessels.infuse("codex", share_global=False)
    old = token()
    assert not a.agents.get(ag["id"])["share_global"]
    assert old not in json.dumps(receipt) and old not in json.dumps(a.vessels.detect())
    assert status(a, "codex")["connection"] == "ready"
    assert a.agents.verify_token(old)["principal_id"] == ag["id"]
    a.vessels.infuse("codex", share_global=True)
    renewed = token()
    assert renewed != old and not a.agents.verify_token(old)
    assert a.agents.verify_token(renewed)
    a.vessels.uninfuse("codex")
    assert not a.agents.verify_token(renewed)
    assert a.agents.verify_token(manual)
    assert cfg.read_bytes() == original


def test_json_renewal_revoked_and_custom_entries(setup):
    a, home = setup
    cfg = home / ".claude.json"
    cfg.write_text('{"theme": "dark", "mcpServers": {"anima": {"type": "http",'
                   '"url": "http://localhost:9876/mcp?agent=claude-code&platform=claude-code"}}}', encoding="utf8")
    assert status(a, "claude-code")["connection"] == "legacy"
    res = a.vessels.infuse("claude-code")
    data = json.loads(cfg.read_text(encoding="utf8"))
    token = data["mcpServers"]["anima"]["headers"]["Authorization"].split(" ")[1]
    assert token not in json.dumps(res)
    assert data["theme"] == "dark"
    a.agents.revoke_token(a.agents.verify_token(token)["id"])
    assert status(a, "claude-code")["connection"] == "revoked"
    a.vessels.infuse("claude-code")
    assert status(a, "claude-code")["infused"]
    custom = '{"mcpServers":{"anima":{"url":"https://service.invalid/mcp","headers":{"Other":"v"}}}}'
    cfg.write_text(custom, encoding="utf8")
    for op in (a.vessels.infuse, a.vessels.uninfuse):
        with pytest.raises(PolicyViolation):
            op("claude-code")
    assert cfg.read_text(encoding="utf8") == custom
    assert status(a, "claude-code")["connection"] == "custom"


def test_never_send_generated_tokens_to_other_servers(setup):
    a, _ = setup
    for target in ("https://example.org", "http://127.0.0.1:8080/forward", "https://a@localhost"):
        with pytest.raises(PolicyViolation):
            a.vessels.infuse("codex", server_url=target)
    assert not a.agents.list()


def test_missing_config_still_allows_revocation(setup):
    a, home = setup
    a.vessels.infuse("codex")
    cfg = home / ".codex" / "config.toml"
    credential = tomllib.loads(cfg.read_text())["mcp_servers"]["anima"]["http_headers"]["Authorization"].split()[1]
    cfg.rename(cfg.with_suffix(".renamed"))
    a.vessels.uninfuse("codex")
    assert not a.agents.verify_token(credential)
