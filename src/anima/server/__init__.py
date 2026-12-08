"""HTTP host for the Anima core: REST API + bundled WebUI (standalone mode)."""

from anima.server.app import create_app

__all__ = ["create_app"]
