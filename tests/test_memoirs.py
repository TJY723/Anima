"""Owner-only autobiographical reading from authorized sources."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.relationships import Correction


@pytest.fixture()
def scene(tmp_path):
    def offline(request):
        raise AssertionError("Reading personal stories must stay offline")

    with Anima.open(tmp_path, secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        sid = a.characters.create("岸")
        with owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "qa"}) as c:
            yield a, c, sid, f"/api/people/{a.owner_id}/relationships/{sid}/stories"


def talk(a, sid, line, day=0, *, person=None, audience="dm", role="user"):
    time = datetime(2025, 2, 1, tzinfo=timezone.utc) + timedelta(days=day)
    a.log_realtime_events(
        platform="qq",
        external_session_id=f"{sid}/{person}/{audience}",
        audience=audience,
        character_id=sid,
        events=[EventIn(role, line, time.isoformat(), sender_principal_id=person or a.owner_id)],
    )


def parts(page):
    return [item for paragraph in page["paragraphs"] for item in paragraph]


def patch(c, path, item, action, **extras):
    return c.patch(path, json={"id": item["id"], "version": item["version"], "action": action, **extras})


def test_chronological_stories_include_only_private_evidence_and_continue_automatically(scene):
    a, c, sid, path = scene
    other, friend = a.characters.create("风"), a.people.save("来客")["id"]
    talk(a, sid, "今天我终于能弹完这首钢琴曲了。", 23)
    talk(a, sid, "我想重新学钢琴，周末去试一节课。")
    talk(a, sid, "我的相机到货了。", 2)
    assert c.get(path).raise_for_status().json()["chapters"][0]["count"] == 2
    talk(a, sid, "我开始练琴了，但左右手还会打架。", 5)
    talk(a, other, "我学钢琴是为了参加婚礼。")
    talk(a, sid, "我的钢琴在朋友家。", person=friend)
    talk(a, sid, "群里的钢琴。", audience="group")
    talk(a, sid, "我是助教，我也学钢琴。", role="assistant")
    talk(a, sid, "我的钢琴" + "声音" * 500 + "这句话别记住")
    talk(a, sid, "我学钢琴的密码是假的。")
    a.memories.add(a.owner_id, a.global_namespace_id, "公开的钢琴")
    a.memories.add(a.owner_id, a.characters.get(other)["character_namespace_id"], "他人的钢琴")
    a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "我把钢琴移到了窗边。")
    page = c.get(path).raise_for_status().json()
    assert sorted(ch["count"] for ch in page["chapters"]) == [1, 4]
    rows = parts(page)
    assert [r["kind"] for r in rows] == ["event"] * 3 + ["memory"]
    assert all(word in r["text"] for word, r in zip(["周末", "左右手", "终于", "窗边"], rows, strict=True))
    assert len(page["paragraphs"]) >= 2
    assert c.get(path.replace(a.owner_id, friend)).status_code == 404
    wrong = path.replace(sid, other)
    assert c.get(f"{wrong}/{rows[0]['id']}").status_code == 404
    assert patch(c, wrong, rows[0], "remove").status_code == 404
    assert not a.gateway.list_egress()


def test_edits_are_scoped_reversible_and_do_not_change_the_original(scene):
    a, c, sid, path = scene
    text = "我想学钢琴，" + "慢慢来。" * 260 + "窗边的海棠。"
    talk(a, sid, text)

    def get():
        return c.get(path).raise_for_status().json()

    item = parts(get())[0]
    original = f"{path}/{item['id']}"
    assert c.get(original).json()["original"] == text
    assert patch(c, path, item, "correct", text="   ").status_code == 422
    patch(c, path, item, "correct", text="那年想学的是吉他。", topic="晚风").raise_for_status()
    assert patch(c, path, item, "remove").status_code == 409
    assert get()["chapters"][0]["title"] == "晚风"
    fixed = parts(get())[0]
    assert fixed["text"] == "那年想学的是吉他。" and fixed["edited"]
    patch(c, path, fixed, "remove").raise_for_status()
    assert get()["chapters"] == [] and get()["hidden"] == 1
    hidden = parts(c.get(path, params={"topic": "hidden"}).json())[0]
    patch(c, path, hidden, "restore").raise_for_status()
    assert parts(get())[0]["text"] == fixed["text"]
    patch(c, path, parts(get())[0], "reset").raise_for_status()
    assert not parts(get())[0]["edited"] and c.get(original).json()["original"] == text
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, source_id=item["id"], excluded=True))
    assert get()["chapters"] == [] and c.get(original).status_code == 404
    assert patch(c, path, item, "restore").status_code == 404


def test_learning_pause_import_consent_and_withdrawal(scene):
    a, c, sid, path = scene
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, paused=True))
    talk(a, sid, "我喜欢夜里练琴。")
    a.relationships.edit(a.owner_id, sid, Correction(revision=1, paused=False))
    args = {"character_id": sid, "speaker_roles": {"我": "user", "岸": "assistant"}}
    a.imports.run("我：喜欢练琴。\n岸：知道。\n".encode(), "no.txt", **args)
    assert c.get(path).json()["chapters"] == []
    result = a.imports.run("我：我喜欢下午练琴。\n岸：好。\n".encode(), "yes.txt", learn_relationship=True, **args)
    [item] = parts(c.get(path).json())
    assert item["estimated"]
    patch(c, path, item, "correct", text="修订是可撤回的。").raise_for_status()
    a.events.revert_batch(result["import_batch_id"])
    assert not parts(c.get(path).json())
    assert not a.db.query("SELECT 1 FROM story_edits")


def test_a_revised_metaphor_and_an_edited_private_note_supersede_old_readings(scene):
    a, c, sid, path = scene
    talk(a, sid, "我说收帆，意思是先安静一会。")
    talk(a, sid, "有点累了，收帆吧。", 1)
    page = c.get(path).json()
    assert "收帆" in page["chapters"][0]["title"]
    first, second = parts(page)
    patch(c, path, first, "correct", text="过时的描述").raise_for_status()
    assert len(parts(c.get(path).json())) == 2
    a.relationships.edit(a.owner_id, sid, Correction(revision=0, insight_id=first["id"], meaning="我想换个话题"))
    current = c.get(path).text
    assert "换个话题" in current and "过时" not in current and "安静" not in current
    assert "安静" in c.get(f"{path}/{first['id']}").json()["original"]
    mid = a.memories.add(a.owner_id, a.characters.get(sid)["character_namespace_id"], "我喜欢拍照。")
    obj = c.get(path).json()
    chapter = next(ch["id"] for ch in obj["chapters"] if ch["count"] == 1)
    item = parts(c.get(path, params={"topic": chapter}).json())[0]
    patch(c, path, item, "correct", text="旧手记").raise_for_status()
    a.memories.update(a.owner_id, mid, {"content": "我喜欢拍照，尤其拍雪景。"})
    assert "旧手记" not in c.get(path, params={"topic": chapter}).text
    a.memories.delete(a.owner_id, mid)
    assert c.get(f"{path}/{mid}").status_code == 404


def test_local_continuations_need_context_and_never_invent_a_result(scene):
    a, c, sid, path = scene
    talk(a, sid, "我想学陶笛，周末借一支试试。")
    talk(a, sid, "后来我把它放在了书桌上。", 0.002)
    talk(a, sid, "后来它不知去哪了。", 3)
    talk(a, sid, "今天我终于吹响了陶笛。", 6.63)
    talk(a, sid, "我想学陶笛，但是请不要把这个记下来。", 7)
    page = c.get(path).json()
    assert page["chapters"][0]["count"] == 3
    assert "书桌" in str(page) and "不知去哪" not in str(page)
    assert "过了6天" not in str(page) and "记下来" not in str(page)
    assert "周末借一支试试" in str(page) and "学会" not in str(page)


def test_approved_sources_from_v21_and_owner_corrections_survive_reopen(tmp_path, monkeypatch):
    from anima.core import db
    from anima.core.services.memoirs import StoryEdit

    before = [entry for entry in db._migrations() if entry[0] <= 21]
    with monkeypatch.context() as patcher:
        patcher.setattr(db, "_migrations", lambda: before)
        with Anima.open(tmp_path, secret_store=MemorySecretStore()) as old:
            sid = old.characters.create("湖光")
            talk(old, sid, "我想去山顶看日出。")
            old.relationships.edit(old.owner_id, sid, Correction(revision=0, paused=True))
            talk(old, sid, "我今天去山顶看太阳了。", 2)
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        [p] = parts(a.memoirs.read(a.owner_id, sid))
        assert "想去" in p["text"]
        a.memoirs.edit(
            a.owner_id,
            sid,
            StoryEdit(
                id=p["id"],
                version=p["version"],
                action="correct",
                text="想去看日出的地方是南山。",
                topic="南山",
            ),
        )
    with Anima.open(tmp_path, secret_store=MemorySecretStore()) as a:
        [p] = parts(a.memoirs.read(a.owner_id, sid))
        assert p["edited"] and "南山" in p["text"]
        assert a.memoirs.original(a.owner_id, sid, p["id"])["original"] == "我想去山顶看日出。"
        assert len(a.db.query("SELECT * FROM raw_events")) == 2
        assert a.db.query_one("PRAGMA integrity_check")[0] == "ok"
        assert not a.db.query("PRAGMA foreign_key_check")


def test_assistant_private_space_does_not_include_owner_project_or_machine_inference(scene):
    a, c, sid, path = scene
    agent = a.agents.create("助手", slug="coast", platform="mcp")
    aid = agent["id"]
    project = a.create_project_namespace("共用项目", [sid, aid])["id"]
    a.memories.add(a.owner_id, agent["namespace_id"], "我的相机在右边。")
    a.memories.add(a.owner_id, project, "共用项目里的相机。")
    a.memories.add(a.owner_id, agent["namespace_id"], "相机可能是借的。", epistemic="ai_inferred")
    a.log_realtime_events(
        platform="mcp",
        external_session_id="user-session",
        principal_id=aid,
        audience="dm",
        events=[EventIn("user", "我给相机换了背带。", "2025-06-01T01:00:00Z", sender_principal_id=a.owner_id)],
    )
    page = c.get(path.replace(sid, aid)).json()
    assert len(parts(page)) == 2 and "借的" not in str(page) and "共用项目" not in str(page)
    assert not parts(c.get(path).json())


def test_every_page_of_a_large_story_is_reachable(scene):
    a, c, sid, path = scene
    for i in range(75):
        talk(a, sid, f"第{i + 1}天我在练琴。", i)
    seen = []
    page = c.get(path).json()
    while True:
        seen.extend(r["id"] for r in parts(page))
        if page["next"] is None:
            break
        page = c.get(path, params={"topic": page["topic"], "offset": page["next"]}).json()
    assert len(set(seen)) == len(seen) == 75
