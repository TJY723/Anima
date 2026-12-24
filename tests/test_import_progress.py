"""Live import status stays local and ephemeral, including on rollback."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest

from access_helpers import owner_client
from anima import Anima


@pytest.fixture()
def pair(tmp_path):
    with Anima.open(tmp_path / "d") as a:
        with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as client:
            yield a, client


def test_progress_counts_processed_events_and_atomic_failure(pair):
    a, _ = pair
    data = "\n".join([f"我：这是第 {i} 条记录" for i in range(711)] + ["旁白：额外文字"]).encode()
    seen = []

    def progress(processed, total):
        assert total == 711
        assert 0 <= processed <= total
        assert not seen or processed >= seen[-1]
        seen.append(processed)

    options = {"speaker_roles": {"旁白": "skip"}}
    a.imports.run(data, "test.txt", on_progress=progress, **options)
    assert seen[0] == 0 and seen[-1] == 711 and any(0 < n < 711 for n in seen)
    seen.clear()
    dup = a.imports.run(data, "test.txt", on_progress=progress, **options)
    assert dup["duplicates"] == seen[-1] == 711

    def fail(processed, total):
        if processed:
            raise RuntimeError("interrupted")

    with pytest.raises(RuntimeError, match="interrupted"):
        a.imports.run("我：新的对话\n助手：新回复".encode(), "more.txt", on_progress=fail)
    assert a.events.count() == 711 and len(a.events.list_batches()) == 2


def test_status_during_write_is_readable_without_database_access(pair, monkeypatch):
    a, c = pair
    uploaded = c.post("/api/uploads?filename=sample.txt", content="我：合成记录\n小舟：知道了".encode()).json()
    uid = uploaded["upload_id"]
    payload = {"upload_id": uid}
    original = a.events.ingest
    waiting, release = Event(), Event()

    def hold(*args, **kwargs):
        waiting.set()
        assert release.wait(10)
        return original(*args, **kwargs)

    monkeypatch.setattr(a.events, "ingest", hold)
    check = f"/api/imports/progress/{uid}"
    with ThreadPoolExecutor(1) as pool:
        job = pool.submit(c.post, "/api/imports", json=payload)
        try:
            assert waiting.wait(5)
            assert c.get(check).json() == {"active": True, "processed": 0, "total": 2}
            assert c.post("/api/imports", json=payload).status_code == 409
            assert c.delete("/api/uploads/" + uid).status_code == 409
        finally:
            release.set()
        assert job.result().json()["inserted"] == 2
    assert c.get(check).json() == {"active": False}
    assert c.post("/api/imports", json=payload).status_code == 404


def test_reselect_discards_only_the_temporary_upload(pair):
    a, c = pair
    upload = c.post("/api/uploads?filename=chat.txt", content=b"no messages").json()
    uid = upload["upload_id"]
    path = a.data_dir / "tmp" / "uploads" / uid
    assert path.is_file() and path.with_suffix(".name").is_file()
    assert c.post("/api/imports/preview", json={"upload_id": uid}).status_code == 422
    assert c.delete("/api/uploads/bad").status_code == 422
    assert c.delete("/api/uploads/" + uid).is_success
    assert not path.exists() and not path.with_suffix(".name").exists()
    assert c.delete("/api/uploads/" + uid).is_success
    assert not a.events.list_batches()


def test_many_direct_turns_in_mixed_duplicates_only_teach_new_owner_messages(pair):
    a, _ = pair
    cid = a.characters.create("小舟")
    roles = {"user": "user", "assistant": "assistant"}
    options = {"speaker_roles": roles, "character_id": cid, "learn_relationship": True}

    def chat(low, high):
        return json.dumps({"id": "ongoing", "messages": [
            {"id": f"m-{i}", "role": "user" if i % 2 == 0 else "assistant", "content": f"请先举个例子，练习{i}"}
            for i in range(low, high)
        ]}).encode()

    with a.db.tx() as db:
        before = db.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)
        try:
            first = a.imports.run(chat(0, 501), "early.json", **options)
            second = a.imports.run(chat(300, 813), "more.json", **options)
            assert first["inserted"] == 501 and second["duplicates"] == 201 and second["inserted"] == 312
            assert a.relationships.get(a.owner_id, cid)["messages"] == 407
            profile = a.relationships.get(a.owner_id, cid)
            assert profile["evidence"][0]["excerpt"].endswith("812")
            assert a.events.revert_batch(second["import_batch_id"]) == 312
            assert a.relationships.get(a.owner_id, cid)["messages"] == 251
            assert a.events.revert_batch(first["import_batch_id"]) == 501
            assert not a.relationships.get(a.owner_id, cid)["messages"]
            assert not a.events.count()
        finally:
            db.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, before)
