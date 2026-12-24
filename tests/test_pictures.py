"""Pictures in the chat: looked at once and by the approved model, drawn only when allowed, gone with their words."""

import base64
import json
from datetime import timedelta

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, ModelGatewayError, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.gateway import _picture_url
from anima.core.services.pictures import DrawIn, DrawingSave, asks

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40
DRAWN = b"\xff\xd8\xff" + b"\x01" * 40
SEES = "一只橘猫趴在窗台上，外面在下雨。"


@pytest.fixture()
def s(tmp_path):
    calls, says = [], {"reply": "它看起来很舒服。", "idea": "旧书馆的窗边，雨滴挂在玻璃上，一只手翻着书页。", "picture": None}

    def request(req):
        calls.append(req)
        if req.url.path.endswith("/images/generations"):
            return says["picture"] or httpx.Response(200, json={"images": [{"url": "https://pictures.example.com/a.jpg"}]})
        if req.url.host == "pictures.example.com":
            return httpx.Response(200, content=DRAWN)
        body = json.loads(req.content)
        words = (SEES if isinstance(body["messages"][0]["content"], list) else
                 says["idea"] if "要画一张图给对方看" in body["messages"][0]["content"] else says["reply"])
        return httpx.Response(200, json={"choices": [{"message": {"content": words}}]})

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"})
        a.provider = a.gateway.create_provider("服务", "openai_compatible", "https://api.siliconflow.cn/v1", api_key="sk-test")["id"]
        a.gateway.set_role("chat", a.provider, "words")
        a.calls, a.says = calls, says
        yield a


def files(a):
    return [p for p in (a.data_dir / "files").rglob("*") if p.is_file()] if (a.data_dir / "files").exists() else []


def show(a, message="你看", commit=True, **more):
    a.gateway.set_role("vision", a.provider, "eyes") if not a.gateway.get_role("vision") else None
    pid = a.pictures.put(a.soul, PNG)["id"]
    return pid, a.simulate_soul_turn(a.soul, message, commit_turn=commit, pictures=[pid],
                                     eyes=a.pictures.settings(a.soul)["eyes"]["key"], **more)


def allow(a, **more):
    a.gateway.set_role("drawing", a.provider, "Kwai-Kolors/Kolors")
    now = a.pictures.settings(a.soul)
    return a.pictures.save(a.soul, DrawingSave(**{"enabled": True, "target": now["hand"]["key"], "revision": now["revision"], **more}))


def test_a_picture_is_put_into_words_and_kept_with_the_line(s):
    pid, turn = show(s)
    look, talk = (json.loads(c.content) for c in s.calls)
    assert look["model"] == "eyes" and look["messages"][0]["content"][0]["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(PNG).decode()
    assert talk["model"] == "words" and talk["messages"][-1]["content"] == f"你看\n［图片：{SEES}］" == turn["said"]
    lines = s.talk.page(s.soul, "dm")["lines"]
    assert lines[0]["pictures"] == [{"id": pid, "alt": SEES}] and lines[1]["pictures"] == []
    assert s.pictures.read(s.soul, pid) == (PNG, "image/png")
    log = [e for e in s.gateway.list_egress() if e["purpose"] == "picture_look"]
    assert len(log) == 1 and log[0]["item_refs"] == [pid] and "橘猫" not in json.dumps(log, ensure_ascii=False)
    # Sending the same words again does not look a second time.
    s.simulate_soul_turn(s.soul, turn["said"], commit_turn=True, turn=turn["turn"], again=True)
    assert len(s.calls) == 3


def test_nothing_is_looked_at_without_the_approved_model(s):
    pid = s.pictures.put(s.soul, PNG)["id"]
    with pytest.raises(PolicyViolation):
        s.simulate_soul_turn(s.soul, "你看", pictures=[pid])
    s.gateway.set_role("vision", s.provider, "eyes")
    with pytest.raises(Conflict):
        s.simulate_soul_turn(s.soul, "你看", pictures=[pid], eyes="old")
    assert s.simulate_soul_turn(s.soul, "你看", pictures=[pid], use_llm=False)["said"] == "你看\n［图片］"
    other = s.characters.create("薄雾", persona={"personality": "俏皮"})
    with pytest.raises(NotFound):
        s.pictures.read(other, pid)
    assert not s.calls


def test_a_picture_goes_with_its_words(s):
    pid, turn = show(s)
    assert len(files(s)) == 1
    with pytest.raises(PolicyViolation):
        s.pictures.remove(s.soul, pid)
    s.talk.withdraw(s.soul, [turn["saved"]["mine"]])
    assert not files(s) and not s.db.query("SELECT 1 FROM pictures") and not s.db.query("SELECT 1 FROM files")
    # Words that are not kept leave no picture either.
    show(s, commit=False)
    assert not files(s)
    # One that was never sent goes after a day, and a portrait with the same content stays.
    s.pictures.put(s.soul, PNG)
    s.portraits.hang(s.soul, PNG)
    s.pictures.sweep()
    assert s.db.query("SELECT 1 FROM pictures")
    s.pictures.sweep(timedelta(0))
    assert not s.db.query("SELECT 1 FROM pictures") and s.portraits.read(s.soul) == (PNG, "image/png")


def test_drawing_waits_for_permission_and_follows_the_limit(s):
    talk = s.simulate_soul_turn(s.soul, "给我画一张窗边的雨", commit_turn=True)
    assert talk["draw"] is False
    body = DrawIn(event_id=talk["saved"]["answer"], said="给我画一张窗边的雨", reply=talk["reply"])
    with pytest.raises(PolicyViolation):
        s.pictures.draw(s.soul, body)
    page = allow(s, looks="银色短发，灰蓝色长外套", style="film", daily=1)
    assert page["ready"] and page["left"] == 1
    talk = s.simulate_soul_turn(s.soul, "给我画一张窗边的雨", commit_turn=True)
    assert talk["draw"] and "你能画图" in json.loads(s.calls[-1].content)["messages"][0]["content"]
    body = DrawIn(event_id=talk["saved"]["answer"], said=talk["said"], reply=talk["reply"])
    drawn = s.pictures.draw(s.soul, body)
    idea, order, fetched = s.calls[-3:]
    assert "银色短发" in json.loads(idea.content)["messages"][0]["content"]
    assert json.loads(order.content) == {"model": "Kwai-Kolors/Kolors", "prompt": s.says["idea"] + " 画风：胶片摄影，自然光，细微颗粒。", "image_size": "1024x1024"}
    assert "authorization" in order.headers and "authorization" not in fetched.headers
    assert s.talk.page(s.soul, "dm")["lines"][-1]["pictures"] == [{"id": drawn["id"], "alt": s.says["idea"]}]
    assert s.pictures.read(s.soul, drawn["id"]) == (DRAWN, "image/jpeg")
    with pytest.raises(PolicyViolation, match="画满了"):
        s.pictures.draw(s.soul, body)
    assert s.simulate_soul_turn(s.soul, "再画一张")["draw"] is False
    s.pictures.remove(s.soul, drawn["id"])
    assert not files(s) and s.pictures.settings(s.soul)["left"] == 0


def test_a_changed_service_and_a_refusal_draw_nothing(s):
    allow(s)
    s.says["idea"] = "不画"
    with pytest.raises(PolicyViolation):
        s.pictures.draw(s.soul, DrawIn(reply="好"))
    assert not [c for c in s.calls if c.url.path.endswith("generations")]
    s.says["idea"] = "海边的旧书馆，灯还亮着。"
    loose = s.pictures.draw(s.soul, DrawIn(reply="好"))
    assert loose["id"] is None and loose["data"].startswith("data:image/jpeg;base64,") and not files(s)
    for bad in ("https://127.0.0.1/a.png", "http://pictures.example.com/a.png", "https://router/a.png", "file:///c:/a.png", None):
        s.says["picture"] = httpx.Response(200, json={"data": [{"url": bad}]})
        before = len(s.calls)
        with pytest.raises(ModelGatewayError):
            s.pictures.draw(s.soul, DrawIn(reply="好"))
        assert len(s.calls) == before + 2
    assert _picture_url("http://127.0.0.1:7860/a.png", "http://127.0.0.1:7860/v1")
    s.gateway.set_role("drawing", s.provider, "another")
    assert s.pictures.settings(s.soul)["ready"] is False
    with pytest.raises(Conflict):
        s.pictures.draw(s.soul, DrawIn(reply="好"))
    with pytest.raises(Conflict):
        s.pictures.save(s.soul, DrawingSave(enabled=True, target="old", revision=1))


@pytest.mark.parametrize("line,wanted", [
    ("帮我画一张海边的灯塔", True), ("画个小猫吧", True), ("我想让你画一只鲸鱼", True), ("发张自拍给我", True), ("给我看看你长什么样", True),
    ("我今天画了一张画", False), ("我想画一张送给妈妈", False), ("不要画一张图", False), ("别拍照了", False), ("你画过一张海", False),
    ("我刚拍了张照片", False), ("发张照片给你看", False), ("我们去看画展吧", False), ("看你的样子很累", False)])
def test_only_a_clear_wish_is_a_wish(line, wanted):
    assert asks(line) is wanted


def test_a_reply_cannot_pretend_to_send_a_picture(s):
    s.says["reply"] = "给你看。\n［图片：海边的灯塔］"
    assert s.simulate_soul_turn(s.soul, "在做什么")["reply"] == "给你看。"


def test_a_local_model_gets_pictures_its_own_way(s):
    local = s.gateway.create_provider("本机", "ollama", "http://127.0.0.1:11434")["id"]
    with pytest.raises(PolicyViolation):
        s.gateway.set_role("drawing", local, "x")
    s.gateway.set_role("vision", local, "qwen-vl")
    with pytest.raises(ModelGatewayError):
        show(s)  # The stand-in service does not speak this protocol. Only the question matters here.
    asked = json.loads(s.calls[0].content)["messages"][0]
    assert asked["images"] == [base64.b64encode(PNG).decode()] and isinstance(asked["content"], str)


def test_over_http_with_the_owner_only(tmp_path):
    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore()) as a:
        soul = a.characters.create("潮汐", persona={"personality": "安静"})
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
            url = f"/api/souls/{soul}"
            pid = c.post(url + "/pictures", content=PNG).json()["id"]
            got = c.get(f"{url}/pictures/{pid}")
            assert got.content == PNG and got.headers["content-type"] == "image/png" and got.headers["cache-control"] == "no-store"
            assert c.post(url + "/pictures", content=b"GIF89a").status_code in (400, 403, 422)
            assert c.post(url + "/pictures", content=b"\x00" * 4_000_001).status_code == 413
            assert c.post(url + "/simulate", json={"message": ""}).status_code == 422
            assert c.get(url + "/drawing").json() == {"enabled": False, "looks": "", "style": "", "daily": 5, "left": 5, "revision": 0,
                                                      "hand": None, "ready": False, "eyes": None}
            assert c.delete(f"{url}/pictures/{pid}").json() == {"removed": pid}
            assert c.get(f"{url}/pictures/{pid}").status_code == 404
            c.headers.pop("X-Anima-Owner-Token")
            assert c.get(url + "/drawing").status_code == 401
