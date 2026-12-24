"""How a companion looks, and a chat that goes on."""

import base64
import json
import threading
import zipfile
from pathlib import Path

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import NotFound, PolicyViolation
from anima.core.services import vault as vault_store

PIXEL = ("data:image/png;base64,"
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")

PLAIN = {"tone": None, "scene": None, "avatar": None, "portrait": None}
IMAGE = base64.b64decode(PIXEL.split(",")[1])


@pytest.fixture
def core(tmp_path):
    with Anima.open(tmp_path / "a") as a:
        yield a


def test_a_new_companion_keeps_the_look_of_its_name(core):
    cid = core.characters.create("潮汐")
    assert core.souls.get_soul(cid)["appearance"] == PLAIN


def test_look_changes_one_part_at_a_time(core):
    cid = core.characters.create("潮汐")
    set_ = core.souls.update_soul_settings
    set_(cid, appearance={"tone": "clay", "scene": "mist"})
    set_(cid, appearance={"avatar": PIXEL})
    assert core.souls.get_soul(cid)["appearance"] == {**PLAIN, "tone": "clay", "scene": "mist", "avatar": PIXEL}
    set_(cid, appearance={"tone": None})
    look = set_(cid, appearance={"avatar": None})["appearance"]
    assert look == {**PLAIN, "scene": "mist"}


def test_assistants_can_be_dressed_too_and_the_mood_date_stays(core):
    aid = core.agents.create("记账", platform="manual")["id"]
    before = core.souls.get_soul(aid)["affect"]["updated_at"]
    after = core.souls.update_soul_settings(aid, appearance={"scene": "dune"})
    assert after["appearance"]["scene"] == "dune" and after["affect"]["updated_at"] == before


@pytest.mark.parametrize("picture", [
    "https://example.com/a.png",
    "data:image/svg+xml;base64," + base64.b64encode(b"<svg onload=alert(1)/>").decode(),
    "data:image/png;base64," + base64.b64encode(b"<html>").decode(),
    "data:image/png;base64,***",
    PIXEL + "A" * 130_000,
])
def test_only_small_raster_pictures_are_kept(core, picture):
    cid = core.characters.create("潮汐")
    with pytest.raises(PolicyViolation):
        core.souls.update_soul_settings(cid, appearance={"avatar": picture})
    assert core.souls.get_soul(cid)["appearance"]["avatar"] is None


def test_the_picture_stays_out_of_recall_and_shared_packages(core):
    cid = core.characters.create("潮汐")
    core.souls.update_soul_settings(cid, appearance={"avatar": PIXEL, "tone": "rose"})
    seen = json.dumps(core.recall.recall(cid, "你好", audience="dm"), ensure_ascii=False, default=str)
    assert "appearance" not in seen and PIXEL not in seen
    assert PIXEL not in json.dumps(core.archive.share_preview(cid), ensure_ascii=False, default=str)


def test_look_over_http(tmp_path):
    options = {"base_url": "http://127.0.0.1:8730", "headers": {"X-Anima-Client": "webui"}}
    with Anima.open(tmp_path / "a") as a, owner_client(a, **options) as c:
        sid = c.post("/api/characters", json={"name": "潮汐"}).json()["id"]
        url = f"/api/souls/{sid}"
        assert c.patch(url, json={"appearance": {"tone": "fern"}}).json()["appearance"]["tone"] == "fern"
        # A client that knows nothing about looks leaves them alone.
        assert c.patch(url, json={"default_mode": "deep"}).json()["appearance"]["tone"] == "fern"
        assert c.get("/api/souls").json()[0]["appearance"]["tone"] == "fern"
        assert c.patch(url, json={"appearance": {"tone": "neon"}}).status_code == 422
        assert c.patch(url, json={"appearance": {"css": "x"}}).status_code == 422


def vault(core):
    return {p.name for p in (core.data_dir / "files").rglob("*") if p.is_file()}


def test_a_portrait_replaces_the_last_one_for_good(core):
    cid, other = core.characters.create("潮汐"), core.characters.create("薄雾")
    look = core.portraits.hang(cid, IMAGE)["appearance"]
    assert look["portrait"] and look["avatar"] is None
    assert core.portraits.read(cid) == (IMAGE, "image/png")
    core.portraits.hang(other, IMAGE)
    core.portraits.hang(cid, IMAGE + b"2")
    assert len(vault(core)) == 2
    core.portraits.take_down(other)
    assert len(vault(core)) == 1 and core.portraits.read(cid)[0] == IMAGE + b"2"
    assert core.portraits.take_down(cid)["appearance"] == PLAIN
    assert not vault(core) and not core.db.query("SELECT id FROM files")
    with pytest.raises(NotFound):
        core.portraits.read(cid)


def test_a_picture_kept_again_while_the_old_one_goes_is_not_lost(core, monkeypatch):
    old = vault_store.keep(core.db, core.data_dir, IMAGE, "image/png")
    fresh, helper, unlink = [], [], Path.unlink

    def slowly(path, *args, **kw):
        # Somebody hangs the same picture at the worst moment. They have to wait until it is really gone.
        t = threading.Thread(target=lambda: fresh.append(vault_store.keep(core.db, core.data_dir, IMAGE, "image/png")))
        helper.append(t)
        t.start()
        t.join(.3)
        assert t.is_alive()
        unlink(path, *args, **kw)

    monkeypatch.setattr(Path, "unlink", slowly)
    vault_store.forget(core.db, core.data_dir, old)
    helper[0].join(5)
    assert fresh and fresh[0] != old
    assert vault_store.read(core.db, core.data_dir, fresh[0]) == (IMAGE, "image/png")


def test_a_portrait_never_removes_a_document_with_the_same_bytes(core):
    cid = core.characters.create("潮汐")
    core.portraits.hang(cid, IMAGE)
    core.knowledge.ingest_bytes("地图", b"an old map", filename="map.txt")
    with core.db.tx() as c:
        c.execute("UPDATE document_versions SET file_id=(SELECT portrait_file_id FROM soul_profiles WHERE portrait_file_id IS NOT NULL)")
    core.portraits.take_down(cid)
    assert core.db.query_one("SELECT 1 FROM files WHERE mime='image/png'")


@pytest.mark.parametrize("data", [b"", b"<svg onload=alert(1)/>", b"GIF89a", IMAGE + b"0" * 4_000_000])
def test_only_plain_pictures_hang(core, data):
    cid = core.characters.create("潮汐")
    with pytest.raises(PolicyViolation):
        core.portraits.hang(cid, data)
    assert not vault(core)


def test_a_portrait_is_in_the_backup_but_not_in_recall_or_shared_packages(core, tmp_path):
    cid = core.characters.create("潮汐")
    fid = core.portraits.hang(cid, IMAGE)["appearance"]["portrait"]
    seen = json.dumps([core.recall.recall(cid, "你好", audience="dm"), core.archive.share_preview(cid)],
                      ensure_ascii=False, default=str)
    assert fid not in seen
    core.archive.export_full_backup(tmp_path / "all.zip")
    with zipfile.ZipFile(tmp_path / "all.zip") as z:
        assert IMAGE in [z.read(n) for n in z.namelist() if n.startswith("files/")]


def test_a_portrait_over_http(tmp_path):
    options = {"base_url": "http://127.0.0.1:8730", "headers": {"X-Anima-Client": "webui"}}
    with Anima.open(tmp_path / "a") as a, owner_client(a, **options) as c:
        sid = c.post("/api/characters", json={"name": "潮汐"}).json()["id"]
        url = f"/api/souls/{sid}/portrait"
        assert c.get(url).status_code == 404
        up = c.post("/api/uploads", params={"filename": "me.png"}, content=IMAGE).json()["upload_id"]
        assert c.put(url, json={"upload_id": up}).json()["appearance"]["portrait"]
        assert c.put(url, json={"upload_id": up}).status_code == 404
        got = c.get(url)
        assert got.content == IMAGE and got.headers["content-type"] == "image/png"
        assert got.headers["x-content-type-options"] == "nosniff" and got.headers["cache-control"] == "no-store"
        assert c.get(url, headers={"Authorization": "Bearer nobody"}).status_code == 401
        assert c.delete(url).json()["appearance"]["portrait"] is None


def chat_core(path, seen):
    def answer(request):
        seen.append(json.loads(request.content)["messages"])
        return httpx.Response(200, json={"choices": [{"message": {"content": f"第{len(seen)}句"}}],
                                         "usage": {"prompt_tokens": 1, "completion_tokens": 1}})

    a = Anima.open(path, transport=httpx.MockTransport(answer))
    p = a.gateway.create_provider(name="Mock", kind="openai_compatible", base_url="https://mock.invalid/v1", api_key="k")
    a.gateway.set_role("chat", p["id"], "m")
    return a


def test_a_chat_goes_on_and_is_kept(tmp_path):
    seen = []
    options = {"base_url": "http://127.0.0.1:8730", "headers": {"X-Anima-Client": "webui"}}
    with chat_core(tmp_path / "a", seen) as a, owner_client(a, **options) as c:
        sid = c.post("/api/characters", json={"name": "潮汐"}).json()["id"]
        url = f"/api/souls/{sid}"
        assert c.get(url + "/conversation").json() == {"session_id": None, "lines": [], "more": False}
        body = {"message": "今天去爬山了", "use_llm": True, "commit_turn": True}
        assert c.post(url + "/simulate", json=body).json()["reply"] == "第1句"
        assert [m["role"] for m in seen[0]] == ["system", "user"]

        past = [{"role": "assistant", "content": "你好呀"}, {"role": "user", "content": "今天去爬山了"},
                {"role": "assistant", "content": "第1句"}]
        c.post(url + "/simulate", json={**body, "message": "腿好酸", "history": past})
        assert seen[1][1:] == [*past[1:], {"role": "user", "content": "腿好酸"}]

        kept = c.get(url + "/conversation").json()
        assert [(x["role"], x["content"]) for x in kept["lines"]] == [
            ("user", "今天去爬山了"), ("assistant", "第1句"), ("user", "腿好酸"), ("assistant", "第2句")]
        page = c.get(url + "/conversation", params={"limit": 2}).json()
        assert page["more"] and page["lines"][0]["content"] == "腿好酸"
        older = c.get(url + "/conversation", params={"limit": 2, "before": 2}).json()
        assert not older["more"] and older["lines"][0]["content"] == "今天去爬山了"
        assert c.get(url + "/conversation", params={"audience": "group"}).json()["lines"] == []


def test_a_long_past_is_cut_from_the_start(tmp_path):
    seen = []
    with chat_core(tmp_path / "a", seen) as a:
        cid = a.characters.create("潮汐")
        past = [{"role": r, "content": f"{i}" + "长" * 3000} for i, r in enumerate(["user", "assistant"] * 4)]
        a.simulate_soul_turn(cid, "继续", history=past)
        sent = seen[0][1:-1]
        assert sum(len(m["content"]) for m in sent) <= 12_000
        assert sent[0]["role"] == "user" and sent[-1]["content"].startswith("7")


def test_the_past_is_not_saved_again(tmp_path):
    seen = []
    with chat_core(tmp_path / "a", seen) as a:
        cid = a.characters.create("潮汐")
        a.simulate_soul_turn(cid, "继续", commit_turn=True, history=[{"role": "user", "content": "没有保存的话"}])
        assert a.db.query_one("SELECT COUNT(*) AS n FROM raw_events WHERE content='没有保存的话'")["n"] == 0
