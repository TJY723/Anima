"""Answers shown while they are written: nothing is shown that will be taken out, and a stop leaves nothing behind."""

import json
import threading

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import ModelGatewayError
from anima.core.secrets import MemorySecretStore
from anima.core.services.gateway import Stopped
from anima.core.services.live import Live, settled
from anima.core.services.manner import Manner, MannerIn


def sse(*pieces, end=True, reason="stop"):
    lines = [{"choices": [{"delta": {"content": p}, "finish_reason": None}]} for p in pieces]
    if end:
        lines += [{"choices": [{"delta": {}, "finish_reason": reason}]}, {"choices": [], "usage": {"prompt_tokens": 90, "completion_tokens": 7}}]
    text = ": keep-alive\n\n" + "".join(f"data: {json.dumps(line, ensure_ascii=False)}\n\n" for line in lines) + ("data: [DONE]\n\n" if end else "")
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=text.encode())


@pytest.fixture()
def s(tmp_path):
    calls, answers = [], []

    def request(req):
        calls.append(json.loads(req.content))
        answer = answers.pop(0) if answers else sse("嗯。", "灯给你", "留着呢。")
        return answer(req) if callable(answer) else answer

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.soul = a.characters.create("潮汐", persona={"personality": "安静"})
        a.provider = a.gateway.create_provider("服务", "openai_compatible", "https://mock.invalid/v1", api_key="sk-test")["id"]
        a.gateway.set_role("chat", a.provider, "words")
        a.calls, a.answers = calls, answers
        yield a


def test_an_answer_arrives_in_pieces_and_is_kept_whole(s):
    pieces = []
    turn = s.simulate_soul_turn(s.soul, "我回来了", commit_turn=True, live=Live(pieces.append))
    assert pieces == ["嗯。", "灯给你留着呢。"] and turn["reply"] == "嗯。灯给你留着呢。"
    assert s.calls[0]["stream"] is True and s.calls[0]["stream_options"] == {"include_usage": True}
    assert [line["content"] for line in s.talk.page(s.soul, "dm")["lines"]] == ["我回来了", "嗯。灯给你留着呢。"]
    log = s.gateway.list_egress()[0]
    assert (log["status"], log["tokens_in"], log["tokens_out"]) == ("ok", 90, 7)
    # Without anyone listening the request stays what it always was.
    s.answers.append(httpx.Response(200, json={"choices": [{"message": {"content": "在。"}}]}))
    s.simulate_soul_turn(s.soul, "在吗")
    assert "stream" not in s.calls[-1]


def test_services_that_do_not_stream_still_answer(s):
    whole = httpx.Response(200, json={"choices": [{"message": {"content": "在。"}}]})
    s.answers += [httpx.Response(400, text="unknown field stream_options"), httpx.Response(400, text="stream is not supported"), whole]
    pieces = []
    assert s.simulate_soul_turn(s.soul, "在吗", live=Live(pieces.append))["reply"] == "在。"
    assert pieces == [] and [c.get("stream") for c in s.calls] == [True, True, None]
    assert "stream_options" not in s.calls[1]


def test_a_broken_answer_is_not_an_answer(s):
    s.answers += [sse("嗯。", "我", end=False), sse("嗯。", reason="length")]
    for _ in range(2):
        turn = s.simulate_soul_turn(s.soul, "在吗", commit_turn=True, live=Live(lambda _: None))
        assert turn["generated_by"] == "dry_run" and turn["saved"]["answer"] is None
    s.answers.append(httpx.Response(200, headers={"content-type": "text/event-stream"}, content=b'data: {"error": {"message": "secret"}}\n\n'))
    with pytest.raises(ModelGatewayError) as e:
        s.gateway.chat([{"role": "user", "content": "x"}], role="chat", heard=lambda _: None)
    assert "secret" not in str(e.value)


def test_a_local_model_streams_its_own_way(s):
    local = s.gateway.create_provider("本机", "ollama", "http://127.0.0.1:11434")["id"]
    s.gateway.set_role("chat", local, "qwen")
    lines = [{"message": {"content": "<think>想"}, "done": False}, {"message": {"content": "一想</think>嗯。"}, "done": False},
             {"message": {"content": "在。"}, "done": False}, {"message": {"content": ""}, "done": True, "prompt_eval_count": 5, "eval_count": 3}]
    s.answers.append(httpx.Response(200, content="\n".join(json.dumps(x) for x in lines).encode()))
    pieces = []
    assert s.simulate_soul_turn(s.soul, "在吗", live=Live(pieces.append))["reply"] == "嗯。在。"
    assert pieces == ["嗯。", "在。"] and s.calls[0]["stream"] is True and s.gateway.list_egress()[0]["tokens_out"] == 3


@pytest.mark.parametrize("manner", [Manner(), Manner(plain=[]), Manner(mend="off"), Manner(emoji="none", marks=["no_period"])])
@pytest.mark.parametrize("text", [
    "**辛苦了。** 先坐一会儿吧，窗外的潮声还早。\n\n希望这对你有帮助！",
    "有什么可以帮你的吗？\n今天的潮水很大。你要去看看吗？",
    "# 小标题\n- 第一件\n- 第二件\n\n就这些。",
    "看这个：\n```\na ** b\n```\n好了。",
    "给你看。\n［图片：海边的灯塔］\n喜欢吗？😊",
    "<think>想一想</think>一句没有标点的话",
    "2 * 3 等于 6，这个我会。" * 6])
def test_nothing_shown_is_taken_back(manner, text):
    from anima.core.services.live import without_thoughts
    from anima.core.services.pictures import unmarked

    final, shown = manner.tidy(unmarked(without_thoughts(text)), "说说看"), ""
    for n in range(len(text) + 1):
        now = settled(text[:n], manner, "说说看")
        if len(now) > len(shown) and now.startswith(shown):
            shown = now
        assert final.startswith(shown), (n, shown)


def test_an_answer_that_may_be_rewritten_waits(s):
    s.manner.save(s.soul, MannerIn(revision=0, manner=Manner(mend="model")))
    pieces = []
    s.simulate_soul_turn(s.soul, "我回来了", live=Live(pieces.append))
    assert pieces == []
    # In a hard moment nothing is rewritten, so nobody has to wait.
    s.simulate_soul_turn(s.soul, "我不想活了", live=Live(pieces.append))
    assert pieces


def test_a_stop_leaves_nothing_behind(s):
    live = Live()
    live._tell = lambda _: live.stop()
    with pytest.raises(Stopped):
        s.simulate_soul_turn(s.soul, "我回来了", commit_turn=True, live=live)
    assert s.talk.page(s.soul, "dm")["lines"] == [] and s.gateway.list_egress()[0]["status"] == "error"
    # Too late to stop: what was saved is taken back, unless only another answer had been asked for.
    turn = s.simulate_soul_turn(s.soul, "我回来了", commit_turn=True, turn="turn-0001", live=Live())["turn"]
    assert s.stop_turn(s.soul, turn, again=True) == {"withdrawn": False} and len(s.talk.page(s.soul, "dm")["lines"]) == 2
    assert s.stop_turn(s.soul, turn) == {"withdrawn": True} and s.talk.page(s.soul, "dm")["lines"] == []
    # The stop may even overtake the words.
    s.stop_turn(s.soul, "turn-0002")
    early = Live()
    s.running.begin(s.soul, "turn-0002", early)
    with pytest.raises(Stopped):
        s.simulate_soul_turn(s.soul, "我回来了", commit_turn=True, turn="turn-0002", live=early)


def read(response):
    return [json.loads(line) for line in response.iter_lines() if line.strip()]


def test_over_http(s):
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        url = f"/api/souls/{s.soul}"
        body = {"message": "我回来了", "use_llm": True, "commit_turn": True, "turn": "turn-0001"}
        with c.stream("POST", url + "/simulate/stream", json=body) as r:
            assert r.headers["content-type"] == "application/x-ndjson" and r.headers["cache-control"] == "no-store"
            lines = read(r)
        assert [x["say"] for x in lines[:-1]] == ["嗯。", "灯给你留着呢。"]
        whole = c.post(url + "/simulate", json=body).json()
        assert lines[-1]["done"]["reply"] == whole["reply"] and set(lines[-1]["done"]) == set(whole)
        with c.stream("POST", url + "/simulate/stream", json={**body, "turn": "turn-0002", "pictures": ["pic_gone"]}) as r:
            assert read(r) == [{"error": "NotFound", "message": "这张图片已经不在了"}]
        # A stop from another request ends the turn while the model is still busy.
        busy, go = threading.Event(), threading.Event()

        def slow(_):
            busy.set()
            go.wait(5)
            return sse("嗯。", "在。")

        s.answers.append(slow)
        got = []
        talk = threading.Thread(target=lambda: got.extend(json.loads(x) for x in c.post(
            url + "/simulate/stream", json={**body, "turn": "turn-0003"}).text.splitlines() if x.strip()))
        talk.start()
        assert busy.wait(5)
        assert c.post(url + "/conversation/stop", json={"turn": "turn-0003"}).json() == {"withdrawn": False}
        go.set()
        talk.join(5)
        assert got == [{"stopped": True}] and len(s.talk.page(s.soul, "dm")["lines"]) == 2 and not s.running._turns
        assert c.post(url + "/conversation/stop", json={"turn": "x"}).status_code == 422
        c.headers.pop("X-Anima-Owner-Token")
        assert c.post(url + "/simulate/stream", json=body).status_code == 401
