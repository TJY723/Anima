"""Several companions at one table: each speaks for itself, private things stay private, and only who was there remembers."""

import json
import threading

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.gateway import Stopped
from anima.core.services.live import Live
from anima.core.services.manner import HabitsIn, Manner
from anima.core.services.together import LinesIn, TableIn, TurnIn, growing, own_words
from test_live import sse

NAMES = ("潮汐", "薄雾", "远山")


@pytest.fixture()
def s(tmp_path):
    calls, answers = [], []

    def request(req):
        body = json.loads(req.content)
        calls.append((body["messages"][0]["content"], body["messages"][-1]["content"]))
        me = calls[-1][0].split("「")[1].split("」")[0]
        answer = answers.pop(0) if answers else f"我是{me}，这是第{len(calls)}句。"
        if callable(answer):
            answer = answer(req)
        return sse(answer) if isinstance(answer, str) else answer

    with Anima.open(tmp_path / "a", secret_store=MemorySecretStore(), transport=httpx.MockTransport(request)) as a:
        a.ids = [a.characters.create(n, persona={"personality": f"{n}的性格", "speaking_style": "短句"}) for n in NAMES]
        a.provider = a.gateway.create_provider("服务", "openai_compatible", "https://mock.invalid/v1", api_key="sk-test")["id"]
        a.gateway.set_role("chat", a.provider, "words")
        a.calls, a.answers, a.turns = calls, answers, 0
        a.key = lambda: a.together.overview()["model"]["key"]
        a.table = a.together.save(TableIn(name="海边", members=a.ids[:2]))["id"]

        def say(message="", *, to=(), table=None, live=None, turn=None):
            a.turns += 1
            told = []
            body = TurnIn(message=message, to=list(to), turn=turn or f"turn-{a.turns:04}", target=a.key())
            a.together.talk(table or a.table, body, live or Live(lambda p: told.append({"say": p})), told.append)
            return told

        a.say = say
        yield a


def spoken(told):
    return [x["line"]["soul_id"] for x in told if x.get("line") and x["line"]["soul_id"]]


def test_everyone_answers_and_hears_who_spoke_before(s):
    told = s.say("今天的海怎么样")
    assert [next(iter(x)) for x in told] == ["line", "who", "say", "line", "who", "say", "line"]
    assert spoken(told) == s.ids[:2]
    (first, ask), (second, reply) = s.calls
    assert "你是「潮汐」" in first and "潮汐的性格" in first and "薄雾的性格" not in first and "你是「薄雾」" in second
    assert "用户：今天的海怎么样" in ask and "潮汐：我是潮汐" in reply and "［听着］" not in ask and "［听着］" in reply
    # Whoever began last time lets somebody else begin.
    assert spoken(s.say("那明天呢")) == [s.ids[1], s.ids[0]]
    page = s.together.page(s.table)
    assert [line["text"] for line in page["lines"]][::3] == ["今天的海怎么样", "那明天呢"] and page["live"] is None
    # None of this is a private conversation, a memory or a feeling.
    assert not s.db.query("SELECT 1 FROM raw_events") and not s.db.query("SELECT 1 FROM memories") and not s.db.query("SELECT 1 FROM relationship_sources")
    assert {e["purpose"] for e in s.gateway.list_egress()} == {"soul_together"}


def test_style_rewrite_stays_with_the_model_approved_by_the_table(s, monkeypatch):
    s.manner.set_habits(HabitsIn(model="words", plain=["purple"], mend="model"))
    s.answers.append("空气仿佛凝固了，今天早点睡吧。")
    original, chat, attempts = s.life.pen.target(), s.gateway.chat, []

    def switch_after_reply(*args, **kwargs):
        attempts.append((kwargs["purpose"], kwargs["approved"]))
        result = chat(*args, **kwargs)
        other = s.gateway.create_provider("另一家", "openai_compatible", "https://changed.invalid/v1")
        s.gateway.set_role("chat", other["id"], "words")
        return result

    monkeypatch.setattr(s.gateway, "chat", switch_after_reply)
    assert spoken(s.say("今天有点累", to=[s.ids[0]])) == [s.ids[0]]
    assert attempts == [("soul_together", original), ("soul_rewrite", original)]
    assert len(s.calls) == 1


def test_spoken_to_by_name_or_choice(s):
    assert spoken(s.say("薄雾，你上次说的书叫什么")) == [s.ids[1], s.ids[0]]
    assert "［听着］" not in s.calls[0][1]
    assert spoken(s.say("你觉得呢", to=[s.ids[0]])) == [s.ids[0]]
    with pytest.raises(NotFound):
        s.say("你觉得呢", to=[s.ids[2]])


def test_nobody_has_to_say_something(s):
    s.answers += ["海很静。", "［听着］"]
    told = s.say("今天的海怎么样")
    assert told[-1] == {"quiet": s.ids[1]} and spoken(told) == [s.ids[0]]
    assert not any("听着" in x.get("say", "") for x in told)
    # When the first one only nods, the next one has to speak.
    s.answers += ["［听着］", "起风了。"]
    told = s.say("外面呢")
    assert {"quiet": s.ids[1]} in told and spoken(told) == [s.ids[0]] and "［听着］" not in s.calls[-1][1]
    # A nod where words were asked for is a failure, not an answer.
    s.answers.append("听着。")
    assert s.say("你说说", to=[s.ids[1]])[-1]["missed"] == s.ids[1]


def test_they_go_on_without_the_owner(s):
    s.say("今天的海怎么样")
    told = s.say()
    assert spoken(told) == [s.ids[1], s.ids[0]] and all(x["line"]["soul_id"] for x in told if "line" in x)
    assert "想听你们接着聊" in s.calls[2][1]


def test_private_things_stay_private(s):
    soul = s.ids[0]
    ns = s.characters.get(soul)["character_namespace_id"]
    s.memories.add(s.owner_id, ns, "用户的摄影展其实很紧张", visibility="private")
    open_one = s.memories.add(s.owner_id, ns, "用户的摄影展在海边", visibility="shareable")
    s.simulate_soul_turn(soul, "摄影展的事别告诉别人，我怕搞砸", commit_turn=True)
    s.calls.clear()
    told = s.say("聊聊摄影展")
    text = s.calls[0][0]
    assert "在海边" in text and "紧张" not in text and "搞砸" not in "".join(map("".join, s.calls))
    line = next(x["line"] for x in told if x.get("line") and x["line"]["soul_id"] == soul)
    assert [m["content"] for m in line["memories"]] == ["用户的摄影展在海边"] and line["memories"][0]["id"] == open_one


def test_only_who_was_there_remembers(s):
    s.say("摄影展改到了灯塔下面")
    asked = "摄影展在哪儿来着"
    context = lambda soul: s.recall.recall(soul, asked, audience="dm")["compiled_context"]["text"]  # noqa: E731
    assert "灯塔下面" in context(s.ids[0]) and "灯塔下面" in context(s.ids[1]) and "灯塔下面" not in context(s.ids[2])
    assert "灯塔下面" not in s.recall.recall(s.ids[0], asked, audience="group")["compiled_context"]["text"]
    # Somebody who joins later neither reads what came before nor gets to hear it from the others.
    s.together.save(TableIn(members=s.ids), s.table)
    s.calls.clear()
    s.say(asked)
    asks = {system.split("「")[1].split("」")[0]: ask for system, ask in s.calls}
    assert all("灯塔下面" not in system for system, _ in s.calls) and "灯塔下面" not in asks["远山"]
    assert "灯塔下面" in asks["潮汐"] and "（远山这时才坐下来，前面的话没有听到）\n用户：摄影展在哪儿来着" in asks["潮汐"]
    # Among those who were there it may come up at another table.
    other = s.together.save(TableIn(members=s.ids[:2]))["id"]
    s.calls.clear()
    s.say(asked, table=other)
    assert "用户说：摄影展改到了灯塔下面" in s.calls[0][0]
    # Taken back is forgotten everywhere.
    lines = s.together.page(s.table)["lines"]
    s.together.withdraw(s.table, [line["id"] for line in lines if "灯塔" in line["text"]])
    assert "灯塔下面" not in context(s.ids[0])


def test_scenes_with_others_are_not_told(s):
    with s.db.tx() as c:
        for sid, cast in (("scn_a", s.ids[:2]), ("scn_b", s.ids)):
            c.execute("INSERT INTO world_scenes(id,origin,state,model,started_at) VALUES (?,'auto','done','m','2026-01-01')", (sid,))
            c.executemany("INSERT INTO world_cast VALUES (?,?,?)", [(sid, m, i) for i, m in enumerate(cast)])
            c.execute("INSERT INTO world_memories VALUES (?,?,?,?,'2026-01-01')", ("m" + sid, sid, s.ids[0], "往事" + sid))
    s.say("你们好")
    assert "往事scn_a" in s.calls[0][0] and "往事scn_b" not in s.calls[0][0]


def test_a_failure_ends_the_round_and_can_be_made_up_for(s):
    s.answers += ["海很静。", httpx.Response(503)]
    told = s.say("今天的海怎么样", turn="turn-same")
    assert told[-1]["missed"] == s.ids[1] and spoken(told) == [s.ids[0]]
    # The same turn again only asks who is missing, and keeps the words once.
    assert spoken(s.say("今天的海怎么样", turn="turn-same")) == [s.ids[1]]
    assert len(s.together.page(s.table)["lines"]) == 3


def test_a_stop_keeps_what_was_said(s):
    # Nobody has spoken yet: the owner's words go back.
    live = Live()
    s.answers.append(lambda _: s.together.stop(s.table, "turn-stop") and "嗯。")
    with pytest.raises(Stopped):
        s.say("算了", live=live, turn="turn-stop")
    assert s.together.page(s.table)["lines"] == [] and s.together._now == {}
    results = []
    s.answers += ["海很静。", lambda _: results.append(s.together.stop(s.table, "turn-half")) or "嗯。"]
    with pytest.raises(Stopped):
        s.say("今天的海怎么样", turn="turn-half")
    assert results == [{"withdrawn": False}] and [x["text"] for x in s.together.page(s.table)["lines"]] == ["今天的海怎么样", "海很静。"]


def test_one_round_at_a_time_and_the_model_that_was_shown(s):
    busy, go = threading.Event(), threading.Event()
    s.answers.append(lambda _: (busy.set(), go.wait(5)) and "嗯。")
    talk = threading.Thread(target=s.say, args=("在吗",))
    talk.start()
    assert busy.wait(5) and s.together.page(s.table)["live"]["who"] == s.ids[0]
    for attempt in (lambda: s.say("喂"), lambda: s.together.save(TableIn(members=s.ids), s.table), lambda: s.together.withdraw(s.table, ["x"])):
        with pytest.raises(Conflict):
            attempt()
    go.set()
    talk.join(5)
    old = s.key()
    s.gateway.set_role("chat", s.provider, "other")
    with pytest.raises(Conflict):
        s.together.talk(s.table, TurnIn(message="在吗", turn="turn-9999", target=old), Live(), lambda _: None)
    with pytest.raises(PolicyViolation):
        s.together.save(TableIn(members=[s.ids[0]] * 2))


@pytest.mark.parametrize("raw", ["潮汐：海很静。\n薄雾：是啊。", "「潮汐」: 海很静。\n\n你呢？", "<think>嗯</think>海很静。\n潮汐觉得，明天也一样。", "［听着］",
                                 "潮汐你好。", "听着，海很静。", "海很静。\n薄雾说得对。\n用户：好的"])
@pytest.mark.parametrize("manner", [Manner(), Manner(mend="off"), Manner(plain=[])])
def test_nothing_shown_is_taken_back(raw, manner):
    from anima.core.services.live import settled, without_thoughts

    final, shown = manner.tidy(own_words(without_thoughts(raw), "潮汐", ["薄雾"]), "说说"), ""
    for n in range(len(raw) + 1):
        now = settled(growing(raw[:n], "潮汐", ["薄雾"]), manner, "说说")
        if len(now) > len(shown) and now.startswith(shown):
            shown = now
        assert final.startswith(shown), (n, shown)
    assert "是啊" not in final and "好的" not in final
    if raw == "［听着］":
        assert not shown


def test_over_http(s):
    with owner_client(s, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        seen = c.get("/api/together").json()
        assert [p["name"] for p in seen["people"]] == list(NAMES) and seen["tables"][0]["name"] == "海边" and "sk-test" not in json.dumps(seen)
        table = c.post("/api/together", json={"members": s.ids[1:]}).json()
        url = "/api/together/" + table["id"]
        body = {"message": "你们好", "turn": "turn-http", "target": seen["model"]["key"]}
        lines = [json.loads(x) for x in c.post(url + "/talk", json=body).text.splitlines() if x.strip()]
        assert lines[-1] == {"done": {"spoken": 2}} and spoken(lines) == s.ids[1:]
        page = c.get(url, params={"limit": 2}).json()
        assert page["more"] and len(page["lines"]) == 2 and len(c.get(url, params={"before": page["lines"][0]["seq"]}).json()["lines"]) == 1
        assert c.post(url + "/withdraw", json=LinesIn(line_ids=[page["lines"][0]["id"]]).model_dump()).json() == {"deleted": 1}
        assert c.post(url + "/stop", json={"turn": "turn-none"}).json() == {"withdrawn": False}
        assert c.put(url, json={"name": "书房", "members": s.ids[1:]}).json()["name"] == "书房"
        assert c.post("/api/together", json={"members": s.ids[:1]}).status_code == 422
        assert c.delete(url).status_code == 200 and c.get(url).status_code == 404
        assert not s.db.query("SELECT 1 FROM table_heard WHERE line_id NOT IN (SELECT id FROM table_lines)")
        c.headers.pop("X-Anima-Owner-Token")
        assert c.get("/api/together").status_code == 401 and c.post(url + "/talk", json=body).status_code == 401
