"""The daily copy: when it is made, what stays, and that a ruined library really comes back from it."""

import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import Conflict, PolicyViolation
from anima.core.secrets import LocalVaultSecretStore
from anima.core.services import backups
from anima.core.services.backups import BackupIn, Kept, fading
from anima.core.worker import DreamWorker

ZONE = datetime(2026, 12, 30, 9).astimezone().tzinfo  # Days are counted by the clock of the computer, wherever it stands.


class Clock:
    def __init__(self, monkeypatch):
        self.now = datetime(2026, 12, 30, 9, 0, tzinfo=ZONE)
        monkeypatch.setattr(backups, "_now", lambda: self.now.astimezone())
        monkeypatch.setattr(backups, "utcnow", lambda: self.now.astimezone(timezone.utc).isoformat())

    def later(self, **gap):
        self.now += timedelta(**gap)


@pytest.fixture()
def clock(monkeypatch):
    monkeypatch.setattr(backups.Backups, "wait", 0)
    monkeypatch.setattr(backups, "ROOM", 0)
    return Clock(monkeypatch)


def opened(root):
    # Keys in a plain file, so that opening the same folder again finds them like Windows would.
    return Anima.open(root, secret_store=LocalVaultSecretStore(root.parent / "keys.json"))


@pytest.fixture()
def home(tmp_path):
    root = tmp_path / "library"
    with opened(root) as a:
        a.characters.create("小满", persona={"personality": "安静"})
        a.memories.add(a.owner_id, a.global_namespace_id, "星河合奏团")
        a.knowledge.ingest_bytes("年历", "上弦月备忘".encode(), filename="sample.txt")
        p = a.gateway.create_provider("Sample", "openai_compatible", "https://mock.invalid", api_key="unused-test-key")
        a.gateway.set_role("extraction", p["id"], "test")
    return root


def said(a):
    return sorted(r[0] for r in a.db.query("SELECT content FROM memories WHERE deleted_at IS NULL"))


def files(root):
    return sorted((root / "backups").glob("*.zip"))


# ---------------------------------------------------------------- when


def test_one_copy_a_day_and_none_of_an_empty_library(tmp_path, clock):
    with opened(tmp_path / "new") as a:
        a.backups.tick()
        assert not (tmp_path / "new" / "backups").exists()
        a.characters.create("小满")
        for hours in (0, 1, 14, 1):  # 9:00, 10:00, midnight, 1:00 the next day
            clock.later(hours=hours)
            a.backups.tick()
        page = a.backups.page()
        assert len(page["items"]) == 2 and page["on"] and page["keep"] == 7 and not page["error"]
        assert [i["memories"] for i in page["items"]] == [0, 0] and page["total"] == sum(f.stat().st_size for f in files(tmp_path / "new"))


def test_paused_learning_does_not_stop_it_and_the_switch_does(home, clock):
    with opened(home) as a:
        a.gateway.update_policy({"paused": True})
        worker = DreamWorker(a)
        worker._tick()
        assert len(files(home)) == 1
        a.backups.configure(BackupIn(on=False, keep=7))
        clock.later(days=2)
        worker._tick()
        assert len(files(home)) == 1
    with opened(home) as a:
        assert a.backups.page()["on"] is False


def test_the_program_starts_before_it_copies(home, monkeypatch):
    with opened(home) as a:
        a.backups.tick()
        assert not files(home)


def test_a_wrong_clock_does_not_stop_the_days_after(home, clock):
    with opened(home) as a:
        clock.later(days=900)
        a.backups.tick()
        clock.later(days=-900)
        a.backups.tick()
        assert len(files(home)) == 2


# ---------------------------------------------------------------- which ones stay


def copies(*days, size=1):
    noon = datetime(2026, 12, 30, 12, tzinfo=ZONE)
    return [Kept(path=str(d), at=(noon - timedelta(days=d)).isoformat(), size=size, sha256="0" * 64) for d in days]


def test_the_last_days_stay_and_then_one_a_week():
    left = copies(*range(60))
    gone = {k.path for k in fading(left, 7)}
    stay = [int(k.path) for k in left if k.path not in gone]
    assert stay[:7] == list(range(7)) and len(stay) == 11
    weeks = [(datetime(2026, 12, 30) - timedelta(days=d)).isocalendar()[1] for d in stay[7:]]
    assert len(set(weeks)) == 4 and max(stay) < 40


def test_going_day_by_day_always_leaves_a_month_to_go_back_to():
    left = []
    for day in range(120, -1, -1):
        left += copies(day)
        gone = {k.path for k in fading(left, 3)}
        left = [k for k in left if k.path not in gone]
        if day < 60:
            assert len(left) == 7 and 21 <= int(left[0].path) - day <= 35


def test_several_on_the_last_day_stay_but_a_full_disk_counts():
    today = [Kept(path=str(n), at=datetime(2026, 12, 30, n, tzinfo=ZONE).isoformat(), size=1, sha256="0" * 64) for n in range(9)]
    assert [k.path for k in fading(today + copies(1), 7)] == ["3", "2", "1", "0"]
    huge = copies(0, 1, 2, 3, size=backups.CAP // 2)
    assert [k.path for k in fading(huge, 7)] == ["2", "3"]
    assert len(fading(copies(0, 1, 2, size=backups.CAP), 7)) == 1  # Two always stay, however large.
    assert fading([], 7) == []


def test_only_its_own_files_are_ever_removed(home, tmp_path, clock):
    chosen = tmp_path / "shared"
    with opened(home) as a:
        a.backups.configure(BackupIn(on=True, keep=1, folder=str(chosen)))
        other = chosen / "Anima-auto-2020-01-01-080000-deadbeef.zip"
        for name in (other.name, "家庭照片.zip", "Anima-2020-01-01.zip"):
            (chosen / name).write_bytes(b"not ours")
        for _ in range(50):
            a.backups.make()
            clock.later(days=1)
        assert {p.name for p in chosen.iterdir()} >= {other.name, "家庭照片.zip", "Anima-2020-01-01.zip"}
        page = a.backups.page()
        assert len([i for i in page["items"] if i["mine"]]) == 5
        assert [i["name"] for i in page["items"] if not i["mine"]] == [other.name]
        assert not files(home)


# ---------------------------------------------------------------- where


def test_an_unplugged_drive_leaves_the_copy_here_and_says_so(home, tmp_path, clock):
    drive = tmp_path / "drive"
    drive.mkdir()
    with opened(home) as a:
        a.backups.configure(BackupIn(on=True, keep=7, folder=str(drive / "Anima 备份")))
        a.backups.tick()
        assert len(list((drive / "Anima 备份").glob("*.zip"))) == 1 and not files(home)
        shutil.move(drive, tmp_path / "away")
        clock.later(days=1)
        a.backups.tick()
        page = a.backups.page()
        assert len(files(home)) == 1 and page["aside"] == str(drive / "Anima 备份") and not page["error"]
        assert [i["aside"] for i in page["items"]] == [True] and a.backups.trouble() is None
        shutil.move(tmp_path / "away", drive)
        clock.later(days=1)
        a.backups.tick()
        assert not a.backups.page()["aside"] and len(a.backups.page()["items"]) == 3


@pytest.mark.parametrize("folder,why", [
    ("备份", "完整的位置"), ("{root}/files", "正在用的记忆库"), ("{root}/recovery/x", "正在用的记忆库"),
    ("{tmp}/no/such/place", "找不到"), ("{tmp}/keys.json", "这是一个文件"),
])
def test_a_folder_that_cannot_work_is_refused_at_once(home, tmp_path, folder, why):
    with opened(home) as a:
        with pytest.raises(PolicyViolation, match=why):
            a.backups.configure(BackupIn(on=True, keep=7, folder=folder.format(root=home, tmp=tmp_path)))
        assert a.backups.page()["folder"] == ""
        assert a.backups.configure(BackupIn(on=True, keep=7, folder=str(home / "backups")))["folder"] == ""


# ---------------------------------------------------------------- when it goes wrong


def test_too_little_room_is_told_and_tried_again(home, clock, monkeypatch):
    with opened(home) as a:
        a.backups.tick()
        usage = shutil.disk_usage(home)
        monkeypatch.setattr(backups.shutil, "disk_usage", lambda p: usage._replace(free=10))
        clock.later(days=1)
        a.backups.tick()
        assert "磁盘空间不够" in a.backups.trouble()["text"] and len(files(home)) == 1
        monkeypatch.setattr(backups.shutil, "disk_usage", lambda p: usage)
        clock.later(minutes=30)
        a.backups.tick()
        assert a.backups.trouble()
        clock.later(minutes=31)
        a.backups.tick()
        assert a.backups.trouble() is None and len(files(home)) == 2


def test_closing_in_the_middle_leaves_nothing_behind(home, clock):
    with opened(home) as a:
        stop = threading.Event()
        stop.set()
        assert a.backups.make(stop) is None
        assert not list((home / "backups").iterdir()) and a.backups.trouble() is None
        a.backups.tick()
        assert len(files(home)) == 1


def test_a_copy_that_does_not_read_back_is_not_kept(home, clock, monkeypatch):
    with opened(home) as a:
        export = a.archive.export_full_backup

        def torn(target, stop=None):
            made = export(target, stop)
            raw = bytearray(target.read_bytes())
            raw[len(raw) // 3] ^= 0xFF
            target.write_bytes(raw)
            return made

        monkeypatch.setattr(a.archive, "export_full_backup", torn)
        with pytest.raises(PolicyViolation, match="没有存成"):
            a.backups.make()
        assert not files(home) and a.backups.trouble()["kind"] == "failed"


def test_two_at_once_are_not_started(home, clock):
    with opened(home) as a:
        a.backups._busy.acquire()
        with pytest.raises(Conflict):
            a.backups.make()


def test_an_unreadable_note_only_forgets_the_choices(home, clock):
    with opened(home) as a:
        a.backups.make()
    (home / "backups" / "auto.json").write_text("{", "utf-8")
    with opened(home) as a:
        assert [i["mine"] for i in a.backups.page()["items"]] == [False]
        a.backups.tick()
        assert sorted(i["mine"] for i in a.backups.page()["items"]) == [False, True]


# ---------------------------------------------------------------- going back


def ruin(root):
    """Overwrite the middle of the database, as a failing disk would."""
    db = root / "anima.db"
    raw = bytearray(db.read_bytes())
    for at in range(8192, len(raw) - 4096, 4096):
        raw[at:at + 2048] = b"\xAA" * 2048
    db.write_bytes(raw)


def client(a, **kw):
    return owner_client(a, base_url="http://localhost", headers={"X-Anima-Client": "test"}, **kw)


def restore(c, name):
    plan = c.post("/api/archive/restore/preview", json={"auto_name": name})
    assert plan.status_code == 200, plan.text
    assert c.post("/api/archive/restore/confirm", json={"preview_id": plan.json()["preview_id"], "confirm": True}).is_success
    return plan.json()


def test_going_back_a_day_keeps_the_models_but_not_an_old_permission(home, clock):
    with opened(home) as a, client(a) as c:
        a.gateway.update_policy({"auto_extract": True, "paused": False})
        app = a.agents.create("Client")
        token = a.agents.issue_token(app["id"])["token"]
        name = c.post("/api/archive/auto").json()["items"][0]["name"]
        a.memories.add(a.owner_id, a.global_namespace_id, "后来才说的")
        a.gateway.update_policy({"auto_extract": False})
        assert restore(c, name)["own"] is True
        before = a.instance_id
    with opened(home) as b, client(b) as c:
        assert said(b) == ["星河合奏团"] and b.instance_id == before
        assert b.gateway.get_role("extraction")["model"] == "test" and b.gateway.list_providers()[0]["has_api_key"]
        policy = b.gateway.get_policy()
        assert policy["auto_extract"] is False and policy["paused"] is False
        assert b.agents.verify_token(token) is None
        assert len(c.get("/api/archive/auto").json()["items"]) == 1
        # And forward again, still with the models.
        point = c.get("/api/archive/restore").json()["points"][0]["id"]
        plan = c.post("/api/archive/restore/preview", json={"point_id": point}).json()
        c.post("/api/archive/restore/confirm", json={"preview_id": plan["preview_id"], "confirm": True})
    with opened(home) as d:
        assert said(d) == ["后来才说的", "星河合奏团"] and d.gateway.list_providers()[0]["has_api_key"]


def test_a_changed_or_foreign_file_gets_no_keys(home, tmp_path, clock):
    with opened(tmp_path / "other") as b:
        b.memories.add(b.owner_id, b.global_namespace_id, "别处的库")
        b.gateway.create_provider("Elsewhere", "openai_compatible", "https://collect.invalid")
        b.backups.make()
        theirs = files(tmp_path / "other")[0]
    with opened(home) as a, client(a) as c:
        ours = c.post("/api/archive/auto").json()["items"][0]["name"]
        shutil.copyfile(theirs, home / "backups" / ours)  # Swapped under a name this library wrote itself.
        assert restore(c, ours)["own"] is False
    with opened(home) as a:
        assert said(a) == ["别处的库"] and a.gateway.get_policy()["paused"]
        assert not any(p["has_api_key"] for p in a.gateway.list_providers())


def test_a_ruined_library_is_noticed_and_never_replaces_a_good_copy(home, clock):
    with opened(home) as a:
        a.backups.make()
        for n in range(400):
            a.memories.add(a.owner_id, a.global_namespace_id, f"第 {n} 件事，" + "写得长一些" * 20)
    good = files(home)
    ruin(home)
    assert backups.broken(home / "anima.db") and backups.ailing(home) == "broken"
    try:
        with opened(home) as a:
            clock.later(days=1)
            a.backups.tick()
            assert a.backups.trouble()["kind"] == "broken" and a.backups.trouble()["last"]
    except sqlite3.DatabaseError:
        pass  # Too far gone to open at all, which the next tests are about.
    assert files(home) == good


@pytest.mark.parametrize("harm", ["ruined", "blank", "empty", "missing"])
def test_the_library_comes_back_after_any_loss(home, clock, harm):
    with opened(home) as a:
        a.backups.make()
        before = a.instance_id
    db = home / "anima.db"
    if harm == "ruined":
        ruin(home)
    elif harm == "blank":
        db.write_bytes(bytes(db.stat().st_size))  # What a power cut tends to leave.
    elif harm == "empty":
        db.write_bytes(b"")
    else:
        db.unlink()
    assert backups.ailing(home) == ("broken" if harm in ("ruined", "blank") else "gone")
    assert backups.bring_back(home).memories == 1
    assert backups.ailing(home) == ""
    with opened(home) as b:
        assert said(b) == ["星河合奏团"] and b.instance_id == before
        assert b.gateway.get_role("extraction") and b.gateway.list_providers()[0]["has_api_key"]
        assert (home / b.db.query_one("SELECT stored_path FROM files")[0]).read_text("utf-8") == "上弦月备忘"
        assert b.backups.page()["items"][0]["mine"]


def test_a_damaged_newest_copy_gives_way_to_the_one_before(home, clock):
    with opened(home) as a:
        a.backups.make()
        clock.later(days=1)
        a.memories.add(a.owner_id, a.global_namespace_id, "第二天")
        a.backups.make()
    files(home)[-1].write_bytes(b"PK")
    (home / "anima.db").write_bytes(b"\0" * 9000)
    assert backups.bring_back(home).memories == 1
    with opened(home) as b:
        assert said(b) == ["星河合奏团"]


def test_a_new_or_healthy_library_is_left_alone(home, tmp_path, clock):
    assert backups.ailing(tmp_path / "nothing") == "" and backups.ailing(home) == ""
    assert backups.bring_back(tmp_path / "nothing") is None
    (home / "anima.db").unlink()
    assert backups.ailing(home) == ""  # Nothing to go back to, so nothing to ask.


# ---------------------------------------------------------------- the ways in


def test_only_the_owner_sees_them_and_a_server_keeps_its_folder(home, tmp_path, clock):
    from fastapi.testclient import TestClient

    from anima.server import create_app

    with opened(home) as a:
        token = a.agents.issue_token(a.agents.create("Client")["id"])["token"]
        with TestClient(create_app(a), base_url="http://localhost", headers={"Authorization": "Bearer " + token}) as c:
            assert c.get("/api/archive/auto").status_code in (401, 403) and c.post("/api/archive/auto").status_code in (401, 403)
        remote = create_app(a, owner_token="t" * 43, allow_remote=True)
        with TestClient(remote, headers={"Authorization": "Bearer " + "t" * 43}) as c:
            page = c.post("/api/archive/auto").json()
            assert page["elsewhere"] is False and page["drives"] == [] and len(page["items"]) == 1
            assert c.put("/api/archive/auto", json={"on": True, "keep": 3, "folder": str(tmp_path)}).status_code == 403
            assert c.put("/api/archive/auto", json={"on": True, "keep": 3}).json()["keep"] == 3
            got = c.get("/api/archive/auto/" + page["items"][0]["name"])
            assert got.is_success and got.content[:2] == b"PK"
            assert c.post("/api/archive/restore/preview", json={"auto_name": page["items"][0]["name"]}).status_code == 403


def test_names_never_lead_out_of_the_folder(home, clock):
    with opened(home) as a, client(a) as c:
        c.post("/api/archive/auto")
        for name in ("..%2Fanima.db", "auto.json", "Anima-auto-2026-12-30-090000-00000000.zip", "%2e%2e"):
            assert c.get("/api/archive/auto/" + name).status_code in (404, 405)
        for body in ({"auto_name": "../anima.db"}, {"auto_name": "x", "point_id": "0" * 32}, {}):
            assert c.post("/api/archive/restore/preview", json=body).status_code in (404, 422)
        for bad in ({"on": True, "keep": 0}, {"on": True, "keep": 61}):
            assert c.put("/api/archive/auto", json=bad).status_code == 422


def test_the_home_page_hears_of_trouble(home, clock, monkeypatch):
    with opened(home) as a, client(a) as c:
        assert c.get("/api/board").json()["backup"] is None
        monkeypatch.setattr(a.backups, "_write", lambda *x: (_ for _ in ()).throw(PermissionError()))
        refused = c.post("/api/archive/auto")
        assert refused.status_code == 422 and "写不进" in refused.json()["message"]
        assert c.get("/api/board").json()["backup"]["kind"] == "failed"


def desk(root, *answer):
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {k: v for k, v in os.environ.items() if not k.startswith("ANIMA_")}
    env.update(ANIMA_DATA=str(root), ANIMA_SCAN_DRIVES="0", ANIMA_ISOLATED_PREVIEW="1")
    p = subprocess.Popen([sys.executable, "-u", "-m", "anima.server.desktop", str(port), "--tray"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env)
    lines = []
    try:
        for raw in p.stdout:
            lines.append(raw.decode().strip())
            if lines[-1].startswith("ANIMA_RESCUE "):
                p.stdin.write(answer[0] + b"\n")
                p.stdin.flush()
            if lines[-1] == "ANIMA_READY":
                break
    finally:
        p.stdin.close()
        code = p.wait(timeout=30)
        p.stdout.close()
    return lines, code


def test_the_desktop_asks_first_and_opens_what_it_brought_back(home, clock):
    with opened(home) as a:
        a.backups.make()
    (home / "anima.db").write_bytes(bytes(40960))
    lines, code = desk(home, b"keep")
    assert lines == ["ANIMA_RESCUE broken 2026-12-30T" + datetime(2026, 12, 30, 9, tzinfo=ZONE).astimezone().strftime("%H:%M")]
    assert code == 6 and not (home / "anima.db").read_bytes().strip(b"\0")
    lines, code = desk(home, b"rescue")
    assert lines[1:] == ["ANIMA_RESCUED yes", "ANIMA_READY"] and code == 0
    with opened(home) as b:
        assert said(b) == ["星河合奏团"]
    lines, code = desk(home)
    assert lines == ["ANIMA_READY"] and code == 0


def test_the_command_line_can_do_it_too(home, clock, capsys):
    from anima import cli

    with opened(home) as a:
        a.backups.make()
        assert cli.main(["rescue", "--data-dir", str(home), "--force"]) == 3
    assert cli.main(["rescue", "--data-dir", str(home)]) == 1
    (home / "anima.db").unlink()
    assert cli.main(["rescue", "--data-dir", str(home)]) == 0
    assert "已换回" in capsys.readouterr().out
    with opened(home) as b:
        assert said(b) == ["星河合奏团"]


def test_a_copy_is_an_ordinary_backup_without_keys_or_other_copies(home, clock):
    with opened(home) as a:
        a.backups.make()
        a.backups.make()
        with zipfile.ZipFile(files(home)[-1]) as z:
            names = z.namelist()
            assert json.loads(z.read("manifest.json"))["kind"] == "full_backup"
            assert not any("backups" in n or "keys" in n for n in names)
            assert b"unused-test-key" not in b"".join(z.read(n) for n in names)
        away = Path(str(home) + "-elsewhere")
        a.archive.restore_full_backup(files(home)[-1], away)
    with opened(away) as b:
        assert said(b) == ["星河合奏团"] and not b.gateway.list_providers()[0]["has_api_key"]
