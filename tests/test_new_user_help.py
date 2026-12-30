"""The first hour with Anima: a model that really answers, the QQ plugin, a character card, news and help."""

import base64
import hashlib
import io
import json
import logging
import platform
import sys
import zipfile

import httpx
import pytest

import anima
from access_helpers import owner_client
from anima import Anima
from anima.core.errors import ModelGatewayError, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services import card_import
from anima.core.services.gateway import PROVIDER_PRESETS, pick_model
from anima.formats.sillytavern import png
from anima.server import support


def library(tmp_path, answer=None):
    return Anima.open(tmp_path / "d", secret_store=MemorySecretStore(),
                      transport=httpx.MockTransport(answer) if answer else None)


def client(a, **kw):
    return owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}, **kw)


# ---------- a model is kept only when it answers

def test_google_is_asked_by_the_plain_model_name(tmp_path):
    preset = next(p for p in PROVIDER_PRESETS if p["id"] == "gemini")
    sent = []

    def answer(req):
        assert str(req.url).startswith("https://generativelanguage.googleapis.com/v1beta/openai/")
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "models/imagen-9"}, {"id": "models/gemini-3.9-flash"}]})
        sent.append(json.loads(req.content))
        # The suggested name may be gone one day. Then one from the list has to do.
        return httpx.Response(404 if sent[-1]["model"] == preset["suggested_model"] else 200,
                              json={"choices": [{"message": {"content": "在"}}]})

    with library(tmp_path, answer) as a:
        made = a.gateway.connect(preset["name"], preset["kind"], preset["base_url"], api_key="k", model=preset["suggested_model"])
    assert made["model"] == "gemini-3.9-flash" and made["models"] == ["imagen-9", "gemini-3.9-flash"]
    assert [s["model"] for s in sent] == [preset["suggested_model"], "gemini-3.9-flash"]
    assert all(s["reasoning_effort"] == "low" for s in sent)


def test_a_working_key_is_tried_before_it_is_kept(tmp_path):
    sent = []

    def answer(req):
        sent.append((req.url.path, req.headers["authorization"], json.loads(req.content) if req.content else None))
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "small-flash"}, {"id": "big"}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "你好"}}]})

    with library(tmp_path, answer) as a:
        made = a.gateway.connect("服务", "openai_compatible", "https://mock.invalid/v1", api_key="k1", model="big")
        assert made["model"] == "big" and made["models"] == ["small-flash", "big"]
        assert a.gateway.get_role("extraction")["model"] == "big"
        assert [p for p, *_ in sent] == ["/v1/models", "/v1/chat/completions"]
        assert sent[1][1] == "Bearer k1" and sent[1][2]["messages"] == [{"role": "user", "content": "你好"}]


def test_a_model_for_finding_things_is_tried_at_its_own_job(tmp_path):
    sent = []

    def answer(req):
        sent.append(req.url.path)
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "BAAI/bge-m3"}]})
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 0.0]}]})

    with library(tmp_path, answer) as a:
        made = a.gateway.connect("服务", "openai_compatible", "https://mock.invalid/v1", api_key="k", model="BAAI/bge-m3")
        assert made["search"] and sent == ["/v1/models", "/v1/embeddings"]
        assert a.gateway.get_role("embedding")["model"] == "BAAI/bge-m3" and a.gateway.get_role("extraction") is None


@pytest.mark.parametrize("status,said", [(401, "密钥不对"), (402, "余额不足"), (429, "429"), (500, "500")])
def test_a_service_that_refuses_leaves_nothing_behind(tmp_path, status, said):
    def answer(req):
        if status != 401 and req.url.path.endswith("/models"):
            return httpx.Response(404)
        return httpx.Response(status, text="secret-key echoed")

    with library(tmp_path, answer) as a:
        with pytest.raises(ModelGatewayError, match=said) as err:
            a.gateway.connect("服务", "openai_compatible", "https://mock.invalid", api_key="secret-key", model="m")
        assert "secret-key" not in str(err.value)
        assert a.gateway.list_providers() == [] and a.gateway.get_role("extraction") is None


def test_a_retired_name_moves_on_to_one_the_key_can_use(tmp_path):
    def answer(req):
        if req.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": x} for x in ("text-embedding-9", "glow-tts", "new-flash", "new-pro")]})
        return httpx.Response(200 if json.loads(req.content)["model"] == "new-flash" else 404, json={})

    with library(tmp_path, answer) as a:
        assert a.gateway.connect("服务", "openai_compatible", "https://mock.invalid", model="old")["model"] == "new-flash"
    assert pick_model(["bge-m3", "whisper-1"], "x") == ""


def test_ollama_says_what_is_missing(tmp_path):
    def closed(req):
        raise httpx.ConnectError("refused")

    with library(tmp_path, closed) as a, pytest.raises(ModelGatewayError, match="安装并打开"):
        a.gateway.connect("本机", "ollama", "http://127.0.0.1:11434", model="qwen2.5:7b")
    with library(tmp_path, lambda r: httpx.Response(200, json={"models": []})) as a, \
            pytest.raises(ModelGatewayError, match="先下载一个"):
        a.gateway.connect("本机", "ollama", "http://127.0.0.1:11434", model="qwen2.5:7b")


@pytest.mark.parametrize("live", [False, True])
def test_options_a_newer_model_refuses_are_left_out(tmp_path, live):
    tried = []

    def answer(req):
        body = json.loads(req.content)
        tried.append(body)
        if "temperature" in body:
            return httpx.Response(400, json={"error": {"message": "Unsupported value: 'temperature'"}})
        if body.get("stream"):
            return httpx.Response(200, headers={"content-type": "text/event-stream"},
                                  text='data: {"choices":[{"delta":{"content":"好的"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
        return httpx.Response(200, json={"choices": [{"message": {"content": "好的"}}]})

    with library(tmp_path, answer) as a:
        p = a.gateway.create_provider("服务", "openai_compatible", "https://mock.invalid")
        a.gateway.set_role("extraction", p["id"], "m")
        said = a.gateway.chat([{"role": "user", "content": "在吗"}], heard=(lambda _: None) if live else None)
        assert said.content == "好的" and len(tried) == 2 and "temperature" not in tried[1]


def test_every_cloud_service_tells_where_to_get_a_key():
    for p in PROVIDER_PRESETS:
        local = "127.0.0.1" in p["base_url"]
        assert p["note"] and p["key_url"].startswith("https://") != local


# ---------- the plugin is where the instructions are

def test_the_qq_plugin_comes_from_the_connection_page(tmp_path):
    with library(tmp_path) as a, client(a) as c:
        info = c.get("/api/astrbot/package").raise_for_status().json()
        got = c.get("/api/astrbot/package/download").raise_for_status()
        assert hashlib.sha256(got.content).hexdigest() == info["sha256"] and info["filename"] in got.headers["content-disposition"]
        assert info["filename"] == f"astrbot_plugin_anima-v{info['version']}.zip"
        with zipfile.ZipFile(io.BytesIO(got.content)) as z:
            assert {"astrbot_plugin_anima/main.py", "astrbot_plugin_anima/views/home/index.html"} <= set(z.namelist()) and len(z.namelist()) == 13
        token = a.agents.issue_token(a.characters.create("样例"))["token"]
        assert c.get("/api/astrbot/package", headers={"Authorization": "Bearer " + token}).status_code in (401, 403)


def test_the_plugin_matches_the_release_package(tmp_path):
    from anima.server import astrbot_package
    from test_astrbot_distribution import build

    released = build(tmp_path)
    assert astrbot_package.artifact() == (released.name, released.read_bytes())


# ---------- character cards

CARD = {"spec": "chara_card_v2", "spec_version": "2.0", "data": {
    "name": "潮汐", "description": "{{char}}守着北方的灯塔，和{{user}}从小认识。", "personality": "沉静", "scenario": "雾季",
    "first_mes": "{{user}}，潮声到了。", "mes_example": "<START>\n{{user}}: 冷吗\n{{char}}: 灯是暖的。",
    "extensions": {"regex_scripts": [{"findRegex": "x"}]},
    "character_book": {"entries": [
        {"keys": ["雾钟"], "comment": "雾钟", "content": "每晚敲七下，{{char}}听得见。", "enabled": True},
        {"keys": ["旧"], "content": "停用的条目", "enabled": False}]}}}


def as_png(card):
    return png.embed_card(png.solid_png(8, 12), json.dumps(card, ensure_ascii=False), None)


def test_a_card_becomes_a_companion_who_knows_who_they_are(tmp_path):
    with library(tmp_path) as a, client(a) as c:
        upload = c.post("/api/uploads?filename=card.png", content=as_png(CARD)).json()["upload_id"]
        seen = c.post("/api/characters/card/preview", json={"upload_id": upload}).raise_for_status().json()
        assert (seen["name"], seen["lore"], seen["picture"], seen["scripts"]) == ("潮汐", 1, True, True)
        assert seen["about"].startswith("潮汐守着") and seen["greeting"] == "你，潮声到了。"
        assert a.characters.list() == []
        made = c.post("/api/characters/card", json={"upload_id": upload}).raise_for_status().json()
        assert made["lore"] == 1
        sent = a.what_is_sent(made["id"], "雾钟是什么")["text"]
        assert "潮汐守着北方的灯塔，和对方从小认识。" in sent and "雾钟：每晚敲七下，潮汐听得见。" in sent
        assert "停用的条目" not in sent and "{{" not in sent and "findRegex" not in sent
        assert c.post("/api/characters/card", json={"upload_id": upload}).status_code == 404


def test_a_chat_record_is_no_card_and_no_error(tmp_path):
    with library(tmp_path) as a, client(a) as c:
        upload = c.post("/api/uploads?filename=chat.json", content=b'[{"role": "user"}]').json()["upload_id"]
        assert c.post("/api/characters/card/preview", json={"upload_id": upload}).status_code == 422
        r = c.post("/api/characters/card/preview", json={"upload_id": upload, "unsure": True})
        assert r.status_code == 200 and r.json() is None


def test_a_card_can_leave_its_world_behind_and_take_another_name(tmp_path):
    with library(tmp_path) as a:
        made = card_import.bring_in(a, json.dumps(CARD).encode(), name="阿潮", lore=False)
        assert made == {"id": made["id"], "name": "阿潮", "lore": 0} and a.stats()["memories"] == 0


@pytest.mark.parametrize("data", [
    b"", b"not a card", b"[]", b'{"name": 3}', b'{"name": "x", "version": "1.0.0"}', png.solid_png(4, 4),
    b"\x89PNG\r\n\x1a\n\x00\x00\xff\xff", b'{"spec": "chara_card_v2", "data": []}',
    png.write_chunks([(b"tEXt", b"chara\x00" + base64.b64encode(b"{")), (b"IEND", b"")]),
])
def test_other_files_are_turned_away_kindly(data):
    with pytest.raises(PolicyViolation, match="角色卡"):
        card_import.preview(data)


def test_who_a_companion_is_stays_in_private_chats(tmp_path):
    with library(tmp_path) as a:
        soul = a.characters.create("阿禾", persona={"description": "你的青梅竹马\n门锁密码是一二三", "background": "住在河边"})
        text = a.what_is_sent(soul, "你是谁")["text"]
        assert "你的青梅竹马" in text and "住在河边" in text and "密码" not in text
        for audience in ("group", "public"):
            assert "青梅竹马" not in a.what_is_sent(soul, "你是谁", audience=audience)["text"]


# ---------- newer versions and a report

def test_versions_are_compared_as_versions():
    ordered = ["0.9.9", "1.0.0-rc.1", "v1.0.0-rc.2", "1.0.0", "1.3.0", "1.10.0", "2.0.0"]
    assert sorted(ordered, key=support.order) == ordered
    assert support.order("nightly") is None and support.order("1.0.0rc2") == support.order("v1.0.0-rc.2")


def test_news_is_fetched_only_when_asked_and_says_nothing_about_the_owner(tmp_path):
    asked = []

    def github(req):
        asked.append(req)
        return httpx.Response(200, json=[
            {"tag_name": "v99.1.0", "draft": True}, {"tag_name": "v98.0.0", "prerelease": True},
            {"tag_name": "v1.0.0"}, {"tag_name": "x/../../evil"}])

    with library(tmp_path) as a, client(a, update_transport=httpx.MockTransport(github)) as c:
        first = c.get("/api/updates").json()
        assert first["current"] == anima.__version__ and not (first["newer"] or first["watch"] or asked)
        assert c.patch("/api/updates", json={"watch": True}).json()["watch"] and not asked
        news = c.post("/api/updates/check").json()
        assert news["newer"] and news["latest"] == "98.0.0" and news["watch"]
        assert news["url"] == "https://github.com/TJY723/Anima/releases/tag/v98.0.0"
        assert len(asked) == 1 and asked[0].headers["user-agent"] == "Anima" and "cookie" not in asked[0].headers
        assert "authorization" not in asked[0].headers


def test_no_network_is_an_ordinary_answer(tmp_path):
    def gone(req):
        raise httpx.ConnectError("no route")

    with library(tmp_path) as a, client(a, update_transport=httpx.MockTransport(gone)) as c:
        r = c.post("/api/updates/check")
        assert r.status_code == 502 and "GitHub" in r.json()["message"]


@pytest.mark.skipif(sys.platform != "win32", reason="only Windows is asked this way")
def test_the_windows_version_is_known_without_asking_a_service(tmp_path, monkeypatch):
    """Python's own way of asking can take the whole program down on a busy computer."""
    _wmi = pytest.importorskip("_wmi")  # New in Python 3.12. Before that nothing was asked.

    asked = []
    monkeypatch.setattr(_wmi, "exec_query", lambda q: asked.append(q) or "")
    monkeypatch.setattr(platform, "_uname_cache", None)
    now = sys.getwindowsversion()
    build = str(max(now[:3], now.platform_version)[2])
    with library(tmp_path) as a, client(a) as c:
        text = c.get("/api/support/report").json()["text"]
    assert build in text and platform.version().endswith(build) and platform.machine() and not asked


def test_the_report_has_facts_but_nothing_personal(tmp_path):
    with library(tmp_path, lambda r: httpx.Response(401)) as a, client(a) as c:
        soul = a.characters.create("沈秘密")
        a.memories.add(a.owner_id, a.characters.get(soul)["character_namespace_id"], "喜欢在河边散步")
        p = a.gateway.create_provider("我的私人接口", "openai_compatible", "https://private.invalid/v1", api_key="k-1234567")
        a.gateway.set_role("extraction", p["id"], "m1")
        with pytest.raises(ModelGatewayError):
            a.gateway.chat([{"role": "user", "content": "你好"}])
        try:
            json.loads("河边的秘密")
        except ValueError:
            logging.getLogger("anima.test").exception("河边的秘密")
        text = c.get("/api/support/report").json()["text"]
        assert anima.__version__ in text and "伙伴 1 位，记忆 1 条" in text and "请更新密钥" in text
        assert "其他服务 / m1" in text
        for private in ("沈秘密", "河边", "private.invalid", "我的私人接口", "k-1234", str(tmp_path)):
            assert private not in text
