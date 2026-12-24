"""Authenticated management client for tests of owner-only routes."""

import secrets

from fastapi.testclient import TestClient

from anima.server import create_app


def owner_client(core, *, headers=None, background_worker=False, update_transport=None, **options):
    owner_token = secrets.token_urlsafe()
    app = create_app(core, owner_token=owner_token, background_worker=background_worker,
                     update_transport=update_transport)
    return TestClient(app, headers={"X-Anima-Owner-Token": owner_token, **(headers or {})}, **options)
