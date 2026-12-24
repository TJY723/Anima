"""A companion's voice: only to the service that was approved, with nothing kept, and an ear for the owner."""

import json

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, ModelGatewayError, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.appraisal import MOOD_PRESETS
from anima.core.services.speech import _SOUNDS, SayIn, SpeechIn, SpeechSave, voices_for

WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40
COSY = "FunAudioLLM/CosyVoice2-0.5B"


@pytest.fixture()
def s(tmp_path):
    calls, answer = [], [httpx.Response(200, content=b"ID3" + b"\x00" * 50)]

    def request(req):
        calls.append(req)
        if req.url.path.endswith("/transcriptions"):
            return httpx.Response(200, json={"text": " 今天有点累 "})
        return answer[0]

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"})
        a.provider = a.gateway.create_provider("声音", "openai_compatible", "https://mock.invalid/v1", api_key="sk-test")["id"]
        a.calls, a.answer = calls, answer
        yield a


def cloud(a, model=COSY, **more):
    a.gateway.set_role("speech", a.provider, model)
    page = a.speech.read(a.soul)
    return a.speech.save(a.soul, SpeechSave(**{"engine": "cloud", "voice": COSY + ":claire", "target": page["cloud"]["key"],
                                               "revision": page["revision"], **more}))


def test_the_computers_own_voice_is_the_start_and_sends_nothing(s):
    page = s.speech.read(s.soul)
    assert (page["engine"], page["auto"], page["ready"], page["cloud"], page["ear"]) == ("device", False, True, None, None)
    with pytest.raises(PolicyViolation):
        s.speech.say(s.soul, SayIn(text="你好"))
    assert not s.calls


def test_a_cloud_voice_speaks_only_through_the_approved_service(s):
    page = cloud(s, speed=1.2)
    assert page["ready"] and [v["label"] for v in page["cloud"]["voices"]][0] == "温柔女声"
    data, mime = s.speech.say(s.soul, SayIn(text="灯给你留着呢"))
    body = json.loads(s.calls[-1].content)
    assert mime == "audio/mpeg" and data.startswith(b"ID3")
    assert body == {"model": COSY, "input": "灯给你留着呢", "voice": COSY + ":claire", "speed": 1.2, "response_format": "mp3"}
    log = s.gateway.list_egress()[0]
    assert (log["purpose"], log["status"], log["tokens_in"]) == ("speech_say", "ok", None)
    assert "灯给你" not in json.dumps(log, ensure_ascii=False)
    s.gateway.set_role("speech", s.provider, "another-voice")
    assert s.speech.read(s.soul)["ready"] is False
    with pytest.raises(Conflict):
        s.speech.say(s.soul, SayIn(text="灯给你留着呢"))
    assert len(s.calls) == 1


def test_it_sounds_like_the_mood_when_the_model_can(s):
    cloud(s)
    s.simulate_soul_turn(s.soul, "谢谢你一直听我说完", commit_turn=True)
    s.speech.say(s.soul, SayIn(text="不用谢"))
    assert "的情感说吗？<|endofprompt|>不用谢" in json.loads(s.calls[-1].content)["input"]
    cloud(s, moods=False)
    s.speech.say(s.soul, SayIn(text="不用谢"))
    assert json.loads(s.calls[-1].content)["input"] == "不用谢"
    cloud(s, model="glm-tts", voice="tongtong")
    s.speech.say(s.soul, SayIn(text="不用谢"))
    body = json.loads(s.calls[-1].content)
    assert body["input"] == "不用谢" and body["response_format"] == "wav" and "instructions" not in body
    assert set(_SOUNDS) <= set(MOOD_PRESETS)


def test_unsaved_settings_can_be_heard_but_never_against_a_stale_page(s):
    s.gateway.set_role("speech", s.provider, "glm-tts")
    key = s.speech.read(s.soul)["cloud"]["key"]
    s.speech.say(s.soul, SayIn(text="试试", trial=SpeechIn(engine="cloud", voice="tongtong", target=key)))
    assert s.speech.read(s.soul)["engine"] == "device"
    for wrong in ({"target": "x"}, {"target": key, "voice": ""}):
        with pytest.raises((Conflict, PolicyViolation)):
            s.speech.say(s.soul, SayIn(text="试试", trial=SpeechIn(**{"engine": "cloud", "voice": "tongtong", **wrong})))
    assert len(s.calls) == 1


def test_only_real_sound_is_played_and_failures_say_why(s):
    cloud(s)
    for answer, words in ((httpx.Response(200, json={"error": "secret words"}), "没有返回可以播放的声音"),
                          (httpx.Response(401, json={"error": "sk-test"}), "更新密钥")):
        s.answer[0] = answer
        with pytest.raises(ModelGatewayError, match=words) as e:
            s.speech.say(s.soul, SayIn(text="你好"))
        assert "secret" not in str(e.value) and "sk-test" not in str(e.value)
    assert [x["status"] for x in s.gateway.list_egress()] == ["error", "error"]


def test_the_owner_is_heard_and_nothing_is_kept(s):
    with pytest.raises(PolicyViolation):
        s.speech.hear(WAV, "x")
    s.gateway.set_role("hearing", s.provider, "FunAudioLLM/SenseVoiceSmall")
    ear = s.speech.ear()
    assert ear["seconds"] == 60
    assert s.speech.hear(WAV, ear["key"]) == "今天有点累"
    assert b'name="file"' in s.calls[-1].content and b"SenseVoiceSmall" in s.calls[-1].content
    with pytest.raises(Conflict):
        s.speech.hear(WAV, "stale")
    with pytest.raises(ModelGatewayError):
        s.speech.hear(b"not a recording", ear["key"])
    assert len(s.calls) == 1
    assert s.db.query_one("SELECT COUNT(*) AS n FROM raw_events")["n"] == 0
    assert "今天有点累" not in json.dumps(s.gateway.list_egress(), ensure_ascii=False)


def test_routes_roles_and_policy(s):
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        assert "media-src 'self' blob:" in c.get("/").headers["content-security-policy"]
        assert c.put("/api/models/roles/speech", json={"provider_id": s.provider, "model": COSY}).status_code == 200
        page = c.get(f"/api/souls/{s.soul}/speech").json()
        saved = c.put(f"/api/souls/{s.soul}/speech", json={"engine": "cloud", "voice": COSY + ":anna", "target": page["cloud"]["key"], "revision": 0})
        assert saved.status_code == 200, saved.text
        assert c.put(f"/api/souls/{s.soul}/speech", json={"engine": "off", "revision": 0}).status_code == 409
        said = c.post(f"/api/souls/{s.soul}/speech/say", json={"text": "你好"})
        assert said.headers["content-type"] == "audio/mpeg" and said.headers["cache-control"] == "no-store"
        c.put("/api/models/roles/hearing", json={"provider_id": s.provider, "model": "asr"})
        ear = c.get(f"/api/souls/{s.soul}/speech").json()["ear"]
        assert c.post("/api/speech/hear?target=" + ear["key"], content=WAV).json() == {"text": "今天有点累"}
        assert c.post("/api/speech/hear?target=" + ear["key"], content=b"0" * 4_000_001).status_code == 413
        assert c.delete(f"/api/models/providers/{s.provider}").status_code == 200
        assert c.get(f"/api/souls/{s.soul}/speech").json()["ready"] is False
    local = s.gateway.create_provider("本机", "ollama", "http://127.0.0.1:11434")["id"]
    with pytest.raises(PolicyViolation):
        s.gateway.set_role("speech", local, "x")
    with pytest.raises(NotFound):
        s.speech.read("nobody")
    assert voices_for("someone-elses-model") == []
