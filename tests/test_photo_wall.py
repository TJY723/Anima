"""The private album lists only saved, attributable WebUI pictures in a temporary library."""

import httpx
import pytest

from access_helpers import owner_client
from anima import Anima
from anima.core.errors import NotFound, PolicyViolation
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.photo_wall import photos, require_photo
from anima.core.services.pictures import DrawIn
from anima.core.services.talk import PLATFORM, line_key, session_key
from test_pictures import PNG, allow, show
from test_pictures import s as s

AT = "2026-03-31T16:00:00.000+00:00"


def offline(request):
    raise AssertionError("The album must not contact a model or a third party")


@pytest.fixture()
def library(tmp_path):
    with Anima.open(tmp_path / "album", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        yield a, a.characters.create("朝露"), a.characters.create("山岚")
        assert not a.gateway.list_egress()


def pair(a, soul, key, *, at=AT, audience="dm", platform=PLATFORM, sender=None, channel=None):
    turn = f"sample_{key:03}"
    a.log_realtime_events(
        platform=platform, principal_id=soul, external_session_id=session_key(soul, channel or audience),
        channel_key=platform + ":" + audience, audience=audience,
        events=[EventIn("user", "不应出现在相册的私聊正文" + turn, at, line_key(soul, turn, "me"), sender or a.owner_id),
                EventIn("assistant", "只在对话里" + turn, at, line_key(soul, turn, "ta"), soul)],
    )
    def attach(who, kind):
        event = a.db.query_one("SELECT id FROM raw_events WHERE platform=? AND external_event_id=?",
                               (platform, line_key(soul, turn, who)))[0]
        return a.pictures._add(soul, PNG, "image/png", kind, event, f"圆形 {key}"), event

    return attach("me", "owner"), attach("ta", "soul")


def test_album_is_private_metadata_only_and_uses_the_viewers_month(library):
    a, soul, other = library
    before, painting = pair(a, soul, 1, at="2026-03-31T15:59:59.000+00:00")
    mine, drawn = pair(a, soul, 2)
    pair(a, other, 3)
    wall = photos(a, soul, tz=480)
    assert wall["months"] == ["2026-04", "2026-03"] and wall["month"] == "2026-04"
    assert wall["items"] == [
        {"id": drawn[0], "event_id": drawn[1], "alt": "圆形 2", "occurred_at": AT, "made_by": "soul"},
        {"id": mine[0], "event_id": mine[1], "alt": "圆形 2", "occurred_at": AT, "made_by": "owner"},
    ]
    assert wall["next"] is None and not wall["more"]
    march = photos(a, soul, month="2026-03", tz=480)
    assert [p["id"] for p in march["items"]] == [painting[0], before[0]]
    assert photos(a, soul, tz=-480)["months"] == ["2026-03"]
    assert photos(a, soul, month="2021-03")["items"] == []


def test_cursor_handles_new_pictures_and_removed_boundary_without_duplicates_or_skips(library):
    a, soul, _ = library
    oldest, _ = pair(a, soul, 1)
    mine, drawn = pair(a, soul, 2)
    page = photos(a, soul, limit=1)
    assert page["more"] and page["items"][0]["id"] == drawn[0] and page["next"] > 0
    pair(a, soul, 3)
    a.pictures.remove(soul, drawn[0])
    rest = photos(a, soul, before=page["next"], month=page["month"])
    assert len(rest["items"]) == 3
    assert rest["items"][0]["id"] == mine[0] and rest["items"][-1]["id"] == oldest[0]
    assert rest["next"] is None and not rest["more"]


@pytest.mark.parametrize("kind", ["qq", "group", "public", "unattributed", "wrong owner", "mixed", "relabelled",
                                  "excluded", "imported", "estimated", "sender", "wrong author", "unrelated", "wrong soul"])
def test_rejects_untrusted_sources_at_listing_and_again_at_read(library, kind):
    a, soul, other = library
    options = {"qq": {"platform": "qq"}, "group": {"audience": "group"}, "public": {"audience": "public"},
               "wrong owner": {"sender": other}, "mixed": {"audience": "group", "channel": "dm"}}
    mine, drawn = pair(a, soul, 1, **options.get(kind, {}))
    with a.db.tx() as c:
        if kind == "unattributed":
            c.execute("UPDATE raw_events SET sender_principal_id=NULL WHERE id=?", (mine[1],))
        if kind == "excluded":
            c.execute("UPDATE relationship_sources SET excluded=1 WHERE event_id=?", (mine[1],))
        if kind == "imported":
            c.execute("UPDATE raw_events SET import_batch_id=? WHERE id=?", (a.events.create_batch("test", "sample"), mine[1]))
        if kind == "estimated":
            c.execute("UPDATE raw_events SET time_estimated=1 WHERE id=?", (mine[1],))
        if kind == "sender":
            c.execute("UPDATE raw_events SET sender_principal_id=? WHERE id=?", (other, drawn[1]))
            c.execute("UPDATE pictures SET made_by='soul' WHERE id=?", (mine[0],))
        if kind == "wrong author":
            c.execute("UPDATE pictures SET made_by=CASE made_by WHEN 'soul' THEN 'owner' ELSE 'soul' END")
        if kind == "unrelated":
            c.execute("UPDATE raw_events SET external_event_id='unrelated' WHERE id=?", (mine[1],))
        if kind == "wrong soul":
            c.execute("UPDATE sessions SET soul_id=?", (other,))
        if kind == "relabelled":
            c.execute("UPDATE soul_channels SET audience='group' WHERE principal_id=?", (soul,))
    unsent = a.pictures.put(soul, PNG)["id"]
    assert photos(a, soul)["months"] == []
    for pid in (mine[0], drawn[0], unsent):
        with pytest.raises(NotFound):
            require_photo(a, soul, pid)


@pytest.mark.parametrize("bad", [{"month": "2026-13"}, {"month": "2026-1"}, {"month": "0000-01"},
                                 {"tz": 841}, {"before": -1}, {"limit": 0}, {"limit": 61}])
def test_invalid_album_filters_do_not_fall_back_to_all_months(library, bad):
    a, soul, _ = library
    with pytest.raises(PolicyViolation):
        photos(a, soul, **bad)


def test_already_listed_pictures_disappear_on_revocation_or_archive(library):
    a, soul, _ = library
    mine, drawn = pair(a, soul, 1)
    assert len(photos(a, soul)["items"]) == 2
    with a.db.tx() as c:
        c.execute("UPDATE grants SET can_read=0 WHERE principal_id=?", (soul,))
    with pytest.raises(NotFound):
        require_photo(a, soul, mine[0])
    with pytest.raises(NotFound):
        photos(a, soul)
    with a.db.tx() as c:
        c.execute("UPDATE principals SET archived_at=? WHERE id=?", (AT, soul))
        c.execute("UPDATE grants SET can_read=1 WHERE principal_id=?", (soul,))
    with pytest.raises(NotFound):
        require_photo(a, soul, drawn[0])


def test_authenticated_routes_recheck_each_image_after_deletion_or_withdrawal(library):
    a, soul, other = library
    mine, drawn = pair(a, soul, 1)
    unsent = a.pictures.put(soul, PNG)["id"]
    url = f"/api/souls/{soul}/pictures"
    with owner_client(a, base_url="http://127.0.0.1", headers={"X-Anima-Client": "test"}) as c:
        response = c.get(url + "/album")
        assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
        assert [p["id"] for p in response.json()["items"]] == [drawn[0], mine[0]]
        got = c.get(url + "/" + mine[0] + "?album=true")
        assert got.content == PNG and "no-store" in got.headers["cache-control"]
        assert c.get(url + "/" + unsent + "?album=true").status_code == 404
        assert c.get(url + "/" + unsent).content == PNG
        assert c.get(f"/api/souls/{other}/pictures/{mine[0]}?album=true").status_code == 404
        assert c.delete(url + "/" + drawn[0]).is_success
        assert c.get(url + "/" + drawn[0] + "?album=true").status_code == 404
        assert c.post(f"/api/souls/{soul}/conversation/withdraw", json={"event_ids": [mine[1]]}).is_success
        assert c.get(url + "/" + mine[0] + "?album=true").status_code == 404
        assert not c.get(url + "/album").json()["items"]
        c.headers.pop("X-Anima-Owner-Token")
        assert c.get(url + "/album").status_code == 401
        assert c.get(url + "/" + mine[0] + "?album=true").status_code == 401


def test_retracting_the_owner_line_also_denies_the_orphaned_answer_picture(library):
    a, soul, _ = library
    mine, drawing = pair(a, soul, 1)
    a.talk.withdraw(soul, [mine[1]])
    assert not photos(a, soul)["items"]
    with pytest.raises(NotFound):
        require_photo(a, soul, drawing[0])


def test_an_external_identifier_that_merely_looks_like_a_turn_is_not_a_web_chat(library):
    a, soul, _ = library
    mine, drawing = pair(a, soul, 1)
    with a.db.tx() as c:
        c.execute("UPDATE raw_events SET external_event_id=replace(external_event_id,'sample_001','bad:extra:turn')")
    assert not photos(a, soul)["items"]
    with pytest.raises(NotFound):
        require_photo(a, soul, mine[0])
    with pytest.raises(NotFound):
        require_photo(a, soul, drawing[0])


def test_the_album_does_not_depend_on_enabling_learning(library):
    a, soul, _ = library
    with a.db.tx() as c:
        c.execute("INSERT OR REPLACE INTO relationship_settings(person_id,soul_id,paused) VALUES (?,?,1)", (a.owner_id, soul))
    pair(a, soul, 1)
    assert not a.db.query("SELECT * FROM relationship_sources WHERE soul_id=?", (soul,))
    assert len(photos(a, soul)["items"]) == 2


def test_existing_chat_upload_and_drawing_paths_feed_the_same_album_without_another_model_call(s):
    allow(s)
    pid, turn = show(s)
    drawn = s.pictures.draw(s.soul, DrawIn(event_id=turn["saved"]["answer"], said=turn["said"], reply=turn["reply"]))
    calls = len(s.calls)
    page = photos(s, s.soul)
    assert [item["id"] for item in page["items"]] == [drawn["id"], pid]
    for item in page["items"]:
        require_photo(s, s.soul, item["id"])
    assert len(s.calls) == calls
