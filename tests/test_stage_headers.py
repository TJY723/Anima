"""Only the local model viewer can be framed, including on cache validation."""

import pytest
from fastapi.testclient import TestClient

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.server import create_app


@pytest.fixture()
def viewer(tmp_path):
    site = tmp_path / "site"
    stage = site / "anima-stage"
    stage.mkdir(parents=True)
    for page in (site / "index.html", stage / "index.html", stage / "other.html"):
        page.write_text("<!doctype html><title>Viewer</title>", encoding="utf-8")
    with Anima.open(tmp_path / "private", secret_store=MemorySecretStore()) as instance:
        app = create_app(instance, static_dir=site, owner_token="test", background_worker=False)
        with TestClient(app, base_url="http://127.0.0.1:8109") as client:
            yield client


def test_viewer_can_revalidate_inside_the_same_site(viewer):
    path = "/anima-stage/index.html"
    first = viewer.get(path)
    assert first.status_code == 200
    again = viewer.get(path, headers={"If-None-Match": first.headers["ETag"]})
    assert again.status_code == 304
    for response in (first, again, viewer.head(path)):
        assert response.headers["x-frame-options"] == "SAMEORIGIN"
        policy = response.headers["content-security-policy"]
        assert "frame-ancestors 'self'" in policy
        assert "default-src 'none'" in policy
        assert "connect-src blob:" in policy
        assert "form-action 'none'" in policy
        assert response.headers["cache-control"] == "no-cache"


def test_viewer_304_carries_the_same_embedding_policy(viewer):
    path = "/anima-stage/index.html?theme=night"
    file = viewer.get(path)
    cached = viewer.get(path, headers={"If-None-Match": file.headers["etag"]})
    assert cached.status_code == 304
    assert cached.headers["x-frame-options"] == "SAMEORIGIN"
    assert cached.headers["content-security-policy"] == file.headers["content-security-policy"]


@pytest.mark.parametrize("path", ["/", "/index.html", "/anima-stage/", "/anima-stage/other.html", "/api/health"])
def test_viewer_siblings_and_main_ui_are_never_frameable(viewer, path):
    reply = viewer.get(path)
    assert reply.status_code == 200
    assert reply.headers["x-frame-options"] == "DENY"
    assert "frame-ancestors 'none'" in reply.headers["content-security-policy"]
    if "etag" in reply.headers:
        cached = viewer.get(path, headers={"If-None-Match": reply.headers["etag"]})
        assert cached.status_code == 304
        assert cached.headers["x-frame-options"] == "DENY"
        assert "frame-ancestors 'none'" in cached.headers["content-security-policy"]


def test_missing_viewer_does_not_relax_the_error_page(tmp_path):
    with Anima.open(tmp_path / "empty", secret_store=MemorySecretStore()) as instance:
        app = create_app(instance, static_dir=None, owner_token="test", background_worker=False)
        with TestClient(app, base_url="http://127.0.0.1:8110") as client:
            error = client.get("/anima-stage/index.html")
            assert error.status_code == 404
            assert error.headers["x-frame-options"] == "DENY"
            assert "frame-ancestors 'none'" in error.headers["content-security-policy"]
